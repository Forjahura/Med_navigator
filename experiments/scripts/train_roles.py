"""Run MLX-LM in a dedicated process with a small allocation cache on the M2."""
import os
os.environ["HF_HUB_OFFLINE"] = "1"

import mlx.core as mx
from mlx_lm.lora import main

if __name__ == "__main__":
    mx.set_cache_limit(32 * 1024**2)
    try:
        main()
    finally:
        print(f"MLX peak: {mx.get_peak_memory() / 1024**2:.1f} MiB")
