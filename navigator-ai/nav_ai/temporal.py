"""Locate explicit time bounds and flag omissions from verified draft leaves."""
from datetime import date
import re


_MONTHS = ("января февраля марта апреля мая июня июля августа сентября октября "
           "ноября декабря").split()
_UNITS = {form: unit for unit, forms in {
    "year": "год года лет", "month": "месяц месяца месяцев",
    "day": "день дня дней суток сутки", "hour": "час часа часов",
}.items() for form in forms.split()}
_NUMBERS = {form: n for n, forms in enumerate((
    "один одного", "два двух", "три трех трёх", "четыре четырех четырёх", "пять пяти",
    "шесть шести", "семь семи", "восемь восьми", "девять девяти", "десять десяти",
    "одиннадцать одиннадцати", "двенадцать двенадцати", "тринадцать тринадцати",
    "четырнадцать четырнадцати", "пятнадцать пятнадцати", "шестнадцать шестнадцати",
    "семнадцать семнадцати", "восемнадцать восемнадцати", "девятнадцать девятнадцати",
), 1) for form in forms.split()}
_NUMBERS.update({form: n * 10 for n, forms in enumerate((
    "двадцать двадцати", "тридцать тридцати", "сорок сорока", "пятьдесят пятидесяти",
    "шестьдесят шестидесяти", "семьдесят семидесяти", "восемьдесят восьмидесяти",
    "девяносто девяноста", "сто ста",
), 2) for form in forms.split()})
_OPERATORS = {
    "более": ">", "свыше": ">", "не менее": ">=", "не ранее": ">=",
    "менее": "<", "не более": "<=", "не позднее": "<=", "составляет": "=",
    "не реже": "<=", "не чаще": ">=",
}
# Require a context marker. Bare dates and dates following «от» commonly
# identify an order or its registration, rather than a condition.
_DATE = rf"(?:\d{{1,2}}(?: (?:{'|'.join(_MONTHS)}) |\.\d{{1,2}}\.)\d{{4}}|\d{{4}}(?= ?(?:года|г\.)))"
_WORD = rf"(?:{'|'.join(_NUMBERS)})"
_NUMBER = rf"(?:\d+(?:[/,.]\d+)?|{_WORD}(?: {_WORD}){{0,2}})"
_MARK = re.compile(
    rf"\b(?:"
    rf"(?P<date_prefix>до|с|по|после|не позднее|не ранее) (?P<date>{_DATE})(?: ?(?:года|г\.))?"
    rf"|(?:"
    rf"(?P<frequency>не реже|не чаще)(?:,? чем)? (?:(?:одного|один|1) )?раза? в"
    rf"|(?P<comparison>не менее|не более|более|менее|свыше|составляет|после|до)(?:,? чем)?"
    rf") (?(frequency)(?:(?P<period>{_NUMBER}) )?|(?P<number>{_NUMBER}) )"
    rf"(?:календарн\w* |рабоч\w* |академическ\w* )?"
    rf"(?P<unit>{'|'.join(_UNITS)})(?: освоения)?"
    rf")(?P<inclusive> включительно)?(?!\w)", re.IGNORECASE,
)
_CONTINUOUS = re.compile(
    r"\bнепрерывн\w* стаж\w* (?:(?!(?:и|или|либо|стаж)\b)[а-яё-]+ ){0,12}$",
    re.IGNORECASE,
)


def _index(text: str) -> tuple[str, list[int]]:
    """Collapse whitespace and retain boundaries into the original characters."""
    parts, offsets = [], []
    for token in re.finditer(r"\s+|\S+", text):
        if token.group().isspace():
            parts.append(" ")
            offsets.append(token.start())
        else:
            parts.append(token.group())
            offsets.extend(range(token.start(), token.end()))
    offsets.append(len(text))
    return "".join(parts), offsets


def _iso_date(raw: str):
    if raw.isdecimal():  # A year alone does not establish a calendar day.
        return None
    day, month, year = raw.lower().replace(".", " ").split()
    month = int(month) if month.isdecimal() else _MONTHS.index(month) + 1
    try:
        return date(int(year), month, int(day)).isoformat()
    except ValueError:
        return None


def _quantity(raw: str):
    if raw.isdecimal():
        return int(raw) if len(raw) <= 9 else None
    parts = [_NUMBERS.get(word) for word in raw.lower().split()]
    # A hundred may precede tens or teens, tens may precede single digits.
    # Preserve unsupported fractions and malformed amounts for review.
    if None in parts:
        return None
    for a, b in zip(parts, parts[1:]):
        if not (a == 100 and b < 100 or 20 <= a < 100 and b < 10):
            return None
    return sum(parts)


def extract_bounds(text: str) -> list[dict]:
    """Return ordered lexical candidates with half-open source offsets.

    Frequency operators constrain the interval between occurrences. Bare
    «до», «с» and «после» leave equality unresolved. The optional continuous
    flag records an explicit nearby стаж qualifier, never an inferred default.
    """
    normalized, offsets = _index(text)
    bounds = []
    for mark in _MARK.finditer(normalized):
        start, end = offsets[mark.start()], offsets[mark.end()]
        if mark["date"]:
            kind, unit = "date", "date"
            prefix = mark["date_prefix"].lower()
            value = _iso_date(mark["date"])
        else:
            kind = "frequency" if mark["frequency"] else "duration"
            unit = _UNITS[mark["unit"].lower()]
            prefix = (mark["frequency"] or mark["comparison"]).lower()
            value = _quantity(mark["number"] or mark["period"] or "1")
        operator = _OPERATORS.get(prefix)
        if mark["inclusive"] and prefix in ("до", "по"):
            operator = "<="
        if value is None:
            operator = None
        bound = {
            "id": f"t{len(bounds) + 1}", "start": start, "end": end,
            "quote": text[start:end], "type": kind, "operator": operator,
            "value": value, "unit": unit, "review": operator is None,
        }
        if kind == "duration" and _CONTINUOUS.search(
                normalized, max(0, mark.start() - 200), mark.start()):
            bound["continuous"] = True
        bounds.append(bound)
    return bounds


def _unique_start(needle: str, text: str):
    start = text.find(needle)
    if not needle or start == -1 or text.find(needle, start + 1) != -1:
        return None
    return start


def _leaves(node):
    if "items" in node:
        for child in node["items"]:
            yield from _leaves(child)
    else:
        yield node["quote"]


def uncovered_temporal(block: dict, candidates: list[dict]) -> list[dict]:
    """Return review issues for a verified report and its original input block.

    Coverage is lexical: a whole marked occurrence must lie inside a verified
    leaf unambiguously located within its candidate and its physical block.
    """
    raw = block["text"]
    text, offsets = _index(raw)
    marks = list(_MARK.finditer(text))
    if not marks:
        return []
    covered = []
    for candidate in candidates:
        if candidate["block_id"] != block["id"] or candidate["page"] != block["page"]:
            continue
        evidence = " ".join(candidate["quote"].split())
        origin = _unique_start(evidence, text)
        if origin is None:
            continue
        for leaf in _leaves(candidate["requirements"]):
            quote = " ".join(leaf.split())
            local = _unique_start(quote, evidence)
            if local is not None:
                covered.append((origin + local, origin + local + len(quote)))

    issues = []
    for mark in marks:
        if any(start <= mark.start() and mark.end() <= end for start, end in covered):
            continue
        start, end = offsets[mark.start()], offsets[mark.end()]
        issues.append({
            "block_id": block["id"], "page": block["page"], "code": "needs_context",
            "quote": raw[start:end],
            "message": f"Сверьте срок в позиции {start + 1} исходного блока и условие, "
                       "к которому он относится. Однозначная цитата в листе требований отсутствует.",
        })
    return issues
