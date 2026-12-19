"""Command-line entry point for the standalone generic SPICE model fetcher."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from .service import GenericSpiceFetcher


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Download and content-verify a SPICE model from candidate URLs.")
    parser.add_argument("part_number", help="Exact manufacturer part number, e.g. NCP1252")
    parser.add_argument("candidate_urls", nargs="+", help="http(s) URLs to try, best first")
    parser.add_argument("--output", type=Path, default=Path("generated/generic_model_acquirer"))
    args = parser.parse_args()
    result = GenericSpiceFetcher(args.output).fetch_from_urls(args.part_number, args.candidate_urls)
    print(json.dumps(result.to_dict(), indent=2))
    return 0 if result.status.value in {"downloaded", "unavailable", "access_required"} else 1


if __name__ == "__main__":
    raise SystemExit(main())
