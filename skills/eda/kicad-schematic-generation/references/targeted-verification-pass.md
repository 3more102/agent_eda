# Targeted Verification Pass (Post-Generation, Pre-Simulation Freeze)

Use when the user asks for a final targeted electrical/component verification
before the schematic is frozen for simulation. This is the pattern used to
close out a power-electronics or converter schematic before the SPICE
simulation stage. It is NOT a blanket ERC pass — it is an explicit checklist
of the electrical semantics, safety features, and component selections that
the schematic's individual parts depend on.

## Procedure

1. Re-derive the electrical semantics of every gated function, not just the
   topology. For supervisors: check each part's datasheet exhaustively — verify
   the output stage (sink-type vs push-pull) against the datasheet text, not a
   family-level claim. Active-low reset supervisors (LM809, LM810, MAX809) wire
   RESET (active-low) directly to the downstream active-high EN pin of a gate
   driver or isolated channel. Do NOT add an external pull-up — that contends
   with an actively-driven output. Per the TI LM809 datasheet (Figure 7), when
   the downstream input is a high-impedance CMOS device, add a 100 kΩ resistor
   from RESET to GND — the output stops sinking below ~1 V VCC, so without the
   pull-down the line can drift undeterministically (unsafe: gates could drive).
   Do NOT write unverified electrical-type claims ("push-pull", "open-drain")
   into project-local symbol descriptions or elsewhere — record the datasheet's
   actual wording. Verify the actual datasheet's reset threshold, output
   behavior at brown-out, and EN-polarity of the downstream inputs.
2. Verify individual protection features are wired per their datasheet — e.g.
   gate-bias undervoltage-protection, coordinated bridge shutdown, soft-start,
   soft-stop, latch-off. Check the actual datasheet/diagram rather than
   assuming the stock symbol's electrical type covers it.
3. Verify NTC part selection against energy, current, temperature, and hot
   restart: rated current at actual bias and max temperature, inrush energy
   at actual source impedance, and behavior on restart after a hot fault.
   If the NTC cannot satisfy all constraints, define external precharge and
   say so explicitly — do not present an NTC as a complete solution.
4. Verify bleeder resistor power derating and worst-case discharge time —
   power at max V, discharge from the stored energy, and time to safe voltage.
5. Verify capacitor effective capacitance using the MANUFACTURER's DC-bias and
   temperature derating curves, not a rule of thumb. Apply nominal tolerance,
   bias retention at the actual bias voltage, and temperature retention —
   and re-sum the full worst-case budget against the datasheet minimum.
6. Verify insulation working-voltage ratings (continuous, not just flash) —
   for barrier components (isolation modules, gate-bias modules, digital
   isolators) check the datasheet's continuous working-voltage line, UL/IEC
   rating, and reinforced vs basic status, not just the surge/flash rating.
7. After any correction, regenerate the entire stack in ONE pass: schematic
   (.kicad_sch), BOM, netlist, ERC. Re-export the netlist from the regenerated
   root schematic — do not cite a stale exported netlist. Verify complete
   pin-to-net connectivity equivalence against the approved pin assignments
   (see references/bom-integration-and-reverification.md).
8. Synchronize deliverables (BOM, netlist, SPICE, verification reports) with the
   authorization and freeze the schematic revision. Then verify the freeze by
   checksum: `md5sum schematic/<artifact> deliverables/<sub>/<artifact>` for
   every copied file — they must match byte-for-byte. Then update `deliverables/README.md`
   with the freeze date/revision and a read-only notice. Do NOT push new
   simulation-evidence files (e.g. schematic-to-SPICE equivalence reports, staged
   simulation results) into the frozen deliverables/ directory — they live in the
   project's `simulation/` directory alongside the simulation source. The freeze
   is explicit: name the revision, record the command/output evidence in the
   project verification directory, and do not present it as clean when items remain
   unverified.

   Concrete mechanic:
   - `chmod -R u+w deliverables/` (temp write)
   - `cp schematic/<fresh> deliverables/<sub>/<fresh>` for every corrected artifact
   - `chmod -R a-w deliverables/` (restore read-only)
   - `md5sum` each copied file pair — confirm byte-identical
   - Update README.md with the freeze note, then restore read-only on README.md
   - If the user did NOT authorize the chmod/sync in the same turn, STOP before
     touching deliverables/ and present the authorization request.

## Controlled revision of an already-generated schematic

When the user authorizes revising a previously generated and frozen schematic:

- Correlate ALL representations by timestamp AND content before changing anything:
  the frozen deliverables' netlist/BOM may come from an OLDER generator pass than the
  live `generate.py` (the reported defect may already be fixed in the live source, just
  never re-frozen), and an intermediate unfrozen pass may have silently REVERTED a
  component value (e.g. a driver ordering-code suffix flipping back). Verify every
  authorized change in the freshly exported netlist of the REGENERATED schematic by
  grepping for the exact value against the authorized change list.
- Re-run the isolation-boundary audit per revision, not once per project: parse the
  exported netlist, classify every net primary/secondary/bridging from component roles,
  exclude the known bridge components (transformer, bias modules, digital isolators),
  and require zero spanning violations — one shared switch-node net silently
  reintroduces an isolation break.
- Build the schematic-to-SPICE netlist programmatically from the exported KiCad
  netlist (a generic R/C/L pass from the net connections plus explicit multi-terminal
  mappings), and verify equivalence as 'every schematic net referenced, every component
  present, only documented mappings absent' (connectors, digital isolators, and
  supervisors map to testbench equivalents).
- Downstream SPICE failure signature to check first: two inline-constructed sources
  sharing one instance name produce 'device already exists, bail out' before any
  simulation — give every generated instance a unique refdes even when the schematic
  symbol is the same part.

## What NOT to do

- Do NOT declare the schematic frozen/valid merely because a regeneration pass
  succeeded — stale evidence proves nothing about a regenerated artifact.
- Do NOT carry stale dependent numbers (e.g. USB budget, thermal, discharge
  time) forward from before the correction. Re-sum every table that depends on
  a corrected value.
- Do NOT substitute a rule-of-thumb capacitor retention factor for the
  manufacturer's bias/temperature derating data. If the data is unavailable,
  report the item as Not-verified, not PASS.
- Do NOT extend the freeze to manufacturing or layout. The freeze gate is
  electrical verification only; layout decisions remain separate and must wait
  for explicit approval.

## Post-Freeze Pipeline

Only after the freeze passes:
- Schematic-to-SPICE equivalence verification (netlist cross-check).
- Single-device, half-bridge, full-bridge, resonant tank, complete converter
  simulation — in that order, each one feeding evidence into the next.
- PCB layout only after explicit layout request and functional/safety
  validation.
