<p align="center">
  <img src="assets/agent-eda-wordmark.png" alt="Agent-EDA" width="100%">
</p>

# Agent-EDA

An electronics design agent by **BoltzPCB**.

Agent-EDA provides an interactive `eda` CLI and dashboard for circuit design,
component research, KiCad library generation, schematic capture, simulation,
firmware handoff, and PCB layout.

[Installation](#installation) · [First steps](#first-steps) · [Commands](#commands) · [Updates](#updates) · [Troubleshooting](#troubleshooting)


## Installation

### Linux, macOS, and WSL2

Prerequisites are **Git** and **Python 3.12 or newer**. **KiCad version 10**

```bash
git clone https://github.com/boltzeda/agent_eda.git
cd agent_eda
bash ./setup-hermes.sh
source ~/.bashrc   # or: source ~/.zshrc
eda model
eda
```

Setup creates the runtime and all twelve isolated EDA tool environments,
registers the Agent-EDA tool plugins and the BoltzPCB persona into the
profile, syncs the bundled skills, and records `main` as the update channel
so `eda update` follows the latest commits.
Open a new terminal after setup to use `eda` from any directory.
To select this checkout explicitly in an existing shell, use:

```bash
source ./activate
```

### Windows PowerShell

```powershell
git clone https://github.com/boltzeda/agent_eda.git
Set-Location agent_eda
powershell -NoProfile -ExecutionPolicy Bypass -File .\setup-hermes.ps1
```
 Open a new PowerShell terminal, then run:

```powershell
eda model
eda
```

To select this checkout explicitly in the current PowerShell session, use:

```powershell
. .\activate.ps1
```

The same setup works from Command Prompt:

```bat
powershell -NoProfile -ExecutionPolicy Bypass -File .\setup-hermes.ps1
```

Close and reopen Command Prompt after setup so it receives the updated User PATH.


### Independent EDA tool environments

The bundled EDA guidance is in `skills/eda/`: `intent-understanding`,
`block-expansion`, `hardware-specialists`, `component-validation`,
`datasheet-to-component`, `kicad-library-finder`, `kicad-library-generator`,
`kicad-schematic-generation`, `circuit-simulation`, `model-acquisition`, and
`pcb-workflow`, `firmware-emulator-workflow`. The overall design guidance is in `skills/eda-design-workflow/`.
Skill instructions are distinct from the registered tools and their environments.
Skills are synchronized to the active profile; existing user-customized skills
and profiles that opted out of bundled skills are not automatically replaced.

KiCad, datasheet, model-acquisition, and PCB tools are independent. Their
requirements are tracked in `tools/*/requirements.txt` and their generated
environments live in `tools/tool_environments/` (machine-local and untracked).
The first `source ./activate` (PowerShell: `. .\activate.ps1`) provisions all
twelve environments automatically. A requirements-hash stamp makes later
activations reuse unchanged environments; changed requirements are installed
automatically.

To prepare or repair tools manually, use:

```bash
python3 tools/setup_tool_environments.py
python3 tools/setup_tool_environments.py --tool pcb_workflow
```

The setup script uses Python 3.12 by default because the schematic generator
depends on `circuit-synth`.

## First steps

1. Run `eda model` and choose a provider and model. Agent-EDA does not require
   external portal login.
2. Start the CLI with `eda`; use `/help`, `/model`, and `/skills` inside it.
3. Describe the circuit and its constraints. Agent-EDA will clarify
   requirements, pins, interfaces, and package variants before generation.
4. For a complete design, the preferred sequence is: requirements and pin
   review → symbol/footprint verification → schematic → ERC and circuit
   simulation → placement and layout → routing and final checks. Placement is
   reviewed before routing; any skipped stage is reported as unverified.
5. Keep the KiCad project, generated libraries, simulation results, and design
   records together in the project directory.

Example request:

```text
Design a 12 V to 5 V LM2596 buck converter. Verify the package, symbols,
footprints, feedback network, simulation assumptions, and PCB constraints before
generating the KiCad schematic and two-layer board.
```

## Commands

| Command | Purpose |
|---|---|
| `eda` | Start the interactive Agent-EDA CLI |
| `eda model` | Select or authenticate a provider and model |
| `eda status` | Show runtime, provider, profile, and tool status |
| `eda --status` | Compatibility alias for `eda status` |
| `eda dashboard` | Build/serve the web dashboard |
| `eda doctor` | Diagnose installation and environment problems |
| `eda update` | Update the checkout from Agent-EDA `origin` |
| `eda setup` | Run setup and dependency checks |
| `/help` | Show in-session commands |
| `/model` | Change provider/model during a session |
| `/skills` | Browse available skills |
| `/update` | Update from inside an active CLI session |

`/update` is an in-session command. In a normal terminal use `eda update`; do
not type `eda /update`.

## Updates

Agent-EDA is updated from its GitHub repository:

```bash
git status
eda update
```

Setup records this install's update channel as **main**, so `eda update`
fetches and applies the latest commit on `main` — no release wait, no manual
`git pull`. To follow published releases instead, switch channels with
`eda update --set-channel stable` (and back with `--set-channel main`); the
choice is stored per install in the profile's `config.yaml` and setup never
overrides it.

The updater preserves `.agent_eda` profile data and rebuilds generated assets
when the checkout changes. If the checkout came from an older pinned-release
layout and cannot fast-forward to the current Agent-EDA history, make a fresh clone
instead of merging unrelated histories.

Hermes remains a reviewed upstream source. A Hermes update is not installed
automatically: fetch it, inspect the diff, reconcile Agent-EDA patches, run the
qualification checks, and then publish a tested Agent-EDA commit.

## Troubleshooting

**`eda` is not found.** Activate the checkout in the current terminal with
`source ./activate` (PowerShell: `. .\activate.ps1`), or add the installer's
bin directory to PATH and open a new terminal.

If Windows setup succeeded but `eda` is still not found in PowerShell, run
`$env:Path += ";$env:LOCALAPPDATA\agent-eda\bin"` to update the current session's PATH.

**Setup appears stuck.** The first setup provisions Python, Node, pnpm, and
tool environments. Allow several minutes and rerun the setup command if it was
interrupted.

**A provider does not respond.** Run `eda model`, select a configured provider,
and check `eda status`. Agent-EDA does not require external portal authentication.

**The dashboard port is busy.** Start it on another port, for example
`eda dashboard --port 9120`, or stop the process currently listening on the
reported port.

**A KiCad tool fails to import.** Rebuild its isolated environment with
`python3 tools/setup_tool_environments.py --tool TOOL --recreate`, then rerun
the tool's doctor or entrypoint check.

## License

Agent-EDA product changes are released under the MIT License. See [LICENSE](LICENSE).
The repository also contains upstream Hermes-derived code and third-party
components; retain their notices and consult the relevant package licenses.
