# Project-local preliminary symbol formats

Use this when a user authorizes creating project-local PRELIMINARY KiCad symbols for parts with no stock symbol (e.g. missing TPS63021, BH1750, INMP441, ESP32-S3 module, Hroparts USB-C, JST PHR-3). The format fixes below are what make the library load under `kicad-cli` — without them, generation fails silently with empty netlists.

## .kicad_sym format that loads

- Header: `(version 20251024)` / `(generator "kicad_symbol_editor")` / `(generator_version "10.0")`. No custom headers, no `(uuid "...")` header line — a stray uuid header causes "Unable to load library" (exit 2).
- No spaces in any value (symbol names, values, refs). Use `JST_PHR-3` (hyphen, no spaces) — spaces in values fail to load.
- Electrical type: use `power_in`/`power_out`/`input`/`output`/`bidirectional`/`passive`. Bare `power` is REJECTED by the parser — ERC returns 0 violations with an empty netlist (false green).
- Effects blocks: use structured form `(effects (font (size 1.27 1.27)) (justify ...))`, not the collapsed `(effects (font (size 1.27 1.27)))` shorthand.
- Test the library immediately with `kicad-cli sym export svg -o <dir> <library>` from the library directory (exit 0 = loads). `kicad-cli footprint export svg <pretty_dir>` for footprints.

## Datasheet extraction recipe (this environment)

- The plugin Python (circuit_synth) has NO fitz/pymupdf. The miniconda3 python (`/home/boltzmann17/miniconda3/bin/python3.13`) HAS pypdf 5.9.0. Use it to extract datasheet PDF text.
- Mouser.com datasheet URLs fail (exit 92 / TLS block). documentation.espressif.com works. TI/Rohm/TDK datasheets may work via web_search snippets (official manufacturer text, no login) — preferred over a failed PDF download.
- ESP32-S3-WROOM-1 & WROOM-1U datasheet: https://documentation.espressif.com/esp32-s3_wroom-1_wroom-1u_datasheet_en.pdf (53 pages, ~1.28MB; pypdf extraction returns clean text; Table 3-1 Pin Definitions on pages 11-12).

## Critical component pinouts (verified)

### TPS63021DSJR (TI, 14-pin VSON-14 + EP)
- Pin 1 VINA (control stage supply), 2 GND, 3 FB (tie to VOUT on fixed-output TPS63021), 4-5 VOUT, 6-7 L2 (inductor), 8-9 L1 (inductor), 10-11 VIN (power stage supply), 12 EN (high = on, must not be left open), 13 PS/SYNC (1 = fixed freq 2.4MHz, 0 = power-save; must not be left open — tie to 3V3 for fixed frequency), 14 PG (open-drain power-good), EP = PGND.
- The inductor connects BETWEEN L1 and L2 switch nodes, NOT to VIN or VOUT. L1 (pins 8-9) and L2 (pins 6-7) are the two switch sides of the single shared inductor.
- Fixed-output TPS63021: FB (pin 3) MUST be tied to VOUT.
- VSON-14 package: 3.0 x 3.3mm nominal, 1.1mm thickness.

### BH1750FVI-TR (Rohm, 6-pin WSON)
- Pin 1 VCC, 2 ADDR (low → I2C address 0x23, high → 0x5C), 3 GND, 4 SDA, 5 DVI, 6 SCL.
- Pin 5 (DVI) is the SDA/SCL reference voltage. It is NOT an output; it is the I2C logic reference. For normal operation (1.7-3.6V) tie DVI to VCC (3V3). Do NOT tie DVI to GND — that is a reset/power-down state, not normal operation.
- ADDR pin is a 3-state buffer; tie low (to GND) for address 0x23.

### INMP441 (InvenSense/TDK, 9-pin LGA_CAV)
- Pin 1 SCK (input), 2 SD (output, tristate; 100kΩ pulldown recommended per datasheet), 3 WS (input), 4 L/R (input; low = left channel, high = right channel), 5 GND, 6 GND, 7 VDD (1.8-3.3V; decouple to pin 6 with 0.1µF), 8 CHIPEN (high = enabled, low = power-down), 9 GND.
- Package: 9-Terminal LGA_CAV, 4.72 x 3.76 x 1.00mm, bottom-port.

### ESP32-S3-WROOM-1 (Espressif, 41-pin module)
- Module pin numbering (1-41) is NOT the raw ESP32-S3 QFN-56 chip pin numbering (1-56). Use the module datasheet, NOT the chip datasheet, for the module symbol.
- Verified pin assignments (per Espressif datasheet Table 3-1): 1 GND, 2 3V3, 3 EN, 13 IO19 (USB_D-), 14 IO20 (USB_D+), 23 IO21 (I2C SDA), 31 IO38 (I2C SCL), 32 IO39 (I2S BCLK), 33 IO40 (I2S WS), 34 IO41 (I2S DOUT), 35 IO42 (status LED), 36 RXD0 (GPIO44, UART RX), 37 TXD0 (GPIO43, UART TX), 38 IO2 (TIA ADC, ADC1_CH1), 39 IO1 (battery ADC, ADC1_CH0), 40 GND, 41 EPAD (GND).
- Strapping pins IO45/IO46 (pins 25/26) and IO0 (pin 27) must NEVER be pulled up or driven HIGH at reset. Do not connect them.
- Antenna is on the module (internal), not a pin — do not wire an antenna connector.
- Keep ESP32 at ADC1 only (IO1/IO2 on ADC1); GPIO45/46 eliminated.

### Hroparts TYPE-C-31-M-12 (Hroparts, 16-pin USB 2.0 right-angle)
- NOT the 24-pin USB-C. The 16-contact variant is USB 2.0 only.
- A1/B12/A12/B1 = GND; A4/B9/A9/B4 = VBUS; A5 = CC1; B5 = CC2; A6/B6 = D+; A7/B7 = D−; A8 = SBU1; B8 = SBU2 (SBU pins are NC).
- Always verify the manufacturer drawing for the specific connector variant — do NOT substitute the stock 24-pin USB-C symbol (different pinout, different data-line topology).

### JST PHR-3 (JST, 3-pin PH series surface-mount)
- Generic PH family gives only mechanical spec (2.0mm pitch). The actual battery pack (e.g. LPHD8530048) defines pinout per pack.
- Per YDL Battery default convention and battery pack datasheets: 1 BAT+, 2 NTC, 3 BAT−. The NTC is a 10kΩ thermistor wired between the NTC lead and BAT−.
- Do NOT infer pin order from the generic JST PH family alone — verify per battery pack before fabrication.

## Standards applied to project-local symbols

All symbols carry: manufacturer MPN, manufacturer, datasheet URL, description marked PRELIMINARY, package name. Symbols are project-local (libraries/MIGRASENSE_PRELIMINARY.kicad_sym) and NEVER overwrite stock libraries.
