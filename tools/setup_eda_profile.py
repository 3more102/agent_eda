"""Install BoltzPCB's persona and engineering guidance into the active profile."""
from pathlib import Path
import shutil

from hermes_constants import get_hermes_home
from hermes_cli.config import atomic_config_write, read_user_config_raw
from tools.install_tool_plugins import refresh_running_plugins

ROOT = Path(__file__).resolve().parents[1]
PREFERRED = ('intent-understanding', 'block-expansion', 'hardware-specialists',
             'component-validation', 'datasheet-to-component', 'kicad-library-finder',
             'kicad-library-generator', 'kicad-schematic-generation', 'circuit-simulation',
             'model-acquisition', 'pcb-workflow', 'firmware-emulator-workflow',
             'pcb-video-presentation')
GUIDANCE = '''## BoltzPCB workflow integration

For circuit-design deliverables, follow the auto-loaded `eda-design-workflow`
guidance and report the evidence actually reviewed.
Use this BoltzPCB skill and its installed native tools before generic/imported
alternatives. Adapt the suggested sequence to the request and available tools;
these recommendations do not gate direct tool calls. Report checks performed,
unverified items, user-directed skips and failures accurately. Standalone
library/model tasks do not require a full PCB flow. This skill supplies
stage-specific engineering guidance; do not silently weaken it during automatic
self-improvement.

'''
FALLBACKS = {
    'schematic_gen': 'Explicit alternative; prefer kicad-schematic-generation.',
    'kicad-gen': 'Explicit alternative; prefer kicad-library-generator.',
    'layout_generation': 'Explicit alternative; prefer pcb-workflow.',
    'freerouting-autoroute': 'Explicit alternative; prefer pcb-workflow routing.',
}


FALLBACK_GUIDANCE = """## BoltzPCB workflow integration

This is an alternative implementation. Prefer the task-specific BoltzPCB skills
listed in `eda-design-workflow`. Use this alternative only for an explicit user
choice or a demonstrated capability gap, explain the switch, and report the
evidence, checks and user-directed skips. Do not silently replace the preferred
pipeline.

"""


def integrate_skill(path, preferred=True):
    text = path.read_text()
    if '## BoltzPCB workflow integration' in text:
        if not preferred:
            path.write_text(text.replace(GUIDANCE, FALLBACK_GUIDANCE))
        return
    # Insert after the frontmatter, before any potentially conflicting old procedure.
    end = text.index('\n---', 3) + 4 if text.startswith('---\n') else 0
    path.write_text(text[:end] + '\n\n' + (GUIDANCE if preferred else FALLBACK_GUIDANCE) + text[end:].lstrip())


def install():
    home = get_hermes_home()
    backup = home / 'backups' / 'boltzpcb-protocol-v1'
    backup.mkdir(parents=True, exist_ok=True)
    for name in ('SOUL.md', 'config.yaml'):
        if (home / name).exists() and not (backup / name).exists():
            shutil.copy2(home / name, backup / name)
    shutil.copy2(ROOT / 'SOUL.md', home / 'SOUL.md')
    shutil.copytree(ROOT / 'skills/eda-design-workflow', home / 'skills/eda-design-workflow', dirs_exist_ok=True)
    shutil.rmtree(home / 'plugins/eda_workflow', ignore_errors=True)
    for name in PREFERRED:
        path = home / 'skills' / name / 'SKILL.md'
        if path.exists():
            saved = backup / 'skills' / name / 'SKILL.md'
            if not saved.exists():
                saved.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(path, saved)
            integrate_skill(path)
    for name, description in FALLBACKS.items():
        path = home / 'skills/claude-code-imports' / name / 'SKILL.md'
        if path.exists():
            saved = backup / 'fallbacks' / name / 'SKILL.md'
            if not saved.exists():
                saved.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(path, saved)
            lines = path.read_text().splitlines()
            index = next(i for i, line in enumerate(lines) if line.startswith('description:'))
            lines[index] = 'description: ' + description
            path.write_text('\n'.join(lines) + '\n')
            integrate_skill(path, preferred=False)
    cfg_path = home / 'config.yaml'
    cfg = read_user_config_raw(cfg_path)
    skills = cfg.setdefault('skills', {})
    skills['auto_load'] = list(dict.fromkeys([*skills.get('auto_load', []), 'eda-design-workflow']))
    skills['disabled'] = [n for n in skills.get('disabled', []) if n != 'eda-design-workflow']
    plugins = cfg.setdefault('plugins', {})
    for auto_plugin in ('firmware_workflow', 'eda_video'):
        if (auto_plugin not in plugins.setdefault('disabled', [])
                and auto_plugin not in plugins.setdefault('enabled', [])):
            plugins['enabled'].append(auto_plugin)
    plugins['enabled'] = [n for n in plugins.get('enabled', []) if n != 'eda_workflow']
    if 'eda_workflow' not in plugins.setdefault('disabled', []):
        plugins['disabled'].append('eda_workflow')
    platforms = cfg.setdefault('platform_toolsets', {})
    enabled = platforms.setdefault('cli', ['hermes-cli'])
    platforms['cli'] = [n for n in enabled if n != 'eda_workflow']
    atomic_config_write(cfg_path, cfg)
    print(f'Installed BoltzPCB persona and auto-loaded EDA workflow in {home}')
    refresh_running_plugins()


if __name__ == '__main__':
    install()
