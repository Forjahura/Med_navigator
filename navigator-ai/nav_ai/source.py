"""Validate the public source reference shared by PDF preparation and draft review."""
import re
from urllib.parse import urlsplit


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
