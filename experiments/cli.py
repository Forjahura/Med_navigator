"""Isolated experiments. No commands modify published route data."""
import argparse
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "navigator-ai"))
from nav_ai.documents import write_report


def run(args):
    if args.command == "analyze":
        from aviation import analyze
        from nav_ai.client import client_from_env
        return analyze(args.pdf, args.export, client_from_env())
    if args.command == "structure":
        from qwen.structure import positions, inspect_structure, load_structure
        positions(args.text, args.atoms)
        return inspect_structure(args.text, args.atoms, load_structure(args.model, args.adapter))
    if args.command == "conditions":
        from qwen.conditions import classify, classifier
        return classify(classifier(args.model, args.adapter), args.text, args.focus, args.other)

    from qwen.roles import inspect_limits
    if not args.model:
        return inspect_limits(args.input)
    from qwen.local import local_model
    with local_model(args.model, args.adapter) as scorer:
        return inspect_limits(args.input, scorer)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Отдельные проверки моделей навигатора")
    commands = parser.add_subparsers(dest="command", required=True)
    aviation = commands.add_parser("analyze", help="проверить одну ветвь авиационной медицины через DeepSeek")
    aviation.add_argument("--pdf", type=Path, required=True)
    aviation.add_argument("--export", type=Path, required=True)
    limits = commands.add_parser("limits", help="определить роль числовых ограничений")
    limits.add_argument("--input", type=Path, required=True)
    pair = commands.add_parser("conditions", help="распознать роль цитаты или связь пары")
    pair.add_argument("--focus", required=True)
    pair.add_argument("--other")
    group = commands.add_parser("structure", help="определить общую формулу двух или трёх цитат")
    group.add_argument("--atom", dest="atoms", action="append", required=True)
    for task in (pair, group):
        task.add_argument("--text", required=True)
    for task in (limits, pair, group):
        task.add_argument("--model", type=Path, required=task is not limits)
        task.add_argument("--adapter", type=Path, required=task is not limits)
    for task in (limits, pair, group, aviation):
        task.add_argument("--out", type=Path)
    args = parser.parse_args(argv)
    if args.command == "limits" and args.adapter and not args.model:
        parser.error("--adapter требует локальную модель --model.")
    if args.out:
        output = args.out.resolve()
        for key, item in vars(args).items():
            if key != "out" and isinstance(item, Path):
                if output == item.resolve() or (item.is_dir() and output.is_relative_to(item.resolve())):
                    parser.error("Результат должен храниться отдельно от исходных данных и моделей.")
    try:
        result = run(args)
        write_report(args.out, result)
        return 2 if result.get("status") == "failed" else 3
    except (ValueError, OSError, RuntimeError, ImportError, KeyError) as exc:
        print(exc, file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
