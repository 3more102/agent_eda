# Hierarchical ERC debugging reference

## Trigger
Use when a generated hierarchical KiCad schematic emits multiple ERC classes at once: `pin_to_pin`, `hier_label_mismatch`, `power_pin_not_driven`, `pin_not_connected`, or custom-library warnings.

## Reproduction pattern

1. Read `verification/erc.json` and group by sheet, severity, and violation type.
2. Read the generated circuit JSON and list each child-sheet net with `(component, pin)` endpoints.
3. Compare output-to-output ERC item pairs against those logical net lists. In the isolated sensor-processing case, ERC attributed `U4` from the PT100 child to the current-output child even though the serialized nets kept `CURRENT_AMP_OUT`, `ADC_CURRENT`, `PT100_AMP_OUT`, and `ADC_PT100` separate. That indicates a hierarchy/placement attribution problem, not a confirmed logical short.
4. Do not edit the `.kicad_sch` directly. Fix `generate.py`, symbol sources, or library-table paths, regenerate with `force_regenerate=True`, then rerun ERC.

## Power-net emission and PWR_FLAG placement (verified on kicad-cli 10.0.4)

- Declaring `Net(name, is_power=True, power_symbol="power:GND")` triggers the
  auto-placed power-symbol post-write fix, which fails the envelope validation
  on many real layouts (`PlacementError: final power text escaped validated
  envelopes for [#PWR024, #PWR025, ...]`) and aborts generation before ERC
  runs. `tools/` is read-only, so do not patch the generator. The pragmatic
  fallback: keep GND nets as plain `Net()` and accept 5–10 GND-pin ERC errors
  (power_pin_not_driven / ground_pin_not_ground), documented as a generator
  gap, never as "pass".
- Adding a `power:PWR_FLAG` component with no required external net is a
  dead component: the generator does not auto-generate a wire from the flag's
  pin to the rest of the net. The ERC error it may mask (pin_not_connected or
  power_pin_not_driven) remains — remove the flag or wire it by hand, never
  leave it as cosmetic.
- kicad-cli 10.0.4 BOM/netlist/SVG exports all produce real output
  (e.g. 46-line BOM, 5000+-line kicadsexpr netlist, 15k-path SVG). A prior
  session reporting "empty export chain" should be re-verified with fresh
  exports before trusting — the right invocations are:
  - BOM: `kicad-cli sch export bom --output bom.csv <sch>` — `--output` is the FILE
  - Netlist: `kicad-cli sch export netlist --format kicadsexpr <sch> -o netlist.out`
  - SVG: `kicad-cli sch export svg <sch> -o svg/dir/` — `-o`/`--output` is a DIRECTORY

- SVG output trap (verified kicad-cli 10.0.4): passing `--output converter.svg`
  (or any file-style path) creates `converter.svg/` as a DIRECTORY containing
  `converter.svg` inside it — the wrong-form invocation succeeds silently, the
  plot looks fine, and `converter.svg` at the project root silently contains a
  directory of one file. Verify with `ls -ld converter.svg` before citing an
  SVG path in a report. The fix is to pass a directory (`-o ./converter_svg_out/`,
  then `mv converter_svg_out/converter.svg converter.svg`). Do not hand-rename the
  file from inside `converter.svg/`.
- ERC JSON structure (verified kicad-cli 10.0.4): `--format json --output <file>`
  writes `sheets[].violations[]` with the violations nested per sheet — there is
  NO top-level `violations` key. Parsing `data["violations"]` returns empty /
  KeyError and reports "0 violations" while the report contains 58 warnings.
  Either parse `[s["violations"] for s in data["sheets"]]` recursively, or read
  the `.rpt` output file which shows violations at top level.
- SPICE netlists (`--format spice`) are sparse by design: components without
  vendor SPICE models (e.g. PRELIMINARY project-local symbols) emit only
  pass-through placeholders (`__U1`) — sparse SPICE is expected and is NOT a
  generation bug. Sparse SPICE + a populated BOM/kicadsexpr is the correct
  steady state for this workflow.

## Fix order

- Correct datasheet pin mapping first. The INA826 case initially mapped the gain pins and input pins incorrectly; correcting the physical map reduced the ERC count.
- Fix project-local custom-library paths after every regeneration. circuit-synth may rewrite custom entries to `${KICAD10_SYMBOL_DIR}`; use `${KIPRJMOD}/libraries/<lib>.kicad_sym` and verify the bundled files exist.
- Keep pure controller/sensor power domains from becoming accidental shared hierarchical signal ports. Passing `GND`/`+5V` through multiple child sheets caused label mismatch and duplicate-wire preflight failures.
- A passive external connector does not drive KiCad power-input pins. Use a correctly placed `PWR_FLAG` or real power source. If automatic placement routes the flag wire through the component body, do not retry blindly; change the source/placement topology.
- Only as an explicitly documented preliminary-symbol workaround may external supply pins be changed from `power_in` to `passive`. This removes ERC source checking and must not be described as power validation.

## Verification

After the final edit, run the project's canonical verifier when available. If it
does not cover the changed circuit, run a focused verifier saved under the
circuit's verification directory. Check Python compilation, current artifact
paths, custom-library paths, custom pin types, current ERC JSON, and affected
ngspice netlists. Report focused results separately from suite status. Preserve
the ERC count and remaining error classes; never call a reduction an ERC pass.
