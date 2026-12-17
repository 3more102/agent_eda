# Focused Verification Outside the Canonical Suite

Use when the project has no canonical suite for the changed artifact. Keep the
verifier and its evidence in `generated/<circuit>/verification/` (or the
project's established verification directory). Do not use temporary checks as
a substitute for the canonical suite when one exists.

## Required procedure

1. Create or update a focused verifier in the circuit's verification directory.
2. Check required root/child `.kicad_sch`, `.kicad_pro`, `.net`, generator, and library-table files are non-empty. Check simulation-result files when simulation is in scope.
3. Compile changed Python with the same project interpreter used for generation.
4. Parse changed JSON and validate expected PASS/FAIL fields and explicit fallback records.
5. Run every affected ngspice netlist in batch mode. Require a zero return code and a completion marker; a process exit alone is not enough if measurements are absent.
6. Render the current root schematic with `kicad-cli sch export svg`. Require at least one SVG output.
7. Read the current `erc.json`, count violations, and preserve the count in the report. ERC errors remain a hard schematic gate even if rendering and simulations pass.
8. Report `FOCUSED_VERIFY_PASS` only when all scoped checks above pass. This is
   a focused result, never “suite green”.
9. Keep commands and relevant outputs as verification evidence. Temporary
   render files may be removed after confirming the render succeeded.

## Exported-netlist connectivity checks

1. Export a fresh netlist from the root schematic with
   `kicad-cli sch export netlist -o <verification>/exported.net <root>.kicad_sch`;
   do not verify only the generator's source JSON or an older generated `.net`.
2. Build expected sets of `(reference, physical pin number)` for each intended
   net. Check critical interfaces independently against requirement-derived
   pin assignments, not solely a second serialization of generator inputs.
3. Compare complete net membership as well as names. KiCad may rename local
   wires to `Net-(...)`; accept a renamed net only when its complete physical
   pin set equals the expected set. Checking only that expected pins appear
   somewhere misses unintended extra connections or shorts.
4. Verify intentional no-connect pins separately: they must be absent from
   connected nets or present only in exporter-designated unconnected entries.
   Do not change their electrical types to manufacture a clean report.
5. Exclude logical ERC markers such as `PWR_FLAG` from physical-pin and BOM
   totals; KiCad may omit them from exported netlists. Check their supply-source
   role through native schematic inspection and ERC instead.
6. Resolve every physical component's footprint and check symbol-pin-to-pad
   coverage, including intentionally unused pins. Record land-pattern geometry
   review separately; matching pad numbers does not establish package geometry.
7. Compute declared counts from the checks actually performed. Keep connected
   physical pins, intentional NC pins, independent requirements, and physical
   components as separate totals so logical markers cannot inflate coverage.

## Status semantics

- `FOCUSED_VERIFY_PASS` means the changed artifacts execute, parse, render, and run their scoped checks.
- It does not mean ERC-clean, production-ready, fabrication-ready, or simulation-verified.
- If ERC has design errors, report `erc_status=BLOCKED` with the exact count and classify the schematic as preliminary/unverified.
- Behavioral/fallback simulations must list excluded IC behaviors and must not be reported as equivalent to validated vendor-macromodel simulation.
