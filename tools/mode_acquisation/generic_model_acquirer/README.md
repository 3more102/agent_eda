# Generic Model Acquirer

Vendor-agnostic fetch-and-verify for SPICE models. The design contract
(decided 2026-12-18): the *agent* performs web discovery with its WebSearch
tool and passes candidate URLs here; this tool never trusts a candidate.
Every download is accepted or rejected purely by content sniffing —
plain-text SPICE statements (.SUBCKT/.MODEL), correct part mention, no HTML,
no PDF, no encrypted models (PSpice, Cadence and LTspice encrypted headers
all count). Archive members are content-verified individually; a zip is
accepted only when at least one member is plain-text SPICE. If nothing
passes, the result is an honest reason code with the full trial record —
never a wrong file.

It is the any-other-vendor fallback in the model-acquisition skill's
manufacturer table (TI/ADI/NXP/ST/onsemi have dedicated acquirers).

When enabled as a Hermes project plugin, it registers the
`fetch_spice_model_from_urls` tool in the `generic_model_acquirer` toolset.
Saved files land below `generated/generic_model_acquirer/` with SHA-256
digests in the returned manifest.

It has no third-party Python dependencies: it uses only the Python standard
library and runs in the existing Hermes EDA interpreter. It does not need a
separate virtual environment.

Run a live fetch:

```bash
python -m generic_model_acquirer.cli 2N7002 \
    "https://www.onsemi.com/pub/Collateral/2N7002.LIB"
```
