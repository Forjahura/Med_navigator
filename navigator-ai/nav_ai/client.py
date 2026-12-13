"""Small HTTPS client for the official DeepSeek Chat Completions API."""
from __future__ import annotations

import http.client
import json
import math
import re
import ssl
import time
from collections.abc import Callable
from typing import TypeVar


_HOST = "api.deepseek.com"
_MAX_RESPONSE_BYTES = 2 * 1024 * 1024
_MODEL_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}")
_TOKEN_FIELDS = (
    "prompt_tokens", "completion_tokens", "total_tokens",
    "prompt_cache_hit_tokens", "prompt_cache_miss_tokens",
)
_Result = TypeVar("_Result")


class DeepSeekError(RuntimeError):
    """Safe for CLI display. usage contains only counters reported by the provider."""

    def __init__(self, message: str, *, retryable: bool = False) -> None:
        super().__init__(message)
        self.retryable = retryable
        self.usage: dict[str, int] = {}


def _unique_pairs(pairs: list[tuple[str, object]]) -> dict:
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError("duplicate key")
        obj[key] = value
    return obj


def _finite_float(value: str) -> float:
    number = float(value)
    if not math.isfinite(number):
        raise ValueError("nonfinite number")
    return number


def _decode_object(value: str | bytes) -> dict:
    try:
        if isinstance(value, bytes):
            value = value.decode("utf-8")
        obj = json.loads(value, object_pairs_hook=_unique_pairs, parse_float=_finite_float,
                         parse_constant=_finite_float)
        if isinstance(obj, dict):
            # Reject escaped lone surrogates before downstream UTF-8 output.
            json.dumps(obj, ensure_ascii=False, allow_nan=False).encode("utf-8")
            return obj
    except (ValueError, RecursionError):
        pass
    raise DeepSeekError("DeepSeek вернул некорректный объект JSON.", retryable=True)


def _token_usage(envelope: dict, totals: dict) -> None:
    usage = envelope.get("usage")
    if isinstance(usage, dict):
        for name in _TOKEN_FIELDS:
            value = usage.get(name)
            if type(value) is int and value >= 0:
                totals[name] = totals.get(name, 0) + value


def _content(envelope: dict) -> dict:
    choices = envelope.get("choices")
    if not isinstance(choices, list) or len(choices) != 1 or not isinstance(choices[0], dict):
        raise DeepSeekError("DeepSeek вернул неверную структуру ответа.", retryable=True)
    choice = choices[0]
    reason = choice.get("finish_reason")
    message = choice.get("message")
    if reason == "content_filter" or (isinstance(message, dict) and message.get("refusal")):
        raise DeepSeekError("DeepSeek отклонил запрос по правилам сервиса.")
    if reason == "length":
        raise DeepSeekError("Ответ усечён. Сократите фрагмент или увеличьте лимит ответа.")
    if reason in ("insufficient_system_resource", "aborted"):
        raise DeepSeekError("Генерация DeepSeek прервана.", retryable=True)
    if reason != "stop":
        raise DeepSeekError("DeepSeek не подтвердил обычное завершение генерации.")
    if not isinstance(message, dict) or not isinstance(message.get("content"), str):
        raise DeepSeekError("DeepSeek вернул пустой или неверный ответ.", retryable=True)
    if message.get("tool_calls"):
        raise DeepSeekError("Получен неожиданный вызов инструмента.")
    return _decode_object(message["content"])


class DeepSeekClient:
    def __init__(self, api_key: str, model: str, *, timeout: float = 60,
                 max_output_tokens: int = 4096, max_attempts: int = 3) -> None:
        if not isinstance(api_key, str) or not re.fullmatch(r"[!-~]{1,2048}", api_key):
            raise DeepSeekError("Проверьте ключ DEEPSEEK_API_KEY.")
        if not isinstance(model, str) or not _MODEL_ID.fullmatch(model):
            raise DeepSeekError("Проверьте идентификатор модели DeepSeek.")
        if type(timeout) not in (int, float) or not 0 < timeout <= 600:
            raise DeepSeekError("Таймаут должен быть больше нуля и не превышать 600 секунд.")
        if type(max_attempts) is not int or not 1 <= max_attempts <= 5:
            raise DeepSeekError("Допустимо от 1 до 5 попыток запроса.")
        if type(max_output_tokens) is not int or not 1 <= max_output_tokens <= 65536:
            raise DeepSeekError("Лимит ответа должен быть в пределах 1–65 536 токенов.")
        self._api_key = api_key
        self.model = model
        self.timeout = timeout
        self.max_output_tokens = max_output_tokens
        self.max_attempts = max_attempts

    def _request(self, method: str, path: str, body: bytes | None) -> dict:
        # HTTPSConnection verifies the TLS peer and does not follow redirects.
        connection = http.client.HTTPSConnection(_HOST, timeout=self.timeout)
        headers = {"Authorization": f"Bearer {self._api_key}", "Accept": "application/json"}
        if body is not None:
            headers["Content-Type"] = "application/json; charset=utf-8"
        try:
            connection.request(method, path, body=body, headers=headers)
            response = connection.getresponse()
            status = response.status
            if status != 200:
                if status in (401, 403):
                    raise DeepSeekError(f"DeepSeek HTTP {status}. Проверьте ключ и права доступа.")
                if status == 402:
                    raise DeepSeekError("DeepSeek HTTP 402. Проверьте баланс аккаунта.")
                raise DeepSeekError(f"Ошибка DeepSeek HTTP {status}.",
                                    retryable=status in (408, 429, 500, 502, 503, 504))
            raw = response.read(_MAX_RESPONSE_BYTES + 1)
        except ssl.SSLError:
            raise DeepSeekError("Ошибка проверки или установки TLS-соединения с DeepSeek.") from None
        except (OSError, http.client.HTTPException):
            raise DeepSeekError("Не удалось получить ответ от DeepSeek.", retryable=True) from None
        finally:
            connection.close()
        if len(raw) > _MAX_RESPONSE_BYTES:
            raise DeepSeekError("Ответ DeepSeek превысил допустимый размер.")
        return _decode_object(raw)

    def _run(self, call: Callable[[dict], _Result]) -> tuple[_Result, dict]:
        totals: dict[str, int] = {}
        for attempt in range(1, self.max_attempts + 1):
            totals["attempts"] = attempt
            try:
                return call(totals), totals
            except DeepSeekError as error:
                if not error.retryable or attempt == self.max_attempts:
                    error.usage = dict(totals)
                    raise
                time.sleep(2 ** (attempt - 1))
        raise AssertionError("unreachable")

    def extract(self, system: str, payload: dict) -> tuple[dict, dict]:
        if not isinstance(system, str) or not system.strip() or not isinstance(payload, dict):
            raise DeepSeekError("Для извлечения нужны системная инструкция и объект данных.")
        try:
            user_data = json.dumps(payload, ensure_ascii=False, allow_nan=False)
            request = {
                "model": self.model,
                "messages": [
                    {"role": "system", "content": system + "\nВерните один объект JSON."},
                    {"role": "user", "content": user_data},
                ],
                "response_format": {"type": "json_object"},
                "max_tokens": self.max_output_tokens,
                "thinking": {"type": "disabled"},
                "stream": False,
            }
            body = json.dumps(request, ensure_ascii=False, allow_nan=False).encode("utf-8")
        except (ValueError, TypeError, RecursionError):
            raise DeepSeekError("Не удалось кодировать входные данные в JSON.") from None

        def parse(totals: dict) -> dict:
            envelope = self._request("POST", "/chat/completions", body)
            _token_usage(envelope, totals)
            return _content(envelope)

        return self._run(parse)

    def list_models(self) -> list[str]:
        def parse(_totals: dict) -> list[str]:
            data = self._request("GET", "/models", None).get("data")
            if not isinstance(data, list):
                raise DeepSeekError("DeepSeek вернул неверный список моделей.", retryable=True)
            result = []
            for item in data:
                model_id = item.get("id") if isinstance(item, dict) else None
                if not isinstance(model_id, str) or not _MODEL_ID.fullmatch(model_id):
                    raise DeepSeekError("DeepSeek вернул неверный идентификатор модели.",
                                        retryable=True)
                result.append(model_id)
            return sorted(set(result))

        models, _ = self._run(parse)
        return models
