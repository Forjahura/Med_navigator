#!/bin/sh
# Run in experiments. Requires both local PDFs, pypdf and the preserved links-v3.
set -eu
cd "$(dirname "$0")/.."
export PYTHONPATH="$PWD/../navigator-ai"
umask 077
export TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1
mlx="${MED_MLX_HOME:-$HOME/.local/share/med-navigator/qwen3-1.7b-mlx}"
py="$mlx/.venv/bin/python"
mkdir -p reports
run="$(mktemp -d "$PWD/reports/structure.XXXXXX")"
echo "Результаты $run"
../navigator-ai/.venv/bin/python scripts/structure_data.py
"$py" scripts/structure_control.py
"$py" -u scripts/structure_cache.py --model "$mlx/model" --initial "$mlx/links-v3"
"$py" -u scripts/train_structure.py --model "$mlx/model" --initial "$mlx/links-v3" \
    --output "$run/adapter"
"$py" -u scripts/bench_structure.py baseline --model "$mlx/model" \
    --adapter "$run/adapter" --initial "$mlx/links-v3" --pairs "$run/votes.json" \
    --cache "$run/checkpoints"
"$py" -u scripts/bench_structure.py assess --model "$mlx/model" \
    --adapter "$run/adapter" --pairs "$run/votes.json" --out "$run/structure.json" \
    --cache "$run/checkpoints"
echo "Сводка $run/structure.json"
