# Cap worst-case CEFF calculation recipe

A ceramic capacitor value (e.g. 2.2 µF) in a BOM is nominal — not the capacitance
delivered at the operating bias. Worst-case retention must be ≥ the datasheet minimum
before a schematic is accepted.

## Recipe

1. Look up the datasheet's voltage-bias derating curve at the actual bias voltage
   (e.g. 8 V on a 2.2 µF X7R 0805: ~0.85 retains; 10 V: ~0.65; 4 V: ~0.95).
2. Apply tolerance (typically ±10 %): multiply nominal × 0.90.
3. Apply voltage-bias derating: multiply by bias curve retention (~0.85 for 8 V).
4. Multiply by temperature coefficient (some X7R datasheets add ±5 % extra at
   85 °C): multiply by ~0.95.
5. Sum retention factors: nominal × tol × bias × temp ≈ worst-case CEFF.

## Worked example (ADP7142)

- Datasheet minimum: 2.2 µF nominal, ESR < 0.3 ohm, worst-case retention ≥ 1.5 µF at 8 V bias
- 2.2 µF × 0.90 (tol) × 0.85 (bias at 8 V) = 1.68 µF — PASS
- 2.2 µF × 0.90 (tol) × 0.65 (bias at 10 V) = 1.29 µF — FAIL

## 0805 vs 0603

0805 has better worst-case CEFF retention than 0603 at the same nominal value
(roughly +0.10 bias factor for the same dielectric at the same bias). For a datasheet
minimum that is tight on a 0603, prefer 0805 — do NOT silently de-rate the datasheet
requirement to fit the footprint.

## Hard cap to avoid

Do NOT "fix" the schematic by shrinking the tolerance spec or removing the bias derating.
The correct action is footprint upgrade or nominal value increase — never relaxation of
the safety requirement. If the footprint is constrained, raise the nominal (e.g. 3.3 µF
0805 instead of 2.2 µF 0805) and document the new worst-case CEFF.
