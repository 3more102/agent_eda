#!/usr/bin/env python3
"""Record this checkout's update channel as ``main`` during setup.

Called by setup-hermes.sh / setup-hermes.ps1 with the bootstrap interpreter,
before the user ever runs ``eda``, so ``eda update`` follows the source
branch (every main commit) instead of waiting for the next published
release. A source install of the official repository would otherwise
default to the release-pinned ``stable`` channel and hold at its
clone-time commit.

Idempotent and respectful of an explicit choice: an existing
``update.installs`` record for this install is kept untouched and only
reported. Best-effort: any failure prints the manual fallback and exits 0,
so setup itself never breaks.

Runs under the bare bootstrap interpreter on purpose: the update-channel
machinery is a stdlib/in-repo leaf (see hermes_cli/update_channel.py).
"""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

FALLBACK = "eda update --set-channel main"


def _existing_channel(config_path: Path):
    from hermes_cli.config import require_readable_config_before_write

    from hermes_cli.update_channel import channel_record

    config = require_readable_config_before_write(config_path)
    return channel_record(config, ROOT).get("channel")


def main() -> int:
    try:
        from hermes_cli.config import get_config_path

        from hermes_cli.update_channel import set_install_channel

        current = _existing_channel(get_config_path())
        if current:
            print(f"Update channel for this install: {current} (kept)")
            return 0
        key = set_install_channel("main", ROOT)
        print(f"Update channel for {key}: main")
        print("eda update now brings the latest main commit.")
        return 0
    except Exception as exc:  # best-effort: never fail setup
        print(f"Could not set the update channel ({exc});")
        print(f"run '{FALLBACK}' after setup to follow main commits.")
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
