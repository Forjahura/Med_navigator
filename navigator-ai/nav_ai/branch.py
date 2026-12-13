"""Verify the single aviation retraining branch supported by the pilot."""

import re
import unicodedata


TARGET = "Авиационная и космическая медицина"

# Names verified in the middle education cell of item 1, page 3 of 436н.
# A new name or a change to the qualifying degree needs a catalog review.
_KNOWN_SPECIALTIES = frozenset({
    "Кардиология",
    "Неврология",
    "Общая врачебная практика (семейная медицина)",
    "Оториноларингология",
    "Офтальмология",
    "Педиатрия",
    "Профпатология",
    "Скорая медицинская помощь",
    "Терапия",
    "Функциональная диагностика",
    "Хирургия",
})

_NAME = r'"[^"\n]+"'
_BRANCH = re.compile(
    r'Высшее образование - специалитет по одной из специальностей: '
    r'"Лечебное дело", "Педиатрия" и подготовка в интернатуре или ординатуре '
    rf'по одной из специальностей: (?P<prior>{_NAME}(?:, {_NAME})*) '
    rf'и профессиональная переподготовка по специальности "{re.escape(TARGET)}"\.?'
)


def _normalize(value: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Ожидался непустой текст.")
    text = " ".join(unicodedata.normalize("NFC", value).split())
    # Replace paired typographic quotes. Preserve mismatched quotes, footnotes,
    # negation, punctuation and qualifiers so that the grammar rejects them.
    for opening, closing in [("«", "»"), ("“", "”"), ("„", "“")]:
        pattern = re.escape(opening) + r'([^«»“”„"]+)' + re.escape(closing)
        text = re.sub(pattern, r'"\1"', text)
    return re.sub(
        r"\bобразование\s*[-–—]\s*специалитет\b",
        "образование - специалитет",
        text,
    )


def _read_branch(text: str, target: str) -> list[str]:
    if _normalize(target) != TARGET:
        raise ValueError("Проверка поддерживает только авиационную и космическую медицину.")
    match = _BRANCH.fullmatch(_normalize(text))
    if not match:
        raise ValueError("Фрагмент не совпадает с полной поддерживаемой ветвью переподготовки.")
    names = re.findall(r'"([^"]+)"', match["prior"])
    if len(set(names)) != len(names):
        raise ValueError("В исходном перечне повторяется специальность.")
    if not set(names) <= _KNOWN_SPECIALTIES:
        raise ValueError("Название, оговорка или примечание в перечне требует ручной сверки.")
    return names


def extract_reference(text: str, target: str) -> dict:
    """Create a deterministic reference extraction when running without an API."""
    return {"target": TARGET, "prior_specialties": _read_branch(text, target), "quote": text}


def verify(text: str, target: str, extraction: dict) -> list[str]:
    """Return all predecessors in source order, or raise ValueError for manual review.

    The caller supplies one independently sourced, complete education cell.
    Verification compares the model with that cell; document provenance and
    cross-cell requirements remain the caller's responsibility.
    """
    expected = _read_branch(text, target)
    if not isinstance(extraction, dict) or set(extraction) != {"target", "prior_specialties", "quote"}:
        raise ValueError("Ожидались поля target, prior_specialties и quote.")
    if _normalize(extraction["target"]) != TARGET:
        raise ValueError("Модель указала другую целевую специальность.")
    if _normalize(extraction["quote"]) != _normalize(text):
        raise ValueError("Цитата должна совпадать с полным проверяемым фрагментом.")
    names = extraction["prior_specialties"]
    if not isinstance(names, list):
        raise ValueError("Поле prior_specialties должно содержать список специальностей.")
    actual = [_normalize(name) for name in names]
    if len(actual) != len(expected) or set(actual) != set(expected):
        raise ValueError("Состав перечня специальностей расходится с источником.")
    return expected
