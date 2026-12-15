"""PDF input, fragment validation and atomic JSON output shared by the CLI."""
import hashlib
import json
import os
import re
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

MAX_PAGES = 12
MAX_PAGE_CHARS = 20_000
MAX_TOTAL_CHARS = 80_000
_HOSTS = {"publication.pravo.gov.ru", "edu.rosminzdrav.ru", "minzdrav.gov.ru"}


def validate_source(number: str, url: str) -> dict:
    """Return canonical metadata. This validates the reference without fetching it."""
    if not isinstance(number, str) or not number.strip() or len(number) > 80:
        raise ValueError("Нужен номер приказа длиной до 80 символов.")
    if not isinstance(url, str) or not 1 <= len(url) <= 2048 or re.search(r"[\s\\\x00-\x1f\x7f]", url):
        raise ValueError("URL источника имеет недопустимый формат.")
    try:
        parts = urlsplit(url)
    except ValueError:
        raise ValueError("URL источника имеет недопустимый формат.") from None
    if parts.scheme != "https" or parts.netloc.lower() not in _HOSTS or parts.path in ("", "/"):
        raise ValueError("Нужна HTTPS-ссылка на документ с разрешённого официального домена.")
    return {"number": number.strip(), "url": url}


def unique_pairs(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Повторяющийся ключ в JSON.")
    return result


def read_object(value: str | bytes) -> dict:
    """Validate both user input and API replies before reusing them as UTF-8."""
    if isinstance(value, bytes):
        value = value.decode("utf-8")
    obj = json.loads(value, object_pairs_hook=unique_pairs)
    if not isinstance(obj, dict):
        raise ValueError("Ожидается объект JSON.")
    # Catch non-finite numbers and escaped lone surrogates.
    json.dumps(obj, ensure_ascii=False, allow_nan=False).encode("utf-8")
    return obj


def check_fields(obj, names) -> None:
    if not isinstance(obj, dict) or set(obj) != set(names):
        raise ValueError("Поля объекта расходятся со схемой.")


def valid_text(value, limit: int) -> bool:
    return isinstance(value, str) and 0 < len(value) <= limit and bool(value.strip())


def load_fragments(path) -> tuple[dict, list, str]:
    with Path(path).open("rb") as stream:
        raw = stream.read(1024 * 1024 + 1)
    if len(raw) > 1024 * 1024:
        raise ValueError("Файл фрагментов превышает 1 МиБ.")
    try:
        doc = read_object(raw.decode("utf-8-sig"))
    except (ValueError, RecursionError):
        raise ValueError("Нужен корректный UTF-8 JSON без повторяющихся ключей.") from None
    check_fields(doc, ("source", "blocks"))
    source = doc["source"]
    check_fields(source, ("url", "number"))
    source = validate_source(source["number"], source["url"])
    blocks = doc["blocks"]
    if not isinstance(blocks, list) or not 1 <= len(blocks) <= MAX_PAGES:
        raise ValueError("Ожидается от 1 до 12 фрагментов.")
    ids = set()
    length = 0
    for block in blocks:
        check_fields(block, ("id", "page", "text"))
        ident = block["id"]
        if not isinstance(ident, str) or not re.fullmatch(r"[\w.-]{1,80}", ident) or ident in ids:
            raise ValueError("Каждому блоку нужен уникальный короткий идентификатор.")
        ids.add(ident)
        if type(block["page"]) is not int or not 1 <= block["page"] <= 100000:
            raise ValueError("У блока должен быть положительный номер страницы.")
        if not valid_text(block["text"], MAX_PAGE_CHARS):
            raise ValueError("Текст фрагмента должен содержать от 1 до 20 000 символов.")
        length += len(block["text"])
    if length > MAX_TOTAL_CHARS:
        raise ValueError("Суммарный текст превышает 80 000 символов.")
    return source, blocks, hashlib.sha256(raw).hexdigest()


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


def write_report(destination, result):
    if destination is None:
        print(json.dumps(result, indent=2, ensure_ascii=False))
        return
    report = tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=destination.parent,
                                         prefix=".nav-ai-", delete=False)
    path = Path(report.name)
    try:
        with report:
            json.dump(result, report, ensure_ascii=False, indent=2)
            report.write("\n")
            report.flush()
            os.fsync(report.fileno())
        os.replace(path, destination)
    finally:
        path.unlink(missing_ok=True)
