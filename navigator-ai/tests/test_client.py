"""Offline regression tests. Every HTTP connection is replaced."""
import http.client
import json
import ssl
import unittest
from unittest.mock import MagicMock, patch

from nav_ai.client import DeepSeekClient, DeepSeekError


def completion(content='{"правило":"А"}', *, reason="stop", **extra):
    return {
        "choices": [{"finish_reason": reason, "message": {"content": content, **extra}}],
        "usage": {"prompt_tokens": 10, "completion_tokens": 3, "total_tokens": 13,
                  "prompt_cache_miss_tokens": 10, "private_note": "never return"},
    }


def response(value, status=200):
    result = MagicMock(status=status)
    raw = value if isinstance(value, bytes) else json.dumps(value).encode("utf-8")
    result.read.side_effect = lambda limit: raw[:limit]
    return result


class ClientTests(unittest.TestCase):
    def setUp(self):
        self.http = self.enterContext(patch("nav_ai.client.http.client.HTTPSConnection"))
        self.sleep = self.enterContext(patch("nav_ai.client.time.sleep"))
        self.connection = self.http.return_value
        self.client = DeepSeekClient("test-token", "test-model", max_output_tokens=128)

    def test_request_and_sanitized_usage(self):
        self.connection.getresponse.return_value = response(completion(reasoning_content="PRIVATE"))
        value, usage = self.client.extract("Инструкция", {"отрывок": "фрагмент"})
        self.assertEqual(value, {"правило": "А"})
        self.assertEqual(usage, {"attempts": 1, "prompt_tokens": 10,
                                 "completion_tokens": 3, "total_tokens": 13,
                                 "prompt_cache_miss_tokens": 10})
        self.http.assert_called_once_with("api.deepseek.com", timeout=60)
        args, kwargs = self.connection.request.call_args
        self.assertEqual(args, ("POST", "/chat/completions"))
        self.assertEqual(kwargs["headers"]["Authorization"], "Bearer test-token")
        body = json.loads(kwargs["body"])
        self.assertEqual(body["model"], self.client.model)
        self.assertEqual(body["response_format"], {"type": "json_object"})
        self.assertEqual(body["max_tokens"], 128)
        self.assertEqual(body["thinking"], {"type": "disabled"})
        self.assertFalse(body["stream"])
        self.assertEqual(json.loads(body["messages"][1]["content"]), {"отрывок": "фрагмент"})

    def test_malformed_content_retries_and_accumulates(self):
        bad_outputs = [" ", "null", "[]", "bad", '{"a":1,"a":2}',
                       '{"x":NaN}', '{"x":1e999}', '{"x":"\\udc00"}']
        for bad in bad_outputs:
            with self.subTest(bad=bad):
                self.connection.getresponse.side_effect = [
                    response(completion(bad)), response(completion()),
                ]
                _, usage = self.client.extract("JSON", {})
                self.assertEqual(usage["total_tokens"], 26)
                self.assertEqual(usage["attempts"], 2)

    def test_failed_mixed_attempts_are_bounded(self):
        self.connection.getresponse.side_effect = [
            response(b"secret server content", 429),
            response(completion("bad-private-output")),
            response(completion("bad-private-output")),
        ]
        with self.assertRaises(DeepSeekError) as caught:
            self.client.extract("JSON", {})
        self.assertEqual(caught.exception.usage["total_tokens"], 26)
        self.assertEqual(caught.exception.usage["attempts"], 3)
        self.assertNotIn("private", str(caught.exception))
        self.assertEqual(self.connection.request.call_count, 3)
        self.assertEqual(self.sleep.call_count, 2)

    def test_terminal_status_and_redirect_never_replay_credentials(self):
        for status in (301, 302, 307, 400, 401, 402, 403, 404):
            with self.subTest(status=status):
                self.connection.reset_mock()
                reply = response(b"test-token", status)
                self.connection.getresponse.return_value = reply
                with self.assertRaises(DeepSeekError) as caught:
                    self.client.extract("JSON", {})
                self.connection.request.assert_called_once()
                reply.read.assert_not_called()
                self.assertNotIn("test-token", str(caught.exception))

    def test_partial_filtered_and_refused_answer_never_accepted(self):
        cases = [completion(reason="length"), completion(reason="content_filter"),
                 completion(refusal="sensitive"), completion(reason="tool_calls"),
                 completion(reason=None), completion(tool_calls=[{}])]
        for item in cases:
            with self.subTest(choice=item["choices"][0]["finish_reason"]):
                self.connection.reset_mock()
                self.connection.getresponse.return_value = response(item)
                with self.assertRaises(DeepSeekError) as caught:
                    self.client.extract("JSON", {})
                self.assertEqual(caught.exception.usage["attempts"], 1)
                self.assertNotIn("sensitive", str(caught.exception))

    def test_network_and_interrupted_generation_retry(self):
        self.connection.getresponse.side_effect = [
            http.client.RemoteDisconnected("sensitive"),
            response(completion(reason="insufficient_system_resource")),
            response(completion()),
        ]
        value, usage = self.client.extract("JSON", {})
        self.assertEqual(value, {"правило": "А"})
        self.assertEqual(usage["attempts"], 3)
        self.assertEqual(usage["prompt_tokens"], 20)

    def test_tls_verification_failure_terminal(self):
        self.connection.getresponse.side_effect = ssl.SSLCertVerificationError("private")
        with self.assertRaises(DeepSeekError) as caught:
            self.client.extract("JSON", {})
        self.assertNotIn("private", str(caught.exception))
        self.assertEqual(caught.exception.usage, {"attempts": 1})

    def test_oversized_response_rejected(self):
        self.connection.getresponse.return_value = response(b" " * (2 * 1024 * 1024 + 8))
        with self.assertRaisesRegex(DeepSeekError, "размер"):
            self.client.extract("JSON", {})
        self.connection.request.assert_called_once()

    def test_duplicate_envelope_keys_rejected(self):
        self.connection.getresponse.side_effect = [
            response(b'{"data":[],"data":[{"id":"unsafe"}]}'),
            response({"data": [{"id": "safe"}]}),
        ]
        self.assertEqual(self.client.list_models(), ["safe"])
        self.assertEqual(self.connection.request.call_count, 2)

    def test_discovery_uses_get_and_rejects_control_codes(self):
        self.connection.getresponse.side_effect = [
            response({"data": [{"id": "hidden\nbad"}]}),
            response({"data": [{"id": "b"}, {"id": "a"}]}),
        ]
        self.assertEqual(self.client.list_models(), ["a", "b"])
        args, kwargs = self.connection.request.call_args
        self.assertEqual(args, ("GET", "/models"))
        self.assertIsNone(kwargs["body"])

    def test_invalid_key_or_limits_never_reach_network(self):
        with self.assertRaises(DeepSeekError):
            DeepSeekClient("X\r\nUnsafe", "model")
        for options in ({"max_attempts": 99}, {"timeout": float("nan")},
                        {"max_output_tokens": 0}):
            with self.subTest(options=options), self.assertRaises(DeepSeekError):
                DeepSeekClient("test-key", "model", **options)
        self.http.assert_not_called()


if __name__ == "__main__":
    unittest.main()
