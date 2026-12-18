import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const STARTUP_TIMEOUT_MS = 90_000;
const OUTPUT_LIMIT = 12_000;

function resolvePayloadPath(payloadRoot, relativePath, name) {
  if (
    typeof relativePath !== "string" ||
    relativePath.length === 0 ||
    path.isAbsolute(relativePath) ||
    path.win32.isAbsolute(relativePath) ||
    path.posix.isAbsolute(relativePath)
  ) {
    throw new Error(`Invalid ${name} path in the bundled payload manifest.`);
  }

  const resolved = path.resolve(payloadRoot, relativePath);
  const relative = path.relative(payloadRoot, resolved);
  if (
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error(`The bundled payload ${name} path escapes its resource directory.`);
  }
  return resolved;
}

function readBundledRuntime(resourcesPath) {
  const payloadRoot = path.resolve(resourcesPath, "agent-payload");
  const manifestPath = path.join(payloadRoot, "manifest.json");
  if (!existsSync(manifestPath)) {
    throw new Error(`Bundled Agent-EDA runtime manifest is missing: ${manifestPath}`);
  }

  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (error) {
    throw new Error(`Could not read the bundled runtime manifest: ${error.message}`, {
      cause: error,
    });
  }

  const runtime = manifest?.runtime;
  if (!runtime || typeof runtime !== "object") {
    throw new Error("The bundled payload manifest has no runtime launch metadata.");
  }

  const pythonPath = resolvePayloadPath(payloadRoot, runtime.storePython, "Python interpreter");
  const repoPath = resolvePayloadPath(payloadRoot, runtime.repoDir, "Agent-EDA source");
  const sitePackagesPath = resolvePayloadPath(payloadRoot, runtime.sitePackages, "Python dependencies");
  const toolsPath = resolvePayloadPath(payloadRoot, runtime.toolsDir, "runtime tools");
  if (!statSync(pythonPath, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`Bundled Python interpreter is missing: ${pythonPath}`);
  }
  if (!statSync(repoPath, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Bundled Agent-EDA source is missing: ${repoPath}`);
  }
  if (!statSync(sitePackagesPath, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Bundled Python dependencies are missing: ${sitePackagesPath}`);
  }
  if (!statSync(toolsPath, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Bundled runtime tools are missing: ${toolsPath}`);
  }

  return { payloadRoot, pythonPath, repoPath, sitePackagesPath, toolsPath };
}

export function startBundledDashboard({
  resourcesPath,
  userDataPath,
  environment = process.env,
  spawnProcess = spawn,
  timeoutMs = STARTUP_TIMEOUT_MS,
}) {
  const runtime = readBundledRuntime(resourcesPath);
  const webDistPath = path.join(runtime.repoPath, "hermes_cli", "web_dist");
  const child = spawnProcess(
    runtime.pythonPath,
    [
      "-m",
      "hermes_cli.main",
      "dashboard",
      "--host",
      "127.0.0.1",
      "--port",
      "0",
      "--no-open",
      "--isolated",
      "--skip-build",
    ],
    {
      cwd: userDataPath,
      env: {
        ...environment,
        HERMES_RUNTIME_DIR: runtime.toolsPath,
        HERMES_PYTHON_SRC_ROOT: runtime.repoPath,
        HERMES_WEB_DIST: webDistPath,
        PYTHONPYCACHEPREFIX:
          environment.PYTHONPYCACHEPREFIX || path.join(userDataPath, "pycache"),
        PYTHONHOME: "",
        PYTHONPATH: [runtime.repoPath, runtime.sitePackagesPath].join(path.delimiter),
        PYTHONUTF8: "1",
        PYTHONIOENCODING: "utf-8",
      },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  let output = "";
  const appendOutput = (chunk) => {
    output = `${output}${chunk.toString()}`.slice(-OUTPUT_LIMIT);
  };

  const ready = new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, port) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdout.off("data", onStdout);
      child.stderr.off("data", appendOutput);
      child.off("error", onError);
      child.off("exit", onExit);
      if (error) {
        reject(error);
      } else {
        resolve(`http://127.0.0.1:${port}`);
      }
    };
    const onStdout = (chunk) => {
      appendOutput(chunk);
      const match = output.match(/\bHERMES_DASHBOARD_READY port=(\d+)\b/);
      if (!match) return;
      const port = Number(match[1]);
      if (port > 0 && port <= 65535) finish(null, port);
    };
    const onError = (error) => {
      finish(new Error(`Could not start the bundled dashboard backend: ${error.message}`, {
        cause: error,
      }));
    };
    const onExit = (code, signal) => {
      const reason = signal ? `signal ${signal}` : `exit code ${code}`;
      finish(new Error(`Bundled dashboard backend stopped before becoming ready (${reason}).${formatOutput(output)}`));
    };

    child.stdout.on("data", onStdout);
    child.stderr.on("data", appendOutput);
    child.once("error", onError);
    child.once("exit", onExit);
    const timer = setTimeout(() => {
      child.kill();
      finish(new Error(`Bundled dashboard backend did not become ready within ${timeoutMs} ms.${formatOutput(output)}`));
    }, timeoutMs);
  });

  return { child, ready };
}

function formatOutput(output) {
  return output ? `\n\nBackend output:\n${output}` : "";
}
