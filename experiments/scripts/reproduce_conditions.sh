#!/bin/sh
# Run from experiments. Requires the prepared offline MLX tree and roles-pilot.
set -eu
cd "$(dirname "$0")/.."
export PYTHONPATH="$PWD/../navigator-ai"
umask 077
export HF_HUB_OFFLINE=1 TOKENIZERS_PARALLELISM=false PYTHONDONTWRITEBYTECODE=1
mlx="${MED_MLX_HOME:-$HOME/.local/share/med-navigator/qwen3-1.7b-mlx}"
py="$mlx/.venv/bin/python"
mkdir -p reports
run="$(mktemp -d "$PWD/reports/conditions.XXXXXX")"
echo "Результаты $run"
"$py" scripts/condition_data.py

train_adapter() {
    name="$1"
    shift
    "$py" scripts/train_conditions.py --model "$mlx/model" --initial "$mlx/roles-pilot" \
        --output "$run/$name" "$@"
    "$py" scripts/conditions_bench.py conditions --model "$mlx/model" \
        --adapter "$run/$name" --validation --out "$run/$name-val.json"
}
train_adapter conditions-v2
train_adapter conditions-pairs --reverse-pairs
selected="$("$py" - "$run" <<'PY'
import json
from pathlib import Path
import sys
def score(name):
    return json.loads((Path(sys.argv[1]) / (name+"-val.json")).read_text())["selection_score"]
print(max(("conditions-v2", "conditions-pairs"), key=score))
PY
)"
echo "Выбрана модель $selected"
"$py" scripts/conditions_bench.py conditions --model "$mlx/model" \
    --adapter "$run/$selected" --out "$run/frozen.json"
"$py" scripts/conditions_bench.py rules --out "$run/rules.json"
"$py" scripts/conditions_bench.py pilot --model "$mlx/model" \
    --adapter "$mlx/roles-pilot" --out "$run/pilot.json"
"$py" scripts/roles_bench.py qwen --model "$mlx/model" \
    --adapter "$run/$selected" --history --out "$run/history.json"
"$py" scripts/summarize_conditions.py "$run" --out "$run/results.json"
echo "Сводка $run/results.json"
