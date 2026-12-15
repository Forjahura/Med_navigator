"""Prepare a document locally or ask DeepSeek for a draft. Never publishes rules."""
import argparse
import sys
from pathlib import Path

from .client import DeepSeekError, client_from_env
from .documents import prepare, write_report
from .draft import extract_draft


def main(argv=None):
    parser = argparse.ArgumentParser(description="Подготовка и разбор приказов Минздрава")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("models", help="показать доступные модели DeepSeek")
    pdf = commands.add_parser("prepare", help="извлечь страницы PDF без обращения к API")
    pdf.add_argument("--pdf", type=Path, required=True)
    pdf.add_argument("--pages", type=int, nargs="+", required=True, help="номера страниц с 1")
    pdf.add_argument("--number", required=True, help="номер приказа")
    pdf.add_argument("--url", required=True, help="ссылка на официальную публикацию")
    draft = commands.add_parser("draft", help="проверить фрагменты с помощью DeepSeek")
    draft.add_argument("--input", type=Path, required=True, help="JSON с source и blocks")
    for command in (pdf, draft):
        command.add_argument("--out", type=Path, help="путь к отчёту, по умолчанию stdout")
    args = parser.parse_args(argv)

    try:
        if args.command == "models":
            print("\n".join(client_from_env().list_models()))
            return 0

        source = args.pdf if args.command == "prepare" else args.input
        if args.out and args.out.resolve() == source.resolve():
            parser.error("Нельзя перезаписывать исходный файл.")
        if args.command == "prepare":
            result = prepare(args.pdf, args.pages, args.number, args.url)
        else:
            result = extract_draft(args.input, client_from_env())
        write_report(args.out, result)
        if args.command == "draft" and args.out:
            print(result["status"], *(issue["code"] for issue in result["issues"]), file=sys.stderr)
        return {"failed": 2, "unresolved": 3}.get(result.get("status"), 0)
    except (DeepSeekError, ValueError, OSError) as exc:
        print(exc, file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
