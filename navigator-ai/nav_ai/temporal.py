"""Flag explicit time bounds that are absent from verified draft leaves."""
import re


_MONTH = (r"(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|"
          r"октября|ноября|декабря)")
_UNIT = r"(?:час(?:а|ов)?|месяц(?:а|ев)?|год(?:а)?|лет)"
_DATE = rf"(?:0?[1-9]|[12]\d|3[01]) {_MONTH} [12]\d{{3}}(?: (?:года|г\.))?"
_MARK = re.compile(
    rf"\b(?:"
    rf"(?:не менее|не более|более|менее) \d+ {_UNIT}|"
    rf"(?:до|с|после) {_DATE}|"
    rf"после (?:одного|1) года освоения|"
    rf"не реже (?:чем )?(?:(?:одного|1) раза|раза|раз) в \d+ {_UNIT}|"
    rf"составляет \d+(?:/\d+)? {_UNIT}"
    rf")(?!\w)", re.IGNORECASE,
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
