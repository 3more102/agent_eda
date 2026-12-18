import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import electronPath from "electron";
import { createServer } from "vite";

const webRoot = fileURLToPath(new URL("../", import.meta.url));
const electronMain = path.join(webRoot, "electron", "main.mjs");
const devServerUrl = "http://127.0.0.1:5173";
const vite = await createServer({
  configFile: path.join(webRoot, "vite.config.ts"),
  root: webRoot,
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
});

await vite.listen();
vite.printUrls();

const electron = spawn(electronPath, [electronMain], {
  cwd: webRoot,
  env: { ...process.env, HERMES_WEB_DEV_SERVER: devServerUrl },
  stdio: "inherit",
});

let shuttingDown = false;
async function shutdown(exitCode) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (electron.exitCode === null) electron.kill();
  await vite.close();
  process.exitCode = exitCode;
}

electron.once("error", (error) => {
  console.error("Could not start Electron:", error);
  void shutdown(1);
});
electron.once("exit", (code, signal) => {
  if (signal) {
    console.error(`Electron exited after signal ${signal}`);
    void shutdown(1);
    return;
  }
  void shutdown(code ?? 1);
});

process.once("SIGINT", () => void shutdown(0));
process.once("SIGTERM", () => void shutdown(0));
