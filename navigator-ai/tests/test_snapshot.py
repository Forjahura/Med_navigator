import hashlib
import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

from nav_ai import snapshot


def export(*rows):
    data = {"Данные": rows, "КоличествоСтрок": len(rows), "Успешно": True,
            "СлужебноеПоле": {"редакция": 2}}
    return json.dumps(data, ensure_ascii=False).encode("utf-8-sig")


def reference(name, code):
    return {"type": "CatalogRef", "name": name, "uid": code, "catalog": ""}


class SnapshotTests(unittest.TestCase):
    def test_role_specific_dictionaries_and_non_contiguous_duplicates(self):
        target = reference("Профиль", "demo-target")
        prior = reference("Профиль", "demo-education")
        row = {
            "Специальность": target,
            "ВторойУровеньОбразование1Специальность": prior,
            "ВторойУровеньОбразование2Специальность": reference("Второй", "demo-2"),
            "ВторойУровеньОбразованиеВГруппе": True,
            "ТретийУровеньОбразование1": reference("Программа", "demo-program"),
            "ТретийУровеньОбразованиеМинМесяцев1": 2.5,
            "ТретийУровеньОбразованиеДействуетПо": "2021-06-30T00:00:00",
            "ПервыйУровеньОбразованиеНеактуально1": True,
            "ГруппаДолжностей": reference("Группа", "demo-group"),
            "Должность": reference("Должность", "demo-position"),
        }
        raw = export(row, {"Специальность": target}, dict(reversed(row.items())))
        data = snapshot.pack(raw)
        self.assertEqual(data["order"], [0, 1, 0])
        self.assertEqual(len(data["records"]), 2)
        self.assertEqual(data["base_version"], hashlib.sha256(raw).hexdigest())
        refs = data["dictionaries"]
        self.assertEqual(refs["targets"], [target])
        self.assertEqual(refs["education_specialties"][0], prior)
        self.assertEqual(refs["programs"], [row["ТретийУровеньОбразование1"]])
        self.assertEqual(refs["dates"], ["2021-06-30T00:00:00"])
        self.assertEqual(refs["positions"], [row["Должность"]])
        self.assertEqual(refs["position_groups"], [row["ГруппаДолжностей"]])
        self.assertEqual(snapshot.restore(data), json.loads(raw))
        snapshot.verify(data, raw)

    def test_missing_empty_and_distinct_scalar_types(self):
        values = [None, "", 0, False, 0.0, 1, True, 1.0, 2.5, ["x", None]]
        raw = export({}, *[{"НовоеПоле": value} for value in values])
        data = snapshot.pack(raw)
        self.assertEqual(len(data["records"]), len(values) + 1)
        restored = snapshot.restore(data)["Данные"]
        self.assertNotIn("НовоеПоле", restored[0])
        for record, value in zip(restored[1:], values, strict=True):
            self.assertIs(type(record["НовоеПоле"]), type(value))
            self.assertEqual(record["НовоеПоле"], value)

    def test_empty_export(self):
        raw = export()
        self.assertEqual(snapshot.restore(snapshot.pack(raw)), json.loads(raw))

    def test_invalid_export(self):
        for text in ['[]', '{}', '{"Данные":[1]}', '{"Данные":[],"Успешно":false}',
                     '{"Данные":[],"КоличествоСтрок":1}', '{"Данные":[],"Данные":[]}',
                     '{"Данные":[{"x":NaN}]}']:
            with self.subTest(text=text), self.assertRaises(ValueError):
                snapshot.pack(text.encode())

    def test_wrong_version_and_corrupt_snapshot(self):
        raw = export({"x": 1})
        data = snapshot.pack(raw)
        with self.assertRaisesRegex(ValueError, "версии"):
            snapshot.verify(data, raw + b" ")
        data["order"].append(0)
        with self.assertRaisesRegex(ValueError, "сумма"):
            snapshot.restore(data)

    def test_invalid_indexes_are_not_python_list_offsets(self):
        for invalid in (-1, 1, False, "0"):
            data = snapshot.pack(export({"x": True}))
            data["records"][0][0] = invalid
            data["checksum"] = snapshot._digest({k: v for k, v in data.items() if k != "checksum"})
            with self.subTest(index=invalid), self.assertRaisesRegex(ValueError, "индекс"):
                snapshot.restore(data)

    def test_cli_round_trip_and_refusal_to_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp, redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            folder = Path(tmp)
            src, packed, dst = (folder / f"{name}.json" for name in ("source", "snapshot", "out"))
            raw = export({"x": 2.5}, {"x": ""})
            src.write_bytes(raw)
            snapshot.main(["pack", "--input", str(src), "--out", str(packed)])
            snapshot.main(["verify", "--input", str(packed), "--export", str(src)])
            snapshot.main(["restore", "--input", str(packed), "--out", str(dst)])
            self.assertEqual(json.loads(dst.read_bytes()), json.loads(raw))
            for command, path in (("pack", src), ("restore", packed)):
                with self.assertRaises(SystemExit) as exc:
                    snapshot.main([command, "--input", str(path), "--out", str(src)])
                self.assertEqual(exc.exception.code, 2)
                self.assertEqual(src.read_bytes(), raw)
            self.assertEqual(set(folder.iterdir()), {src, packed, dst})
