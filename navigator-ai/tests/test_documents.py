from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from nav_ai.documents import prepare, validate_source

try:
    from pypdf import PdfWriter
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
except ImportError:
    PdfWriter = None


SOURCE = "https://edu.rosminzdrav.ru/test/act.pdf"


class PrepareInputTests(unittest.TestCase):
    def test_bad_page_selection(self):
        for pages in ([], [0], [-1], [True], [1.5], ["2"], [1, 1], [100_001], list(range(1, 14))):
            with self.subTest(pages=pages), self.assertRaises(ValueError):
                prepare("unused.pdf", pages, "206н", SOURCE)

    def test_source_reference_is_required(self):
        for number, url in (("", SOURCE), ("x" * 81, SOURCE), ("436н", "file:///local"),
                            ("436н", "http://minzdrav.gov.ru/test"), ("436н", "https://example.org/test"),
                            ("436н", "https://minzdrav.gov.ru/"), ("436н", "https://minzdrav.gov.ru.evil/test")):
            with self.subTest(url=url), self.assertRaises(ValueError):
                prepare("unused.pdf", [1], number, url)

    def test_allowed_source_domains(self):
        for host in ("publication.pravo.gov.ru", "edu.rosminzdrav.ru", "minzdrav.gov.ru"):
            url = f"https://{host}/test"
            self.assertEqual(validate_source(" 206н ", url), {"number": "206н", "url": url})

    def test_bad_authority_error_does_not_echo_user_input(self):
        with self.assertRaisesRegex(ValueError, r"^URL источника имеет недопустимый формат\.$"):
            validate_source("206н", "https://private／info.test/path")

    def test_optional_dependency_message(self):
        with patch.dict(sys.modules, {"pypdf": None}), self.assertRaisesRegex(ValueError, "pip install"):
            prepare("unused.pdf", [1], "206н", SOURCE)


@unittest.skipIf(PdfWriter is None, "optional PDF tests require pypdf")
class PreparePdfTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "source.pdf"

    def write_pages(self, *texts):
        writer = PdfWriter()
        for text in texts:
            page = writer.add_blank_page(width=600, height=800)
            font = DictionaryObject({
                NameObject("/Type"): NameObject("/Font"),
                NameObject("/Subtype"): NameObject("/Type1"),
                NameObject("/BaseFont"): NameObject("/Helvetica"),
            })
            page[NameObject("/Resources")] = DictionaryObject({
                NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})
            })
            contents = DecodedStreamObject()
            contents.set_data(f"BT /F1 14 Tf 50 700 Td ({text}) Tj ET".encode("ascii"))
            page[NameObject("/Contents")] = contents
        writer.write(self.path)

    def test_preserves_requested_page_order_and_text(self):
        self.write_pages("First rule", "Second rule")
        self.assertEqual(prepare(self.path, [2, 1], "206н", SOURCE), {
            "source": {"number": "206н", "url": SOURCE},
            "blocks": [
                {"id": "p2", "page": 2, "text": "Second rule"},
                {"id": "p1", "page": 1, "text": "First rule"},
            ],
        })

    def test_blank_or_footer_only_page_requires_ocr(self):
        for text in ("", "123"):
            with self.subTest(text=text):
                self.write_pages("Valid", text)
                with self.assertRaisesRegex(ValueError, "странице 2.*OCR"):
                    prepare(self.path, [1, 2], "206н", SOURCE)

    def test_out_of_bounds_page(self):
        self.write_pages("Legal text")
        with self.assertRaisesRegex(ValueError, "страница 2"):
            prepare(self.path, [2], "206н", SOURCE)

    def test_never_truncates_long_pages(self):
        self.write_pages("A" * 20_001)
        with self.assertRaisesRegex(ValueError, "20000"):
            prepare(self.path, [1], "206н", SOURCE)

    def test_rejects_excessive_total(self):
        self.write_pages(*["B" * 17_000] * 5)
        with self.assertRaisesRegex(ValueError, "80000"):
            prepare(self.path, [1, 2, 3, 4, 5], "206н", SOURCE)


class CliTests(unittest.TestCase):
    def test_refuses_overwriting_input_before_loading_credentials(self):
        from nav_ai.__main__ import main
        with patch("nav_ai.__main__.client_from_env") as credentials, \
                patch("sys.stderr"), self.assertRaises(SystemExit):
            main(["draft", "--input", "source.json", "--out", "./source.json"])
        credentials.assert_not_called()

    def test_draft_is_an_unpublished_report(self):
        import json
        from nav_ai.__main__ import main
        source = Path(__file__).resolve().parents[1] / "examples" / "fragments.json"
        with tempfile.TemporaryDirectory() as directory, patch("sys.stderr"), \
                patch("nav_ai.__main__.client_from_env") as client:
            out = Path(directory) / "report.json"
            client.return_value.model = "offline"
            client.return_value.extract.return_value = ({"candidates": [], "review": []}, {})
            self.assertEqual(main(["draft", "--input", str(source), "--out", str(out)]), 3)
            report = json.loads(out.read_text())
            self.assertEqual(report["changes"], [])
            self.assertEqual(report["status"], "unresolved")
            self.assertEqual(report["source"]["number"], "436н")
