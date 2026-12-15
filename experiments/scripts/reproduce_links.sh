#!/bin/sh
# Run in experiments using the original local v2 adapter. All outputs are new.
set -eu
cd "$(dirname "$0")/.."
export PYTHONPATH="$PWD/../navigator-ai"
umask 077
export TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1
mlx="${MED_MLX_HOME:-$HOME/.local/share/med-navigator/qwen3-1.7b-mlx}"
py="$mlx/.venv/bin/python"
mkdir -p reports
run="$(mktemp -d "$PWD/reports/link.XXXXXX")"
echo "Результаты $run"
"$py" scripts/link_data.py
"$py" -u scripts/train_links.py --model "$mlx/model" --initial "$mlx/conditions-pairs" \
    --output "$run/adapter"
"$py" -u scripts/bench_links.py roles --model "$mlx/model" --adapter "$run/adapter" \
    --roles "$run/roles.json"
"$py" -u scripts/bench_links.py links --model "$mlx/model" --adapter "$run/adapter" \
    --initial "$mlx/conditions-pairs" --roles "$run/roles.json" --out "$run/comparison.json"
echo "Сводка $run/comparison.json"
