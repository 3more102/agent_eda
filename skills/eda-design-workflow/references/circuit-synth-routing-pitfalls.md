# Circuit-synth schematic generation and verification

## When to Use

Before trusting any schematic produced by the circuit-synth / `kicad_schematic_generate` toolchain — specifically when bilateral pin-pair symbols (transformers, ICs with opposite-side pin placement) are used. Also after every generator edit, to verify the emitted schematic matches the in-memory JSON.

## Why this exists

The kicad-schematic-generation tool (circuit-synth under `tools/`) emits a
`converter.kicad_sch` whose visual layout and connectivity do NOT always match
the in-memory JSON, even when generation exits 0 and reports `layout_quality
score: 96.5 / legal: true`. A silently-misrouted schematic is worse than a
clean error — it ships the wrong circuit.

## Pitfall: wire-escape convention is per symbol library (proven 2026-12-16/17)

In `circuit_synth/kicad/sch_gen/schematic_writer.py`, `_routing_endpoint` escapes wires at `angle = (pin.orientation + 180 + rotation) % 360`. This is CORRECT for symbols following the KiCad-standard convention, where file `orientation` points from the pin tip INTO the symbol body (verified against /usr/share/kicad/symbols: Device:C pin 1 has its tip at the top with orientation 270 = pointing down into the body, so +180 escapes up/outward). Measured on the KiCad-standard-library sst_2 converters (v4mhz + v5mhz) with `route_wires=True`: 14/14 nets match the canonical JSON by node set, TR1 isolation intact, ERC 0, BOM 20/20 — fully wired sheets that pass.

It is INVERTED for custom project-local libraries that store `orientation` pointing OUTWARD (away from the body): `cllc_1kw_400v.kicad_sym` T1 has its primary tips on the LEFT (x = -6.35) with orientation 180 (outward); KiCad-standard would store 0 (into the body). Those pins escape INTO the symbol under `route_wires=True` and the router merges nets across the body — on the CLLC board T1 primary and secondary merged (SW_S2/T_SEC_A spanned both sides) and SW_P2/T_PRI_W1 were lost, while ERC stayed at 0 errors and the BOM stayed intact. Dropping the +180 globally fixes inverted libraries but shorts standard-library designs (VIN+PRI_GND, SW_A+NODE_CPRI, NODE_SR+NODE_SA merged on sst_2) — the convention is per library, so no single global constant is correct.

Detection recipe (before wiring a custom library): read the `.kicad_sym`, take a pin whose tip is clearly on one side (e.g. leftmost x), and compare its `orientation` with the direction from the tip toward the symbol body: orientation pointing INTO the body = KiCad-standard (safe to wire); pointing OUTWARD = inverted (fix the library, or fall back to `route_wires=False`).

The JSON (`cllc_1kw_400v.json`) is CORRECT in every observed case — the failure appears only in the rendered schematic and the kicad-cli netlist. Do NOT edit the vendored `circuit-synth` source in the design projects (read-only); the router code itself is not the defect.

## Modes: wired routing (default) vs label-based fallback (route_wires=False)

`route_wires=True` is the default and produces fully wired schematics for
KiCad-standard-library designs (see the proven evidence above). Under wires, net
names become KiCad auto-names (`Net-(X-PadN)`, hierarchy-prefixed) — verify by
node-set matching, never by name. `route_wires=False` disables wire routing so
every pin carries an explicit local net label (0 wires, N labels; connectivity by
label matching, names preserved) — the safe mode for inverted-convention custom
libraries until the library is fixed to the KiCad-standard convention. Pass the
mode through the generator:

```python
result = SchematicGenerator(...).generate_project(
    json_file=str(json_path), force_regenerate=True, generate_pcb=False,
    placement_algorithm="hierarchical", schematic_placement="connection_aware",
    schematic_placement_config={"route_wires": False},
)
```

Required verification (in order, for BOTH modes):
- Wires mode: `grep -c "(wire" converter.kicad_sch` > 0 and there are no unexpected wires crossing a symbol body; label mode: wire count = 0 and `grep -c "(label "` equals the expected net count (plus a small number of power/global labels).
- Fresh netlist: `kicad-cli sch export netlist --format kicadsexpr -o netlist.out converter.kicad_sch`. Parse with regex on `(net (code "N") (name "...") ...)` and check each critical net (T_PRI_A, T_SEC_A, SW_P2, SW_S2, SEC_5V, HV_GND, SEC_GND) for correct pin assignments. Under `route_wires=True` the net NAMES are auto-generated — match nets to the canonical JSON by NODE SET (the set of (ref, pin) pairs), not by name.
- Compared against the canonical JSON netlist: every component pin-to-net assignment must match, AND the component ref sets must be equal — a missing symbol library drops components from the sheet with only an ERROR log line while generation still reports success (CLLC: 25 of 123 components silently dropped). JSON contains `#FLG_*` placeholder anchor nodes (routing labels); these are not real electrical connections and are absent from the exported netlist — compare after stripping flag anchors, not the raw node lists.
- ERC: parse `sheets[i].violations[]` (errors/warnings nested per sheet, NOT top-level `violations`). Top-level "Found N violations" is a count of items, not errors. ERC does NOT catch convention-induced net merges (observed 0 errors on the shorted CLLC sheet) — the netlist audit is the only gate.

Mitigations still apply:

- Never trust a `score: 100 / legal: true` layout-quality report. Check `schematic_layout.json` for `unrouted_net_count` and `unrouted_nets[]`. With `route_wires=False`, routing is disabled by design — do not accept the routing report as a gate.
- Verify transformer-like 4-pin symbols by hand: grep the emitted schematic for wires near the symbol and check that primary and secondary sides are connected only through the transformer.
- Unrouted nets (e.g. T_SEC_A, SW_S2, GATE_DRV_OFF_6) are hard FAILs in wires mode. In label mode they disappear by design — do not treat the disappearing act as a fix.

## Pitfall: ERC warnings are not all real errors

After regeneration, ERC will report `power_pin_not_driven`, `lib_symbol_issues`, `footprint_link_issues`, and `endpoint_off_grid` warnings. Treat only `power_pin_not_driven`, `pin_not_connected`, `short_circuit`, and `unconnected_pin` as functional failures. `endpoint_off_grid`, `lib_symbol_issues`, and `footprint_link_issues` are cosmetic and often stay at 50-60 warnings even in a clean schematic. The driver GND pin returning `power_pin_not_driven` errors is a symbol-typing bug — change `power_in` to `passive` in the symbol (e.g., a Kelvin-source reference pin is a signal, not a power input).

## Verification loop (after every generator change)

1. Re-run `python libraries/make_symbols.py` — count symbols (e.g. `grep -c "(symbol " cllc_1kw_400v.kicad_sym`).
2. Re-run `PYTHONPATH=<circuit-synth src> $VENV/bin/python schematic/generate.py` — confirm exit 0 and that `schematic_layout.json` reports 0 unrouted nets.
3. Run `kicad-cli sch erc --severity-all --format json -o erc_new.json converter.kicad_sch` — parse the JSON and bucket violations by severity/type. Report errors explicitly; document warnings with a one-line reason.
4. Run `kicad-cli sch export netlist --format kicadsexpr -o netlist_new.out converter.kicad_sch` — grep for the critical nets (HV_GND, SEC_5V, T_PRI_A, T_SEC_A, SW_P2, SW_S2) and confirm they are distinct and correctly populated.
5. Run `kicad-cli sch export bom --output bom_new.csv --format-preset CSV converter.kicad_sch` — count unique refs and confirm expected component classes (GaN, drivers, bias modules, resonant caps, bulk caps, ceramics, decoupling caps, RC gate-drive networks).
6. Sync `deliverables/` (copy-not-move, chmod a-w) and update the README status block.

## Reporting format (standing preference)

Every generator fix must be reported with: previous connectivity → corrected connectivity → expected electrical requirement → actual result → PASS/FAIL. A document rewrite is NOT FIXED; re-derive the electrical consequence of every corrected value or topology and re-check dependent tables.
