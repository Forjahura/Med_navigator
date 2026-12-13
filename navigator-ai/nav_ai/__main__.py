import argparse
import getpass
import json
import os
import sys
import tempfile
from pathlib import Path

from .client import DeepSeekClient, DeepSeekError
from .pipeline import DEFAULT_MODEL, analyze


def write_report(destination, result):
    if destination is None:
        print(json.dumps(result, indent=2, ensure_ascii=False))
        return
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=destination.parent,
                                     prefix=".nav-ai-", delete=False) as report:
        name = report.name
        try:
            json.dump(result, report, ensure_ascii=False, indent=2)
            report.write("\n")
            report.flush()
            os.fsync(report.fileno())
        except BaseException:
            Path(name).unlink(missing_ok=True)
            raise
    try:
        os.replace(name, destination)
    finally:
        Path(name).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description="ИИ-слой навигатора • DeepSeek")
    task = parser.add_subparsers(dest="command", required=True)
    task.add_parser("models", help="показать модели, доступные этому ключу")
    extract = task.add_parser("analyze", help="проверить поддерживаемый фрагмент приказа")
    extract.add_argument("--pdf", type=Path, required=True)
    extract.add_argument("--export", type=Path, required=True, help="JSON-выгрузка навигатора")
    extract.add_argument("--out", type=Path, help="записать результат в JSON (по умолчанию stdout)")
    prepare_cmd = task.add_parser("prepare", help="извлечь текст выбранных физических страниц PDF")
    prepare_cmd.add_argument("--pdf", type=Path, required=True)
    prepare_cmd.add_argument("--pages", type=int, nargs="+", required=True, help="страницы с 1")
    prepare_cmd.add_argument("--number", required=True, help="номер федерального приказа")
    prepare_cmd.add_argument("--url", required=True, help="официальная публикация")
    prepare_cmd.add_argument("--out", type=Path)
    draft_cmd = task.add_parser("draft", help="извлечь черновик условий из размеченных фрагментов")
    draft_cmd.add_argument("--input", type=Path, required=True, help="JSON с source и blocks")
    draft_cmd.add_argument("--out", type=Path)
    args = parser.parse_args()
    output = getattr(args, "out", None)
    if output:
        inputs = [getattr(args, field, None) for field in ("pdf", "input", "export")]
        if any(path and output.resolve() == path.resolve() for path in inputs):
            parser.error("Результат должен храниться отдельно от исходного документа и выгрузки.")
    if args.command == "prepare":
        from .prepare import prepare
        try:
            write_report(args.out, prepare(args.pdf, args.pages, args.number, args.url))
            return 0
        except (ValueError, OSError, RuntimeError) as exc:
            print(str(exc), file=sys.stderr)
            return 2
    key = os.environ.get("DEEPSEEK_API_KEY")
    if not key and sys.stdin.isatty():
        key = getpass.getpass("Ключ DeepSeek (скрытый ввод): ")
    if not key:
        parser.exit(2, "Укажите DEEPSEEK_API_KEY в окружении процесса.\n")
    model = os.environ.get("DEEPSEEK_MODEL", DEFAULT_MODEL)
    try:
        client = DeepSeekClient(key, model)
        if args.command == "models":
            print("\n".join(client.list_models()))
            return 0
        if args.command == "draft":
            from .draft import extract_draft
            result = extract_draft(args.input, client)
        else:
            result = analyze(args.pdf, args.export, client)
        write_report(args.out, result)
        if args.out:
            print(f"{result['status']} • {', '.join(issue['code'] for issue in result['issues'])}", file=sys.stderr)
        if result["status"] == "failed":
            return 2
        if result["status"] == "unresolved":
            return 3
        return 0
    except (DeepSeekError, ValueError, OSError) as exc:
        print(str(exc), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
