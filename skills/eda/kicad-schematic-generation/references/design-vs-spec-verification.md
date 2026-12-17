# Design-vs-Spec Verification (PDF / design-doc sign-off)

Use when the user asks to verify a generated schematic against an external design
spec (PDF, design doc) — independently of ERC/netlist checks. This is a review
memo, not a re-run of the ERC loop.

## Procedure

1. Extract the spec text first (pcb_workflow venv pymupdf or the eda skill's
   extraction recipe — plugin Python ships neither fitz nor pypdf).
2. Write a versioned memo under review/design_review_verification_*.md with one
   row per spec claim (topology, component count, per-leg cap count, driver class,
   RC values, isolation components, headers, interlock). Status vocabulary:
   - `PASS` — backed by fresh evidence (ERC, exported netlist, isolation audit).
   - `PASS (est)` — design-stage estimate, not measured; say so explicitly.
   - `UNVERIFIED` / not run — no evidence; do not upgrade.
   - `OUT OF SCOPE` — excluded by user decision; say which part.
3. Every number cited in the memo comes from the spec verbatim or a re-derived
   calculation — never "close enough".
4. Genuinely open decisions (EN-interlock intent, header carry split, polarity
   of a supervisor output, FPGA-side carry) — pose them via clarify with
   choices BEFORE treating the design as accepted. Do NOT wire/adopt an unverified
   default silently. Record the user's explicit acceptance in the memo (quote,
   date). Acceptance of an open item means the design matches what the user said,
   NOT that the electrical behavior is datasheet-verified.
   Known spec deviations from the PDF that the user has explicitly accepted
   (e.g. an LM809-based EN interlock that supervises the 5 V aux rail instead of
   the six 8 V MGN rails the spec requires) must also appear as an explicit
   open item — flag the deviation, state what remains unverified, and record
   the acceptance date. Do NOT silently resolve or omit a deviation; the
   review must list every item that is accepted-as-drawn but not datasheet- or
   spec-verified.
5. **Check the PDF's explicit wiring description against the guide BEFORE
   simulation.** The PDF may wire a gate-drive RC network in a way that is
   physically inconsistent with the manufacturer's recommended topology (e.g. a
   clamped-gate RC network where the PDF wires CC in parallel with Rss instead
   of Ron in series with CC). Do NOT silently adopt the PDF's wiring as a
   "spec" — flag the conflict, present the two options (keep PDF wiring as
   defective, or adopt guide-topology and deviate from the spec), and pose it
   via clarify. Do NOT simulate the wrong topology and present the result as
   proof of the design's behavior.
6. Re-export the netlist fresh right before citing it — never cite a stale
   export; the generator silently drops nets even when JSON/ERC pass. For pin
   membership per barrier-relevant net, see references/isolation-barrier-netlist-audit.md.
7. Report: ERC status and counts, netlist connectivity (ref/pin membership of
   each barrier-relevant net), isolation audit result, the list of open items
   awaiting sign-off. Do NOT claim electrical verification (simulation, Coss,
   efficiency) without having run it.

## What NOT to do

- Do not call the design "verified" because the generator printed GENERATION OK or
  ERC is green — both can pass with a mis-wired net.
- Do not carry a prior verification memo forward after a regeneration — re-derive
  every number against the freshly exported netlist.
