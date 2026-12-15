"""Conservative corroboration of a proposed relation between exact quotations."""

import re


# Vetoes apply even inside a quotation. Logical operators, in contrast, are
# read only outside the quotations, which can themselves contain whole lists.
_UNSAFE = re.compile(
    r"\b(?:не(?! (?:менее|более|реже|позднее)\b)|нет|без|кроме(?! того)|отсутств\w*|"
    r"исключ\w*|измен\w*|поправ\w*|редакци\w*|заменить|внести|включить|изложить|"
    r"дополнить|утрати\w*|вступ\w* в силу|действу\w*|применя\w*|срок действия|"
    r"сноск\w*|раздел\w*|приложени\w*|уточн\w*|спорн\w*|оспарива\w*|"
    r"должности|должностей|приостанов\w*|анкет\w*|отчет\w*|архив\w*|упомина\w*|"
    r"перечислены|поля|строк\w*|сомнени\w*|неясн\w*|неоднозначн\w*)\b"
)
_CHOICE = re.compile(
    r"\b(?:(?:одн\w*|люб\w*) из|на выбор|по выбору|выбор между|"
    r"взаимозаменяем\w*|достаточно люб\w*|одной позиции)\b"
)
_ALL = re.compile(
    r"\b(?:оба|обе|кажд\w*|все(?:х)? (?:три|трех|условия|требования)|"
    r"совокупност\w*|одновременно|вместе|сочетани\w*|пара (?:условий|оснований))\b"
)
_REQUIRES = re.compile(
    r"\b(?:при наличии|при условии|при обязательном|только если|"
    r"если (?:есть|име\w*|представлен\w*|подтвержден\w*))\b"
)
_EXTRA = re.compile(
    r"\b(?:дополнительн\w* обязательн\w*|дополнительно|кроме того|второе требование|для обоих|во всех случаях|"
    r"в любом случае|независимо от выбора|при этом обязательно|обязательно прилагается)\b"
)
_OR = re.compile(r"\b(?:или|либо)\b")
_AND = re.compile(r"\b(?:и|а также|плюс|так и)\b")
_LIST = re.compile(r"[,;.:]\s*(?:\d+[.)])?")
_DATE = re.compile(r"(?:полученн\w* )?(?:до|с|после) \d{1,2} [а-я]+ \d{4}(?: г\.?)?")


def _normalize(fragment: str) -> str:
    fragment = " ".join(fragment.lower().replace("ё", "е").split())
    # A quoted title between two spans is not a connective.
    fragment = re.sub(r'"[^"]+"|«[^»]+»', ' название ', fragment)
    fragment = re.sub(r"\bи\s*(?:\(\s*или\s*\)|/\s*или\b)", "или", fragment)
    return fragment.strip(' «»"')


def _link(gap: str) -> str:
    """Identify a single operator. Leave punctuation for scoped list rules."""
    gap = gap.strip(' ()«»"')
    if _LIST.fullmatch(gap):
        return "list"
    if re.search(r"[.;]", gap) and not _EXTRA.search(gap):
        return "review"
    if _OR.search(gap):
        return "review" if _AND.search(gap) else "any"
    if re.search(r"\b(?:альтернатив\w*|вместо)\b", gap):
        return "any"
    if _AND.search(gap) or _REQUIRES.search(gap) or _EXTRA.search(gap):
        return "all"
    if re.match(r"^(?:с|со|в сочетании с|по одной из|по одному из)\b", gap):
        return "all"
    return "review"


def _uniform(link: str, choice: bool, together: bool) -> str:
    if link == "list":
        if choice == together:
            return "review"
        return "any" if choice else "all"
    if (choice and link == "all") or (together and link == "any"):
        return "review"
    return link


def _grouped(parts: list[str]) -> set[tuple[int, int]] | None:
    """Map each parenthesis pair to the range of spans it encloses."""
    stack = []
    groups = set()
    for i, part in enumerate(parts):
        for bracket in re.findall(r"[()]", re.sub(r"\b\d+\)", "", part)):
            if bracket == "(":
                stack.append(i)
            elif stack:
                groups.add((stack.pop(), i))
            else:
                return None
    return None if stack else groups


def explicit_structure(text: str, atoms: list[str]) -> str:
    """Return a corroborated formula, or review if scope or grouping is unclear."""
    if len(atoms) not in (2, 3):
        return "review"
    gaps = []
    pos = 0
    for atom in atoms:
        start = text.find(atom, pos)
        if not atom or start < 0:
            return "review"
        gaps.append(_normalize(text[pos:start]))
        pos = start + len(atom)
    head, tail = gaps.pop(0), _normalize(text[pos:])
    source = " ".join(text.lower().replace("ё", "е").split())
    if "?" in text or _UNSAFE.search(source) or re.search(r"\bесли\b.*?[,;] то\b", source):
        return "review"
    if any(re.search(r"\b(?:для(?! обоих)|должност\w*|специальность|категори\w*)\b", s)
           for s in gaps):
        return "review"

    groups = _grouped([head, *gaps, tail])
    if groups is None:
        return "review"
    outside = " ".join([head, *gaps, tail])
    if re.search(r"\b(?:до|с|после|по) \d+(?:[. ]|$)", outside) or _DATE.fullmatch(_normalize(atoms[0])):
        return "review"

    # Parentheses around a dated qualification restrict its own branch.
    for i, atom in enumerate(atoms[1:]):
        following = gaps[i + 1] if i + 1 < len(gaps) else tail
        if _DATE.fullmatch(_normalize(atom)):
            if not (gaps[i].endswith("(") and following.startswith(")")):
                return "review"
            if _OR.search(gaps[i]):
                return "review"
            gaps[i] = "при наличии"

    first = gaps[0]
    left = _link(first)
    choice = bool(_CHOICE.search(head) or _CHOICE.search(tail))
    together = bool(_ALL.search(head) or _ALL.search(tail))
    if len(atoms) == 2:
        if "взаимозаменяем" in tail and left == "all":
            return "any"
        return _uniform(left, choice, together)

    second = gaps[1]
    right = _link(second)
    # A repeated branch heading introduces an alternative only with an
    # explicit selection instruction.
    if choice and "вариант" in head:
        if "вариант" in first:
            left = "any"
        if "вариант" in second:
            right = "any"
    if left == right:
        return _uniform(left, choice, together)
    if right == "list":
        if _CHOICE.search(first):
            right = "any"
        elif _ALL.search(first):
            right = "all"
    if left == "list":
        if _CHOICE.search(head):
            left = "any"
        elif _ALL.search(head):
            left = "all"
        elif first == ",":
            left = right  # A, B и C / A, B или C

    if "review" in (left, right) or "list" in (left, right):
        return "review"
    if left == right:
        return _uniform(left, choice, together)

    # Operator precedence is never inferred from the order of и and или.
    group_ab = (0, 2) in groups
    group_bc = (1, 3) in groups
    if left == "all":
        group_ab |= bool(_ALL.search(head))
        group_bc |= bool(_CHOICE.search(first) or _REQUIRES.search(first) or _EXTRA.search(first))
    else:
        group_ab |= bool((_CHOICE.search(head) and not group_bc) or _EXTRA.search(second))
        group_bc |= bool(_ALL.search(first) or _REQUIRES.search(second) or
                         _REQUIRES.search(first) or second in ("с", "со"))
    if re.search(r"\bлибо\b", head) and "либо" in first + second:
        group_ab |= left == "all"
        group_bc |= right == "all"
    if choice and "вариант" in head:
        group_ab |= "вариант" in second
        group_bc |= "вариант" in first
    if group_ab == group_bc:
        return "review"
    if left == "all":
        return "and_or" if group_ab else "all_any"
    return "any_all" if group_ab else "or_and"
