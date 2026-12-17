---
name: kicad-schematic-generation
description: Generate and check editable KiCad schematics.
version: 0.1.0
author: boltzmann17, Agent EDA
license: MIT
platforms: [linux, macos, windows]
tags: [electronics, kicad, schematic]
metadata:
  agent-eda:
    tags: [electronics, schematic, kicad, circuit-synth]
    category: eda
    related_skills: [intent-understanding, block-expansion, circuit-simulation, model-acquisition, hardware-specialists]
---

## BoltzPCB workflow integration

For circuit-design deliverables, follow the auto-loaded `eda-design-workflow`
instruction. Use this BoltzPCB skill and its native tools for this task.
Record evidence and explicit user skips as unverified in project notes and the
final report. This tool can also run independently for its own task.

# KiCad Schematic Generation Skill

Use this workflow to generate a native KiCad project from an approved circuit
topology. It writes a `generate.py` script using `circuit-synth`: the script defines
connectivity, and circuit-synth places symbols and routes wires. Generation does not
correct design mistakes.

## When to Use

- The user asks in natural language to create, generate, or export an editable KiCad schematic (`.kicad_sch`) from a circuit, including a 555 timer circuit.
- For unqualified native KiCad schematic requests, this is the default workflow; use `schematic_gen` only when the user explicitly requests that skill.
- A KiCad schematic is the requested output and the selected source workflow is
  `circuit-synth`.
- Use `eda/tscircuit-design` instead when the user explicitly requests a tscircuit
  project or that workflow. Do not mix generators for one artifact.
- Use the Agent-EDA `kicad_generation` plugin to run Circuit Synth generation in its
  plugin-owned Python environment.
- For fully-wired schematics (drawn wires carry the connectivity, not net labels),
  pass `schematic_placement_config={"route_wires": True}` — this is the default
  style. Verified 2026-12-16 on KiCad-standard-library designs (sst_2 v4mhz and
  v5mhz converters): every net matched the canonical JSON by node set, TR1
  isolation intact, ERC 0, BOM match. Under `route_wires=True` net NAMES become
  KiCad auto-names (`Net-(X-PadN)`, hierarchy-prefixed) — verify connectivity by
  node-set matching, never by net name.
- The auto-router's escape rule (`orientation + 180`) is correct only for symbols
  following the KiCad-standard convention (file orientation points from the pin tip
  INTO the symbol body — Device:C pin 1: tip at top, orientation 270). Custom
  project-local libraries may store the INVERTED convention (orientation points
  OUTWARD; cllc_1kw_400v.kicad_sym T1: primary tips on the left with orientation
  180). Inverted pins escape into the symbol body and merge nets across it — on the
  CLLC board `route_wires=True` shorted T1 primary to secondary (SW_S2/T_SEC_A
  spanned both sides) while ERC stayed at 0 errors and the BOM stayed intact.
  Before wiring a custom library, check its convention (left-side pin tip:
  orientation 0 = KiCad-standard, 180 = inverted); fix the library to the standard
  convention, or fall back to `route_wires=False` for that design.
- `route_wires=False` selects the net-label fallback path (0 wires, every pin
  labeled with its intended net) — the safe mode for inverted-convention custom
  libraries. For a fully-wired schematic on an inverted library, prefer fixing the
  library convention; the project-local emitter in
  [wired-schematic-emission.md](references/wired-schematic-emission.md) is the
  last resort.

## Prerequisites

- Check the active Agent-EDA CLI before changing plugin settings: run
  `eda plugins show kicad_generation` and `eda tools --summary`. If the plugin is
  disabled, enable it with `eda plugins enable kicad_generation`; an “already
  enabled” response means continue without changing it. Confirm `kicad_generation`
  is enabled for CLI and registers `kicad_schematic_setup` and
  `kicad_schematic_generate` (use `eda plugins doctor kicad_generation` if the
  tools are missing). If the plugin was installed or enabled after this chat
  started, restart `eda` so the active session receives its tool definitions;
  `/reload-skills` reloads skills, not plugin tools. Run `kicad_schematic_setup`
  once on this checkout and require a successful result before generation. If
  setup or tool discovery fails, report the actual error and stop; do not
  substitute an SVG or other non-native output for the requested KiCad project.
- The plugin runs on the Agent-EDA host. Keep the project directory accessible to
  that host; a project that exists only on a remote terminal backend is not visible
  to the generation tool. Install KiCad separately so `kicad-cli` is available for
  verification.
- Use `read_file`, `search_files`, and `terminal` to inspect the project, installed
  tools, and their current CLI/API help. Use `write_file` or `patch` to edit the
  user's project.
- Start with approved topology, exact parts/packages, and datasheet-based pin
  mappings. Report outstanding simulation evidence separately.
- Treat a schematic as verified only after checking its native file, connectivity,
  rendering, and ERC. Report any missing evidence as unverified.
- Run generation with `kicad_schematic_generate`, which executes the project-local
  `generate.py` using the plugin's private Python environment. Use the Python path
  returned by `kicad_schematic_setup` for other Circuit Synth commands, such as the
  component resolver. KiCad CLI remains a separately installed host tool.
- Use `intent-understanding`, `block-expansion`, and relevant hardware/model skills
  for their respective design, pin, and model handoffs.

## How to Run

Inspect the project instructions, source, and libraries first. Check `kicad-cli` and
the Circuit Synth API before relying on version-specific behavior. The plugin keeps
Circuit Synth dependencies out of Agent-EDA's core environment. Use the resolver and
generator contract below.

## Quick Reference

| Stage | Input | Output / completion |
|---|---|---|
| Preflight | Approved topology and pin audit | Exact symbols, packages, footprints, libraries resolved |
| Generate | `generate.py` using `circuit-synth` | Hierarchical `.kicad_sch`, `.kicad_pro`, `.net`, source, libraries |
| Verify | Fresh generated project | ERC/render/netlist evidence; blockers reported |
| Handoff | Reviewed schematic and confirmed board constraints | PCB work only after explicit layout request |

### Inputs and status

- Confirmed topology, exact part numbers, packages, and datasheet-based pin mappings.
- **Validated** means approved topology, datasheet pin audit, applicable
  simulation evidence, and no ERC design errors. When reusing a model, match the
  manufacturer, exact MPN, dialect, pin order, hash, and source. **Preliminary** is
  allowed only when the user explicitly disables or authorizes skipping simulation.
- A preliminary schematic still requires clear reporting of unverified symbols,
  footprints, values, pin connectivity, ERC, and simulation.
- If topology, pin mapping, footprint, or symbol identity is unresolved, stop and
  report the blocker. Never hide uncertainty with an unrelated symbol or guessed
  connection.

## Market-component annotations for un-qualified parts (honest schematic markup)

When a part is NOT off-the-shelf at the design frequency (e.g. Gen-3 650 V GaN,
5 MHz NiZn ferrite, 5 MHz isolated gate driver), the .kicad_sch is still useful
as a simulation-only topology reference. Two rules make it honest:

1. Render VALUES in the .kicad_sch that carry the gap: e.g. `SiC900V_50mOhm_est`
   (not the Gen-3 650 V GaN the spec card assumes), `5MHz_est` for gate pulses (no
   IC at 5 MHz), `10u_est` for provisional caps, `SiC1200V_est` for diodes. The
   description text reaches the canonical `exp<N>.json` but is NOT visible in the
   rendered .kicad_sch — only the values are. Do not expect the .kicad_sch to
   carry the full gap list; it cannot.
2. Add a `SCHEMATIC_NOTE.md` FIRST in the schematic folder that explicitly lists:
   (a) what is off-the-shelf today (SiC 900 V MOSFET class, SiC Schottky, C0G
   ceramics, provisional caps), (b) what is NOT (Gen-3 GaN, 5 MHz ferrite, 5 MHz
   driver, 5 MHz isolated gate IC), (c) what is verified (ERC, topology) vs
   unverified (Vout, ripple, efficiency, full-converter). Set the root schematic
   title_block title to the project + "Simulation Only" so the sheet is honest
   on the face. Never rely on the .kicad_sch to carry the disclaimer — KiCad
   has no "NOT off-the-shelf" symbol style.

Failure mode this catches: a schematic generated with all-`ideal_sw` /
`ideal_d` values looks complete and lets the user claim it is a hardware-ready
design. It is not. The honest artifact carries real-part values and a
sidecar disclaimer.

## Procedure

1. **Inspect the project.** Read its instructions and existing source. Keep all files
   and conventions intact. Check the installed KiCad CLI and bundled Circuit Synth
   API when version-specific behavior matters. If the plugin environment is absent,
   run `kicad_schematic_setup` before proceeding.
2. **Reuse libraries.** Reuse restored/generated symbols and footprints when
   available. Restore files with a recorded `local_path` in place; copy flat restored
   files into the current circuit's `kicad_libraries/` while preserving `.kicad_sym`
   names and `<Lib>.pretty/` structure. Register one symbol-table row per symbol
   library and one footprint-table row per footprint library, idempotently. Before
   importing circuit-synth, set `KICAD_SYMBOL_DIR` to include stock KiCad symbols and
   the current circuit's generated libraries.
3. **Resolve every part — and build the availability matrix first.** Run the resolver with the Python path returned by
   `kicad_schematic_setup` as
   `<PLUGIN_PYTHON> -m circuit_synth.kicad.resolve_components <Part1> <Part2> ...`
   to find exact KiCad symbols. Match any alternate symbol to authoritative package
   and pin evidence. Audit the resolver's physical pin numbers against both the
   datasheet pinout and footprint pad numbers; do not infer correspondence from
   symbol pin order or the pin's KiCad electrical-type label alone.
   Resolve symbol IDs and footprint IDs independently; a symbol resolver's default
   footprint is only a candidate. If an exact purchasing MPN is not found, inspect
   installed family symbols for package-level names that omit ordering suffixes
   (for example, `ATmega328P-A` versus purchasing MPN `ATmega328P-AU`). Verify the
   package and complete pin map before using that symbol, and retain the exact MPN
   in the value/BOM. Copy footprint identifiers from actual lookup results rather
   than constructing punctuation or package names from memory. Verify each
   footprint exists before generation.
   Before writing `generate.py`, run the resolver for EVERY BOM part and tabulate the
   result: ref → resolved symbol → package → pin count → status (resolved / family
   candidate / genuinely missing). A genuinely missing part — no stock symbol and
   no family equivalent to substitute — is a decision, not a build-time choice:
   present it to the user with explicit options BEFORE generating (author
   project-local preliminary symbols from the reviewed datasheet — user-authorized
   only; build with the part marked NOT-BUILT; or stop). Never silently author a
   missing symbol, never substitute a wrong-pinout family symbol (e.g. a 24-pin
   full-featured USB-C receptacle for a 16-pin USB 2.0 receptacle), and never
   present an incomplete schematic as complete. If the decision window times out
   or returns unanswered, present the status AS-IS with the open decision
   explicitly listed and stop — do not adopt your own choice as the user's answer.
   If a symbol is genuinely missing and the user has not authorized a project-local
   preliminary symbol, stop and report the blocker.
4. **Write and run the generator.** Save `generate.py` and all outputs together in
   `generated/<circuit>/schematic/`. Derive output paths from `__file__`, not the
   process working directory. Reuse project libraries and bundle every non-stock
   symbol and footprint library into the project. Run the script with
   `kicad_schematic_generate`, passing its path; that tool launches it with the
   plugin's private Python and uses the script's directory as its working directory.
5. **Generate hierarchically.** Use a root `@circuit` and one child `@circuit` for
   each functional block. Use globally unique reference designators. Pass signal nets
   between blocks intentionally; use global power symbols for global rails rather than
   ordinary child signal ports.
6. **Verify the output.** Check generation status, project files, hierarchy,
   symbol/footprint resolution, netlist, schematic render, and fresh ERC. Compare the
   exported netlist against the approved pin-to-net connectivity AND against the approved
   design's component/topology manifest (driver class, per-leg cap count, divider values,
   bulk-cap/aux-rail set, every reviewed-design component present with its reviewed value —
   an ERC pass cannot detect a generator that silently drops a reviewed-design element).
   Then visually inspect
   the rendered sheet for legible labels, recognizable symbols, and missing or
   unintended connections. For schematics with an isolation barrier (transformer,
   gate-bias modules, digital isolators), additionally classify every net as primary,
   secondary, or bridging using the procedure in
   `eda-design-workflow/references/primary-secondary-isolation-audit.md` — flag any
    net that connects a primary-side-only component to a secondary-side-only component
    (other than the known bridging components). Treat ERC `multiple_net_names` as a
    net-correctness red flag, not a cosmetic warning: the sheet generator can emit
    duplicate `hierarchical_label` blocks in child sheets that merge two logical nets
    into one exported net — e.g. a primary switch-node net carrying the secondary
    bridge's MOSFETs. Before handoff, list the (ref, pin) membership of each
    barrier-relevant net in the exported kicadsexpr netlist (split on
    `(net\n\s*\(code`, regex name/ref/pin) and confirm each net carries only its
    intended side (references/isolation-barrier-netlist-audit.md). Fix source or library issues,
   regenerate, and rerun affected checks. Continue this repair loop before handing off
   whenever the finding is resolvable; a successful generator run is not completion
   while ERC design errors remain. If a blocker cannot be resolved, label the artifact
   unverified and state the remaining findings rather than presenting it as done. Never
   hand-edit generated `.kicad_sch` files to hide a source error. Do not alter circuit
   connectivity solely to silence ERC; for an unused pin or a stock-symbol
   electrical-type mismatch, use a datasheet-correct symbol and explicit no-connect
   representation, or report the generator limitation and keep the schematic stage
   unverified until resolved.
7. **Report and stop at the schematic checkpoint.** Give artifact paths,
   validated/preliminary status, component and net summary, pin and footprint
   coverage, and a user-readable ERC result. If layout is requested later, assess the
   application constraints, state facts/derived values/assumptions, propose board
   parameters, and wait for confirmation plus an explicit layout request before
   placement or routing.

### Generator contract

Use the installed public API; confirm version-specific signatures rather than
inventing them.

```python
from pathlib import Path
from circuit_synth import Component, Net, circuit
from circuit_synth.kicad.sch_gen.main_generator import SchematicGenerator

@circuit(name="input_block")
def input_block(vin, gnd, signal):
    source = Component(symbol="Device:...", ref="J1", value="INPUT",
                       footprint="Connector:...")
    source["1"] += vin
    source["2"] += gnd
    source["3"] += signal

@circuit(name="example")
def build():
    vin, gnd, signal = Net("+5V"), Net("GND"), Net("SIGNAL")
    input_block(vin, gnd, signal)

def main():
    out = Path(__file__).resolve().parent
    design = build()
    json_path = out / "example.json"
    design.generate_json_netlist(str(json_path))
    result = SchematicGenerator(str(out.parent), out.name).generate_project(
        json_file=str(json_path), force_regenerate=True, generate_pcb=False,
        placement_algorithm="hierarchical",
        schematic_placement_config={"route_wires": True},
    )
    if not result.get("success", True):
        raise RuntimeError(result.get("error", "KiCad generation failed"))

if __name__ == "__main__":
    main()
```

The example is a shape, not a design: replace symbols, pins, nets, values, and
footprints with verified project data. The public `Component.set_placement(...)`
method may provide group, order, preferred-position, or fixed-position hints; inspect
the rendered result because hints do not prove legal placement.

The plugin bundles a snapshot of the modified Circuit Synth source present when the
plugin was prepared. Updating the sibling Circuit Synth checkout does not update this
copy; sync and review the vendored source before releasing those later changes.

## Pitfalls

### Electrical and library rules

- Use the exact KiCad `Library:Symbol` ID returned by the resolver. Keep the
  purchasing MPN in the IC value; use electrical values for passives and short labels
  for connectors. Put rationale in descriptions/comments, never values such as `TBD`,
  `REVIEW`, or full sentences.
- Every BOM component needs a real, existing footprint. Schematic-only ERC markers
  such as `PWR_FLAG` are the exception; keep them out of the BOM. Connect every
  physical IC pin per its datasheet or mark an explicitly permitted no-connect.
  Connect all power pins. Do not guess by symbol pin order or by an unrelated family
  member.
- Never equate a successful export with a correct schematic: parsers may flatten
  subcircuits, map functional pin order incorrectly, or route unrelated nets together.
  Verify each IC's physical pin-to-net mapping in the exported netlist and rendered
  sheet before sharing the artifact.
- For op-amp/macromodel parts, audit the SPICE subcircuit order and package pin
  numbers separately. For example, an LM741 model's functional order is non-inverting,
  inverting, positive supply, negative supply, output; this is not the package pin
  numbering. Handle offset-null and NC pins explicitly. See the
  [LM741 example](references/lm741-example.md).
- Use `component[pin] += net` with a `Net` or `Pin`; never wire by bare string or
  integer. Use pin names where reliable, otherwise verified physical pin numbers.
  `PinGroup` connects every physical pin sharing that name.
- Give each net one definition and each reference designator a unique project-wide
  identity. Keep functional block net names distinct unless intentionally shared.
- For global rails such as `GND` and `+5V`, prefer global power symbols inside child
  sheets over passing them as ordinary child ports; this avoids unmatched hierarchical
  - A connector alone does not satisfy KiCad's power-source ERC rule: use a real
    power-output source or a correctly connected `PWR_FLAG` on an externally supplied
    rail. `PWR_FLAG` marks an ERC source; it is not a physical supply.
  - Do not ground, pull up, or otherwise repurpose an unused IC pin just to clear an
    ERC finding. Resolve the pin's datasheet function and symbol electrical type first;
    an electrical-type mismatch in a stock symbol is a library issue, not permission to
    change the circuit.
- Keep all generated files co-located with `generate.py`, including root/child
  `.kicad_sch`, `.kicad_pro`, `.net`, JSON, and verification evidence. The native
  schematic suffix is `.kicad_sch`.
- Pass Net instances through helper functions unchanged (never reconstruct a net from a
  name inside a helper). A helper that mints a fresh net from a name splits hierarchical
  net identity: the sheet-root net and every other consumer keep different identities and
  the child sheet quietly loses connectivity — ERC may still pass.
- In a child `@circuit` sheet, wire connector/IC pins to the net by literal net name
  (e.g. `j["Pin_1"] += net("PWM_A")`), not by re-wrapping the sheet parameter object
  passed in the signature (`net(pwm_a)`). The JSON netlist records the correct
  pin-to-net mapping either way, but the generated `.kicad_sch` silently drops the
  wires/hierarchical ports for the parameter-object-wired pins — they land on wrong or
  unexposed flat nets (e.g. J11 pins resolving to the neighboring FE_HO/12V_AUX nets)
  while ERC stays green. Verify the exported netlist pin-to-net mapping
  (`kicad-cli sch export netlist --format kicadsexpr`) against the intended connectivity
  after every regeneration; do not trust JSON or ERC alone.
- Board-facing connectors (FPGA-CTRL headers, bench adapters) must be exposed at the
  root sheet — boundary pins plus matching root labels — so their pins appear as root
  nets in the exported netlist. A connector whose pins wire to local-sheet-only nets
  looks wired in the JSON subcircuit but is wired to nothing at board level; connector
  pins then resolve to `Net-(<REF>-Pin_<n>)` flat names or silently merge into a
  neighboring net, and ERC stays green. Pass those nets explicitly from root `build()`
  as child-sheet parameters AND expose them at root; verify the header pins appear under
  root-level net names in the netlist after regeneration.
- Auto-incrementing reference counters must not collide with explicitly-named components.
  A helper that auto-increments refs (e.g. a `_dcap` counter yielding C163) silently
  overwrites a same-numbered explicit cap. Keep explicit refs out of the counter's range,
  or verify post-generation that every intended reference appears exactly once in the netlist.
- When a transformer-primary node carries a separate shunt element (e.g. a Lm/magnetising-current shunt in parallel with the ideal primary), the shunt reference must not collide with the transformer's own node/pin naming in the schematic generator. The verified fix is to use a distinct reference designator for the shunt (e.g. `LM1` rather than `LM` when the transformer is `TR1` and the net/pin naming may auto-extract `LM` from the transformer value string) and to add the shunt as its own `Component` instance rather than duplicating the value into the transformer's symbol field. Apply the same rule when changing a value inside the transformer's `value=` field — a shunt value embedded in the transformer string collides with the transformer's net-resolution logic. Renaming the shunt and keeping it as a separate sym resolves the collision in the generated `.kicad_sch`; verify the shunt reference appears in the exported netlist after regeneration.
- In KiCad 10, `lib_symbol_issues` / `footprint_link_issues` (project-local symbol/footprint
  table mismatch) are environmental — KiCad 10 keeps the library tables in user config, not
  in the project, so the standard `.kicad_pro` pinned_symbol_libs declaration often does not
  silence them. Classify these as accepted-cosmetic and document; do not chase them or
  remove the project-local declaration just to reduce the count.
- Bundle every referenced non-stock `.kicad_sym` and `.pretty` library under
  `schematic/libraries/`. Point project-local `sym-lib-table` and `fp-lib-table`
  entries to `${KIPRJMOD}/libraries/...`; preserve stock library entries. Recheck
  these tables after every regeneration and verify the project works without relying
  on an upstream custom library directory. If the generator rewrites custom symbol
  entries to a stock-library path, restore the project-local paths before ERC.
- The built-in circuit-synth generator silently drops the standard `datasheet=`
  constructor argument — `_extra_fields` (MPN, Manufacturer, custom keys) reach
  the schematic instance, the standard kwarg does not. Pass the datasheet URL as a
  custom `"Datasheet"` field in the kwargs instead; the component's public
  `Component(datasheet=...)` is a no-op in the generated instance.
- Verification artifacts go stale on every regeneration. Re-export the netlist with
  `kicad-cli sch export netlist --format kicadsexpr` (--format json is unsupported and exits 2),
  re-run ERC, and re-run any connectivity/geometry
  audit before citing them — a passing audit of a stale exported netlist proves
  nothing about the regenerated schematic. A BOM/assignment change requires one
  regeneration pass: the .kicad_sch and the BOM must both come from the same pass.
  For a CONTROLLED REVISION of an already-generated schematic (defect-origin
  cross-check across frozen deliverables vs live generator, value-revert detection,
  per-revision isolation audit, SPICE-mapping equivalence), follow the 'Controlled
  revision' section of references/targeted-verification-pass.md.
- Supervisor output semantics (LM809, LM810, MAX809, etc.): check the datasheet exhaustively, not the family-level claim. Verify the output stage — e.g. TI LM809 is an active-low supervisor whose RESET pin stops sinking below ~1 V VCC, and the datasheet (Figure 7) explicitly recommends a 100 kΩ resistor from RESET to GND when the downstream input is a high-impedance CMOS device (e.g. Si8271 EN, ISO6440 EN2). Do NOT add an external pull-up to an active-low supervisor output — that adds contention on an actively-driven line; the datasheet's own recommendation is a pull-DOWN, not a pull-up. Wire the active-low RESET directly to the downstream active-high EN input: good rail → RESET HIGH → EN HIGH → driver enabled; bad rail → RESET LOW → EN LOW → driver disabled. Validate netlist membership: `/<NET>` lists the supervisor pin, every EN input, and the pull-down (if any) — confirm no unintended extra components.
- **Raw silicon die vs module:** a KiCad `MCU_Espressif:ESP32-S3` symbol is the QFN-56 7×7 mm die. The designed part (ESP32-S3-WROOM-1) is an 18.5×25.5 mm RF module with an antenna keep-out and a different pinout. Do not wire the module design as if the chip were the module; if the module symbol is genuinely missing from the library, present it as an open decision rather than silently substituting the chip symbol. Same for different-pinout connector variants (e.g. a 24-pin full-featured USB-C receptacle vs a 16-pin USB 2.0 receptacle — the Hroparts TYPE-C-31-M-12 is 16-pin with duplicated D+/D− contacts at A6/B6 and A7/B7; do NOT substitute the stock 24-pin symbol) — the pinout does not match, so the stock symbol is not a family equivalent.
- ESP32-S3-WROOM-1 module pinout: the module datasheet (not the raw chip datasheet) defines the 1-41 module pin numbering; USB D+/D− are pins 14/13 (IO20/IO19), EN is pin 3, 3V3 is pin 2, strapping pins IO45/IO46 (pins 25/26) and IO0 (pin 27) must NEVER be pulled up or driven HIGH at reset (do not connect), and the antenna is on the module (do not wire a separate antenna connector). Verify the module pinout from the official Espressif datasheet (documentation.espressif.com; mouser.com returns exit 92 with TLS block) before generating. Use the pcb_workflow venv (`/home/boltzmann17/Pcb_eda/tools/tool_environments/pcb_workflow/.venv/bin/python`, pymupdf 1.28.2) to extract PDF text — the verified path for datasheet/design-PDF text. The plugin Python itself ships neither fitz/pymupdf nor pypdf. Do not guess the module pinout from the chip datasheet.
- Wire escapes are convention-sensitive, not net-count-sensitive: the router
  escapes at `orientation + 180`, which is correct for KiCad-standard symbols and
  INVERTED for custom symbol libraries that store orientation pointing outward
  (see When-to-use). On the CLLC board `route_wires=True` shorted T1 primary to
  secondary with ERC 0 errors and an intact BOM; on the sst_2 converters the same
  code produced exact connectivity. ERC and the layout score/legal report catch
  NEITHER failure — the exported netlist is the only signal. After every
  generation, export the netlist (`kicad-cli sch export netlist --format
  kicadsexpr`) and confirm each net's (ref, pin) membership against the canonical
  JSON by NODE-SET matching (net names are auto-generated under wires). Also
  compare component ref sets: a missing symbol library drops components from the
  sheet with only an ERROR log line while generation still reports success (CLLC:
  25 of 123 components silently dropped). Do not hand-edit the `.kicad_sch` to
  hide a mismatch — fix the source and regenerate.

## References

Read only the reference matching the issue:

- Custom preliminary symbol or stale local symbol copy:
  [preliminary-symbol-erc.md](references/preliminary-symbol-erc.md).
- Hierarchical ERC attribution, power rails, or library-table failures:
  [hierarchical-erc-debug.md](references/hierarchical-erc-debug.md).
- Exact symbol/footprint and verification gate for small regulators:
  [exact-part-symbol-and-verification-gate.md](references/exact-part-symbol-and-verification-gate.md).
- Cap worst-case CEFF calculation:
  [cap-eff-c-bias-derating.md](references/cap-eff-c-bias-derating.md).
- Isolated current/temperature sensor circuits:
  [isolated-sensor-generation-pitfalls.md](references/isolated-sensor-generation-pitfalls.md).
- Focused verification when the project suite does not cover the changed artifact:
  [ad-hoc-sidecar-verification.md](references/ad-hoc-sidecar-verification.md).
- Post-generation targeted verification before freeze (LM809 semantics, NTC part number, bleeder derating, ADP7142 CEFF with manufacturer data, insulation working-voltage ratings, full regeneration + connectivity equivalence):
  [targeted-verification-pass.md](references/targeted-verification-pass.md).
- For uncertain circuit-synth API signatures, consult the installed package's
  canonical API reference (`llm.txt` and `GENERATE_PY_REFERENCE.md`) when present.
- Project-local preliminary symbol format fixes, datasheet extraction recipe,
  and verified pinouts (TPS63021DSJR, BH1750FVI-TR, INMP441, ESP32-S3-WROOM-1,
  Hroparts TYPE-C-31-M-12, JST PHR-3):
  [project-local-symbol-formats.md](references/project-local-symbol-formats.md).
- Design-vs-spec verification (PDF sign-off memo, open-item sign-off, fresh
  netlist cited): [design-vs-spec-verification.md](references/design-vs-spec-verification.md).

## Verification

Generation success or file existence alone is not verification. Keep fresh evidence
under `generated/<circuit>/verification/` (or the project's established verification
directory); never overwrite the only source of verification evidence with an
unrecorded temporary check.

1. Confirm the generator exited successfully and its result reports success. Confirm
   the root and child schematics, project, netlist, generator, and required libraries
   exist and are non-empty.
2. Confirm the hierarchy matches the functional blocks and the generation used
   `placement_algorithm="hierarchical"` plus
   `schematic_placement_config={"route_wires": True}` (wired default), or
   `{"route_wires": False}` only for designs whose custom symbol library stores the
   inverted orientation convention. Do not accept a 0-ERC report as proof of
   connectivity — export the netlist and confirm each net's (ref, pin) membership
   against the canonical JSON by node-set matching, and confirm no component ref
   is missing from the netlist.
3. Run machine-readable ERC on the root schematic, for example `kicad-cli sch erc
   --format json -o <verification>/erc.json <root>.kicad_sch`. Classify every finding
   as a design error, permitted datasheet no-connect, or environment/library note. Fix
   design errors and actionable library issues in the source, regenerate, then rerun
   checks. Do not export or hand off a schematic with unresolved design errors. Limit
   the repair loop to three iterations; save each report and count change, then report
   remaining violations verbatim as blockers. Inspect `ignored_checks` and any
   exclusions in the report alongside violation counts; state which checks were
   disabled by defaults versus project-specific settings, because zero reported
   violations does not establish that every available rule ran.
   (Hard false-green: an empty netlist/BOM export with "0 violations" means the custom symbols were rejected by the parser — fix types/pin numbers, never report a pass. See references/preliminary-symbol-erc.md)
4. Render the current schematic with `kicad-cli sch export svg` or PDF and inspect it.
   Confirm the netlist has expected references and nets, every component has a valid
   footprint, and every physical IC pin is connected or explicitly NC. Verify bundled
   symbols/footprints resolve with KiCad CLI exports where applicable.
5. Run the project's canonical circuit verification suite when available, both
   targeted to this circuit and in its default mode. A skipped/missing target is not a
   pass; report unrelated full-suite failures separately. If no canonical suite
   exists, run focused checks and retain their commands and results in the circuit's
   verification directory. Never label focused checks as a canonical suite pass.
6. After any source, library, or schematic-support edit, repeat affected checks;
   previous evidence is stale. Simulation success does not clear ERC, and ERC success
   does not establish electrical safety, manufacturing readiness, or behavior beyond
   the simulated model.

In the response, include an `ERC report` with status, error and warning counts, and
each remaining finding's severity, rule, message, sheet, and reference/pin when
available. If none remain, state `No ERC violations.` Report validated versus
preliminary status, exact artifact paths, symbol/pin/footprint coverage, blockers,
commands actually run, and unsupported checks.
