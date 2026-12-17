# Isolation-barrier netlist audit

## Symptom
After generation, the ERC report is clean of design errors — 0 errors, only cosmetic
warnings (`endpoint_off_grid`, `lib_symbol_issues`, `footprint_link_issues`) — except
one `[multiple_net_names]` warning, which names the two conflicting hierarchical labels
(e.g. "Both SW_P2 and SW_S2 are attached to the same items; SW_P2 will be used in the
netlist"). This is a net-list-level defect, not a cosmetic note: the exported netlist
lists the primary-side components and the secondary-side components in ONE net (e.g. PS2,
Q3, Q4, T1 pin 2, U3 together with PS5, Q7, Q8, T1 pin 4, U7).

## Root cause
Two distinct root causes have produced this symptom family:

1. **Hierarchical-label duplication** (`@circuit` decorator / child sheets): the
   sheet generator emits one `hierarchical_label` block per wire-segment-boundary crossing,
   not per sheet boundary. Multiple wires terminating the same net at the sheet edge produce
   duplicate `hierarchical_label` blocks at identical (or near-identical) coordinates.
   When the same net name is exposed at two boundaries of two different sheets, the two
   logical nets collapse onto the same exported net. Symptom: ERC `[multiple_net_names]`
   warning naming two conflicting labels.

2. **Per-library wire-escape convention** (`route_wires=True`): the router escapes
   wires at `orientation + 180`, which is correct for KiCad-standard symbols (file
   orientation points from the pin tip INTO the body) but inverted for custom
   project-local libraries that store orientation pointing OUTWARD (proven:
   `cllc_1kw_400v.kicad_sym` T1 primary tips on the left with orientation 180).
   Inverted pins escape into the symbol body and merge the nets on both sides.
   Symptom: primary-side and secondary-side components share ONE exported net
   (e.g. SW_S2/T_SEC_A spanned T1's primary and secondary pins), side-only nets
   vanish, and ERC passes 0 errors with NO multiple_net_names warning — the BOM
   stays intact. The JSON netlist records the intended connectivity correctly;
   only the exported `.kicad_sch` netlist shows the merge. Fix the custom
   library's orientation convention (make it KiCad-standard: orientation points
   from tip into the body), regenerate, and re-audit;
   `schematic_placement_config={"route_wires": False}` (label fallback) is the
   interim mode for that design until the library is fixed. Do not hand-edit the
   schematic, and do not "fix" it by globally dropping the +180 — that shorts
   standard-library designs instead (proven on sst_2: VIN+PRI_GND,
   SW_A+NODE_CPRI, NODE_SR+NODE_SA merged).

Removing `@circuit` decorators does NOT fix cause 2 — it is a routing bug, not a
hierarchical-label bug. Both symptoms are caught by the same verification step.

## Expected membership (CLLC 400 V board, PDF Rev A)
- SW_P1 = Q1/Q2 + resonant bank (Cr1-Cr4, Cr9) + T1 pin 1 + primary MGN low-side (PS1) +
  primary Si8271 GNDI passthrough (U1) + J3 + primary DC-link caps.
- SW_P2 = Q3/Q4 + T1 pin 2 + primary MGN low-side (PS2) + primary Si8271 (U3).
- SW_S1 = Q5/Q6 + resonant bank (Cr5-Cr8, Cr10) + T1 pin 3 + secondary MGN (PS4) +
  secondary Si8271 (U5) + J4 + secondary DC-link caps.
- SW_S2 = Q7/Q8 + T1 pin 4 + secondary MGN (PS5) + secondary Si8271 (U7).
- Barrier-crossing nets allowed to contain both primary and secondary refs: /5V_AUX
  (primary VIN of REM2A PS7 + primary Si8271 + primary MGN + U9 VCC), /GNDP (primary
  ground, primary-side refs only), /SEC_5V (secondary power output, secondary refs only).

## Parse recipe (kicadsexpr)
`kicad-cli sch export netlist --format kicadsexpr --output netlist_check.net schematic.kicad_sch`
(the JSON format is unsupported and exits 2). Split the file on `(net\n\s*\(code` (NOT
plain `(net` — the name is on the next line), regex `name` / `ref` / `pin`, and classify
each net's nodes by expected side using the component list. Do not trust the JSON
`schematic.net` or raw ERC alone for connectivity.

Under `route_wires=True` the exported net names are KiCad auto-names
(`Net-(X-PadN)`, hierarchy-prefixed) — match nets to the intended connectivity by
NODE SET (the set of (ref, pin) pairs), never by net name. Also require component
ref-set equality: the netlist refs must exactly equal the canonical JSON's
component refs (missing symbol libraries silently drop components — proven on
CLLC: 25 of 123 components absent while generation still reported success and the
layout report stayed legal).

## Verification
Assert the parse actually produced nets before trusting a "0 violations" result — a parser run against the wrong netlist format (e.g. the spice export instead of the kicadsexpr export) silently returns 0 nets and a clean-looking audit.
If any barrier-relevant net carries (ref, pin) nodes on the wrong side, treat the
schematic as UNVERIFIED. Fix the generator wiring (unique logical nets, distinct
sheet-boundary pins), regenerate, and rerun the netlist audit before handing off.
Never hand-edit the generated .kicad_sch to work around the symptom.
