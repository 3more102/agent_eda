# Fully-wired hierarchical schematic emission (KiCad 10 .kicad_sch)

When the deliverable must contain real drawn wires (user rejects label-only
routing), do NOT re-enable the circuit-synth auto-router (vendor pin-escape bug
shorts bilateral symbols). Instead write a project-local emitter that parses the
canonical netlist + an existing schematic and emits `.kicad_sch` s-expressions
with explicit wires. Validate every rule below with a minimal single-element
probe file before trusting a full generation.

## Pin-position transform (calibrate before emitting)

- Pin absolute position from a placed instance: mirror first (`mirror x` →
  `y = -y`; `mirror y` → `x = -x`), rotate by the instance angle
  (`x' = x·cos - y·sin`, `y' = x·sin + y·cos`), then translate with **lib-y
  negated**: `abs = (X + x', Y - y')`. Skipping the y negation misplaces every
  pin.
- Escape direction: transform the pin tip (`pin point + dir·length`) the same
  way; escape = normalize(tip - point). Never hand-map orientation codes under
  mirror/rotation — transform two points instead.
- CALIBRATE against the existing schematic: with label-based routing, labels sit
  exactly on pin connection points; a correct transform reproduces all of them
  (NC pads excepted). Require ≥99% match before emitting anything.

## KiCad 10 parse rules (each one silently fails or corrupts otherwise)

- Junctions: multi-line, with FOUR-component color `(color 0 0 0 0)` and
  `(diameter 0)`. Three-component color fails to load the whole file.
- Symbol instance `instances` blocks: use the multi-line nested
  `(instances (project "" (path ...)))` form.
- Sheet pins require a direction token: `(pin "NAME" bidirectional (at ...) ...)`.
- `hierarchical_label` requires `(shape input|output|bidirectional)`.
- Symbol instance bodies copied from another file lack the `(at x y rot)` line
  (it precedes the captured body) — inject it explicitly after `(lib_id ...)`, or
  every symbol lands at the origin and all connectivity is lost.
- Property text repositioning: the property VALUE string sits between the
  property name and its `(at ...)`; the match pattern must be
  `\(property "Name" "Value"\s*\(at ...` — a name-only pattern never matches,
  leaving all reference/value text at the source file's coordinates (the classic
  'text scattered outside the sheets' symptom). Keep the captured `(at ` inside
  group 1 and do not repeat it in the replacement.
- Emit junctions for every T where a segment passes strictly through a point that
  is also a wire endpoint, and for any point meeting ≥3 wire paths. Endpoint-only
  coincidence (2 endpoints) needs no dot. Wires crossing without a dot do not
  connect — that is the semantics, not a bug.
- Power symbols (ground rails): place the symbol pin exactly ON a wire endpoint
  and emit a junction there. A power pin on a wire interior without a junction
  does not connect — the whole rail silently disappears from the netlist.
- Keep sheet paper extents larger than every routed zone (lane bands, trunk
  fields). Elements beyond the paper edge make KiCad silently drop the sheet's
  content or refuse to load it. An empty netlist from a file that loads means a
  child sheet failed — export each child sheet individually to isolate.
- Annotate power-symbol references uniquely (`#PWR1`, `#PWR2`, ...); leaving
  `#PWR?` triggers 'schematic has annotation errors' on every export.
- Never route or label auto-NC nets (names like `unconnected-(U19-NC-Pad7)`):
  leave the pin bare to match the reference netlist. Flag symbols (PWR_FLAG) may
  carry zero netlist nodes in the reference — emit them bare, never mark their
  pins NC, never wire them.

## Bus-trunk routing rules (deterministic, auditable)

- Give EVERY net a unique trunk x, and give left-facing pins a per-net unique
  riser x and a per-net unique lane y. If two nets share any coordinate axis
  value over overlapping ranges, KiCad merges them (collinear overlap connects
  without a junction). Uniqueness by construction beats auditing.
- Classify pins by GEOMETRIC side (pin x relative to the component center), never
  by escape orientation (dx): some symbols are drawn backwards (a regulator's IN
  pins sit on the right side facing left), and orientation-based routing sends
  those runs across the body where they overlap the opposite side's same-y runs.
- Classify in ONE coordinate space: compare the pin's lib-relative offset to zero,
  never the reference schematic's absolute pin coordinate against the new sheet
  placement x — mixed coordinate spaces make the left/right split effectively
  random, and every misclassified pin lands its run on a foreign trunk.
- Symmetric side-trunk scheme (final, robust for backwards-drawn multi-pin ICs):
  per-net unique LEFT trunk (grid-stepped) for geometric-left pins, per-net unique
  RIGHT trunk for geometric-right and vertical pins, and a per-net bridge y below
  the component zone joining the two for dual-side nets. Stubs follow each pin's
  own dx even when the run goes the other way (the wire endpoint on the pin is
  what carries connectivity; run direction is cosmetic). The earlier jog/riser/
  lane variant leaves a same-y overlap between a backwards IC's right-side run and
  the opposite side's jog — do not mix the two schemes.
- One component column per sheet. Multi-column layouts put the first column's
  trunk band on top of the second column's components and merge nets. Use a
  single column with custom paper (`(paper "User" W H)`) sized to content.
- Sheet display height must fit all sheet pins unclamped — clamping pins to a
  sheet edge stacks several nets on one y and their root-side stubs overlap.
- Do NOT snap pin-derived coordinates to the 1.27 mm grid: library pin offsets
  can be off-grid (e.g. 1.9 mm), and snapping moves wire endpoints off pins,
  silently disconnecting them. Grid-align only generator-invented coordinates
  (lane steps 1.27, riser steps 1.27, trunk steps ≥6.35, component placements) —
  pin endpoints stay exact.
- Root sheet: one drop per (sheet, net) with a per-net unique x offset and a
  per-net channel y. Same-x verticals from one sheet with overlapping y ranges
  merge every net on that sheet. Keep every drop x inside its own sheet's gap so
  it can never equal another sheet's pin-column x or pass through another sheet's
  pins — a wire passing through a hierarchical pin endpoint connects that foreign
  pin.

## Verification loop (in order, per generation)

1. Paren/string balance check on every emitted file (depth returns to 0, no
   negative depth).
2. Export each child sheet individually with `kicad-cli sch export netlist` —
   the root loads 'successfully' with an empty netlist if a child fails to load.
3. Geometry audit before blaming KiCad: union-find over collinear overlaps
   (same x with overlapping y spans, or same y with overlapping x spans) must
   yield exactly one cluster per net; every pin must coincide with a wire
   endpoint. These two audits localize merge bugs to a coordinate in one pass.
4. Export the root netlist and compare pin-to-net membership against the
   canonical reference netlist, keyed by net-name suffix after stripping the
   sheet-path prefix (KiCad flattens names as `/sheetpath/NAME`). Diagnostic
   symptoms: every pin on its own `Net-(Ref-Pad)` net = wires never touched pins
   (placement/transform bug); a net named after one sheet absorbing pins from
   other sheets = a foreign junction dot or a power symbol on the wrong wire.
5. ERC with `--severity-all` on the root; classify errors vs the reference
   schematic's own ERC profile (off-grid and lib-symbol warnings are expected
   and match the reference's baseline).
6. Render SVG and inspect: text must travel with its symbol, lanes must not
   cross component bodies, junction dots must appear at every T.

Audit-harness caution: a hand-rolled top-level element splitter that slices the
file by depth can cut one byte short and glue the next element onto the closing
paren, producing phantom parse failures that send you hunting nonexistent bugs.
Validate any bisection harness against a file that is known to load before
trusting its verdicts.
