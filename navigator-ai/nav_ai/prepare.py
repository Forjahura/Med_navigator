"""Prepare draft-review input from selected physical PDF pages with text layers.

The order of extracted text is supplied by the PDF. Merged cells, continuation
rows and footnotes require comparison against the visible pages.
"""
from pathlib import Path

from .source import validate_source


MAX_PAGES = 12
MAX_PAGE_CHARS = 20_000
MAX_TOTAL_CHARS = 80_000


def prepare(pdf_path, pages: list[int], number: str, url: str) -> dict:
    """Return one draft block per selected page in the supplied, 1-based order."""
    if not isinstance(pages, list) or not 1 <= len(pages) <= MAX_PAGES:
        raise ValueError(f"Укажите от 1 до {MAX_PAGES} физических страниц PDF.")
    if any(type(page) is not int or not 1 <= page <= 100_000 for page in pages):
        raise ValueError("Номера страниц PDF должны быть целыми числами от 1 до 100 000.")
    if len(set(pages)) != len(pages):
        raise ValueError("Список содержит повторяющиеся номера страниц.")
    source = validate_source(number, url)

    try:
        from pypdf import PdfReader
        from pypdf.errors import PyPdfError
    except ImportError as exc:
        raise ValueError("Для подготовки PDF установите: python -m pip install 'pypdf>=6.0,<8'.") from exc

    blocks = []
    total = 0
    try:
        with Path(pdf_path).open("rb") as stream:
            reader = PdfReader(stream)
            page_count = len(reader.pages)
            if max(pages) > page_count:
                raise ValueError(f"В PDF {page_count} стр., запрошена страница {max(pages)}.")
            for page in pages:
                text = (reader.pages[page - 1].extract_text() or "").strip()
                if not any(char.isalpha() for char in text):
                    raise ValueError(
                        f"На странице {page} нет читаемого текстового слоя. "
                        "Для скана выполните OCR с русским языком, сверьте распознанный текст "
                        "с оригиналом и повторите подготовку."
                    )
                if len(text) > MAX_PAGE_CHARS:
                    raise ValueError(f"Страница {page} превышает лимит {MAX_PAGE_CHARS} символов. "
                                     "Подготовьте фрагменты вручную с учётом границ таблицы.")
                total += len(text)
                if total > MAX_TOTAL_CHARS:
                    raise ValueError(f"Общий объём превышает {MAX_TOTAL_CHARS} символов. "
                                     "Обработайте страницы отдельными заданиями.")
                blocks.append({"id": f"p{page}", "page": page, "text": text})
    except PyPdfError as exc:
        raise ValueError("Не удалось прочитать PDF. Проверьте формат и доступность текстового слоя.") from exc

    return {"source": source, "blocks": blocks}
