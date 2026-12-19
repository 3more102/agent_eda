# onsemi Model Acquirer

This independent package retrieves only publicly downloadable SPICE collateral
from onsemi's official site (direct `/pub/Collateral/` URLs and the public
model catalogue). It does not alter the existing Hermes model resolver or
schematic pipeline.

Known onsemi edge behaviour learned from live probing: wrong collateral names
return HTTP 200 with an HTML fallback page, so status codes can never be
trusted — every download is accepted or rejected by content sniffing only.
Archive members are verified individually and encrypted models (PSpice,
Cadence, LTspice headers) are rejected, because ngspice cannot read them.

When enabled as a Hermes project plugin, it registers the
`acquire_onsemi_model` tool in the `onsemi_model_acquirer` toolset. The tool
returns the acquirer's JSON evidence manifest and stores successful downloads
below `generated/onsemi_model_acquirer/`.

It has no third-party Python dependencies: it uses only the Python standard
library and runs in the existing Hermes EDA interpreter. It does not need a
separate virtual environment.

Run a live onsemi lookup and download:

```bash
python -m onsemi_model_acquirer.cli 2N7002 --asset-type spice
```

The command prints a JSON manifest. It returns a specific reason code rather
than guessing or bypassing login, licensing, payment, or third-party controls.
