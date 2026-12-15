import unittest

from qwen.structural_cues import explicit_structure


class ExplicitStructureTest(unittest.TestCase):
    def check_cases(self, atoms, cases):
        for text, expected in cases:
            with self.subTest(text=text):
                self.assertEqual(explicit_structure(text, atoms), expected)

    def test_pairs(self):
        self.check_cases(["А", "Б"], [
            ("Нужны А, а также Б.", "all"),
            ("Допускается А только если есть Б.", "all"),
            ("Если имеются А и Б, заявка принимается.", "all"),
            ("А при наличии Б.", "all"),
            ("А и (или) Б.", "any"),
            ("По одному из направлений подготовки: «А», «Б».", "any"),
            ("Выполнены оба требования: А; Б.", "all"),
            ("А, Б.", "review"),
            ("Если А, то Б.", "review"),
        ])

    def test_grouping(self):
        self.check_cases(["А", "Б", "В"], [
            ("Нужны А, Б и В.", "all"),
            ("А или Б либо В.", "any"),
            ("А и (Б или В).", "all_any"),
            ("(А или Б), а также В.", "any_all"),
            ("А либо (Б и В).", "or_and"),
            ("(А и Б) либо В.", "and_or"),
            ("А и Б или В.", "review"),
            ("А или Б и В.", "review"),
            ("А, Б, В.", "review"),
            ("А или (Б и В.", "review"),
            ("На выбор: А или (Б и В).", "or_and"),
        ])

    def test_explicit_alternative_paths(self):
        self.check_cases(["X", "Y", "Z"], [
            ("Вариант 1 — X и Y. Вариант 2 — Z. На выбор.", "and_or"),
            ("Вариант 1 — X. Вариант 2 — Y и Z. На выбор.", "or_and"),
        ])

    def test_qualifications(self):
        self.check_cases(["А", "Б", "В"], [
            ("А при наличии подготовки по одной из специальностей: Б, В.", "all_any"),
            ("По одной из специальностей: А, Б и дополнительное образование В.", "any_all"),
            ("А либо Б при наличии В.", "or_and"),
            ("А при наличии Б и (или) В.", "all_any"),
            ("А и Б при наличии В.", "all"),
            ("По одной из специальностей: А, Б, В.", "any"),
        ])
        self.assertEqual(explicit_structure("А или Б (полученное до 2 мая 2011 г.)",
                                            ["А", "Б", "полученное до 2 мая 2011 г."]), "or_and")

    def test_operators_in_quotes_are_opaque(self):
        atoms = ["практика и стаж", "диплом или аттестат"]
        self.assertEqual(explicit_structure(" либо ".join(atoms), atoms), "any")

    def test_vetoes(self):
        self.check_cases(["А", "Б"], [
            ("Для одной должности А, а для другой Б.", "review"),
            ("А и Б не требуются.", "review"),
            ("А и Б за исключением выпускников.", "review"),
            ("Требование А или Б вступает в силу 1 мая.", "review"),
            ("Исключить А и Б.", "review"),
            ("А либо Б согласно поправкам.", "review"),
            ("А и Б в разных разделах.", "review"),
            ("А до 2020 г. или Б после 2020 г.", "review"),
            ("А. Нужны справка и Б.", "review"),
            ("Должности: А и Б.", "review"),
            ("Требуются А или Б?", "review"),
        ])
