import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { startBundledDashboard } from "./dashboard-backend.mjs";

function createPayload(t, { repoDir = "source", storePython = "tools/python.exe" } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "agent-eda-desktop-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const payload = path.join(root, "agent-payload");
  mkdirSync(path.join(payload, "source"), { recursive: true });
  mkdirSync(path.join(payload, "venv/Lib/site-packages"), { recursive: true });
  mkdirSync(path.join(payload, "tools"), { recursive: true });
  const pythonPath = path.join(payload, storePython);
  mkdirSync(path.dirname(pythonPath), { recursive: true });
  writeFileSync(pythonPath, "");
  writeFileSync(
    path.join(payload, "manifest.json"),
    JSON.stringify({
      runtime: {
        repoDir,
        storePython,
        sitePackages: "venv/Lib/site-packages",
        toolsDir: "tools",
      },
    }),
  );
  return { root, payload };
}

function createChild() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => true;
  return child;
}

test("launches the bundled Python dashboard on an OS-assigned loopback port", async (t) => {
  const payload = createPayload(t);
  const child = createChild();
  let spawnArgs;
  const backend = startBundledDashboard({
    resourcesPath: payload.root,
    userDataPath: payload.root,
    environment: { PYTHONPATH: "untrusted-path", PATH: "system-path" },
    spawnProcess: (...args) => {
      spawnArgs = args;
      return child;
    },
  });

  assert.equal(spawnArgs[0], path.join(payload.payload, "tools/python.exe"));
  assert.deepEqual(spawnArgs[1], [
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
  ]);
  assert.equal(spawnArgs[2].env.HERMES_RUNTIME_DIR, path.join(payload.payload, "tools"));
  assert.equal(
    spawnArgs[2].env.HERMES_WEB_DIST,
    path.join(payload.payload, "source", "hermes_cli", "web_dist"),
  );
  assert.equal(
    spawnArgs[2].env.PYTHONPYCACHEPREFIX,
    path.join(payload.root, "pycache"),
  );
  assert.equal(
    spawnArgs[2].env.PYTHONPATH,
    [
      path.join(payload.payload, "source"),
      path.join(payload.payload, "venv/Lib/site-packages"),
    ].join(path.delimiter),
  );
  child.stdout.write("server is starting\nHERMES_DASHBOARD_READY port=43721\n");
  assert.equal(await backend.ready, "http://127.0.0.1:43721");
});

test("rejects a payload path that escapes the resource directory", (t) => {
  const payload = createPayload(t, { repoDir: "../../outside" });
  assert.throws(
    () => startBundledDashboard({
      resourcesPath: payload.root,
      userDataPath: payload.root,
      spawnProcess: () => assert.fail("must not spawn an out-of-payload interpreter"),
    }),
    /escapes its resource directory/,
  );
});

test("reports backend output if the process exits before readiness", async (t) => {
  const payload = createPayload(t);
  const child = createChild();
  const backend = startBundledDashboard({
    resourcesPath: payload.root,
    userDataPath: payload.root,
    spawnProcess: () => child,
  });
  child.stderr.write("database initialization failed");
  child.emit("exit", 1, null);
  await assert.rejects(backend.ready, /database initialization failed/);
});
