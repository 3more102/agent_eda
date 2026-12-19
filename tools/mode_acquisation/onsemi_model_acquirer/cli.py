"""Command-line entry point for the standalone onsemi model acquirer."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from .service import OnsemiModelAcquirer


def main() -> int:
    parser = argparse.ArgumentParser(description="Acquire a public onsemi SPICE model.")
    parser.add_argument("part_number", help="Exact onsemi part number, e.g. 2N7002")
    parser.add_argument("--asset-type", default="spice", help="spice or pspice")
    parser.add_argument("--output", type=Path, default=Path("generated/onsemi_model_acquirer"))
    args = parser.parse_args()
    result = OnsemiModelAcquirer(args.output).acquire(args.part_number, args.asset_type)
    print(json.dumps(result.to_dict(), indent=2))
    return 0 if result.status.value in {"downloaded", "unavailable", "access_required", "paid"} else 1


if __name__ == "__main__":
    raise SystemExit(main())
