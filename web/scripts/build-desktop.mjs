import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(webRoot, "..");
const webDist = path.join(repoRoot, "hermes_cli", "web_dist");
const payload = path.join(repoRoot, "apps", "eda-desktop", "build", "agent-payload");

function resolveBuildPython() {
  const explicit = process.env.HERMES_PYTHON;
  if (explicit) {
    if (!statSync(explicit, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`HERMES_PYTHON does not name a file: ${explicit}`);
    }
    return explicit;
  }

  const roots = [
    process.env.HERMES_RUNTIME_DIR,
    process.env.HERMES_HOME && path.join(process.env.HERMES_HOME, "tools"),
    path.join(repoRoot, "tools"),
    path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "agent-eda", "tools"),
  ].filter(Boolean);

  for (const root of new Set(roots)) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith("python-")) continue;
      const candidates = [
        path.join(root, entry.name, "python.exe"),
        path.join(root, entry.name, "bin", "python"),
      ];
      const python = candidates.find((candidate) => statSync(candidate, { throwIfNoEntry: false })?.isFile());
      if (python) return python;
    }
  }

  throw new Error(
    "Could not find Agent-EDA's pinned Python runtime. Run `. .\\activate.ps1` from the repository root or set HERMES_PYTHON.",
  );
}

function runNode(args, env = process.env) {
  execFileSync(process.execPath, args, { cwd: repoRoot, env, stdio: "inherit" });
}

const buildPython = resolveBuildPython();
runNode([
  path.join(repoRoot, "scripts", "build", "web.mjs"),
  "--source",
  repoRoot,
  "--icons",
  repoRoot,
  "--out",
  webDist,
]);

runNode([
  path.join(repoRoot, "scripts", "build", "python.mjs"),
  path.join(repoRoot, "scripts", "bundles", "stage.py"),
  "--out",
  payload,
  "--web",
  webDist,
], { ...process.env, HERMES_PYTHON: buildPython });

console.log(`Bundled dashboard backend staged at ${payload}`);
