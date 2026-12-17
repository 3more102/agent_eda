# BOM Integration and Re-verification

Project-local flow for a reviewed BOM: the BOM is a gate, not a byproduct.

## Procedure

1. Freeze `verification/revision2_bom/BOM.json` (or equivalent) from the reviewed
   parts, with a per-part status: verified, conditional, or blocked. Record source
   URLs, hashes, and footprint snapshots in it. Do not mark a part verified because
   an alternative footprint exists in the installed library.
2. Write `component_assignments.json` from the frozen BOM via a small integration
   script. Per-part overrides apply here, not by hand-editing the generated
   schematic. For project-local manufacturer footprints, confirm the geometry
   audit passes (pad count, dimensions, centers, pitch, numbering) before
   overriding `footprint_id`.
3. Blocked parts stay blocked. A blocked part (missing/unreadable official
   drawing, rejected drawing, unresolved land pattern) is kept in the BOM with an
   explicit `blocked` status and never unblocked by substitution with an
   unverified candidate. A keep-current decision (stay with the current part) is
   recorded in the record's `review_status`, not re-approved by silence.
4. One regeneration pass derives both the `.kicad_sch` and the BOM: the generator
   reads `component_assignments.json` (`footprint_id`, `value`, `mpn`, `manufacturer`, `datasheet_url`), so the schematic, the BOM, and
   the audits all describe the same generation. Do not patch the `.kicad_sch` to
   match a stale BOM.
5. After regeneration: re-export `exported.net` with
   `kicad-cli sch export netlist -o <verification>/exported.net <root>.kicad_sch`,
   re-run ERC, and re-run the focused connectivity/geometry/integration audits.
   A stale exported netlist passes no gate for the regenerated design.
6. Only after all three artifacts are fresh, render the schematic PDF and report
   validated vs conditional vs blocked status per part.

## Why it matters

The generator consumes the BOM, but geometry audits only prove the local
footprint file matches the drawing — not the supply chain or solder process.
A re-verification of an old exported netlist after a BOM change is the single
most common stale-evidence error in this flow.
