import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(webRoot, "..");
const builderCli = path.join(
  repoRoot,
  "apps",
  "desktop",
  "node_modules",
  "electron-builder",
  "cli.js",
);
const config = path.join(webRoot, "electron-builder.config.cjs");

execFileSync(
  process.execPath,
  [builderCli, "--config", config, "--projectDir", webRoot, ...process.argv.slice(2)],
  { cwd: webRoot, stdio: "inherit" },
);
