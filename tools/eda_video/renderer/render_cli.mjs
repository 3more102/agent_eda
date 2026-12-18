#!/usr/bin/env node
/**
 * Deterministic 16:9 1080p Code-to-Video Renderer for Agent-EDA.
 *
 * Serves the built Vite studio app + local project assets over loopback HTTP,
 * drives headless Chromium/Chrome frame-by-frame via `window.__EDA_STAGE__`,
 * pipes frames directly into FFmpeg, muxes optional narration audio, and saves
 * QA keyframes for every scene.
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, "dist");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
};

function parseArgs(argv) {
  const out = {
    manifest: "",
    storyboard: "",
    output: "",
    audio: "",
    captions: "",
    keyframesDir: "",
    fps: 0,
    quality: "production",
    keyframesOnly: false,
    browser: "",
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--manifest") out.manifest = argv[++i];
    else if (a === "--storyboard") out.storyboard = argv[++i];
    else if (a === "--output") out.output = argv[++i];
    else if (a === "--audio") out.audio = argv[++i];
    else if (a === "--captions") out.captions = argv[++i];
    else if (a === "--keyframes-dir") out.keyframesDir = argv[++i];
    else if (a === "--fps") out.fps = Number(argv[++i]);
    else if (a === "--quality") out.quality = argv[++i];
    else if (a === "--keyframes-only") out.keyframesOnly = true;
    else if (a === "--browser") out.browser = argv[++i];
  }
  if (!out.manifest || !out.storyboard) {
    throw new Error("Required: --manifest <path> --storyboard <path>");
  }
  if (!out.keyframesOnly && !out.output) {
    throw new Error("Required: --output <mp4-path> (or --keyframes-only)");
  }
  return out;
}

function findBrowser(explicitPath) {
  if (explicitPath && fs.existsSync(explicitPath)) return explicitPath;
  for (const envKey of ["EDA_VIDEO_BROWSER", "PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH", "CHROME_BIN"]) {
    const v = process.env[envKey];
    if (v && fs.existsSync(v)) return v;
  }
  const candidates = [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined; // Let Playwright use its managed Chromium
}

function startStaticServer(distDir, assetMap) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
      if (urlPath.startsWith("/__asset/")) {
        const key = urlPath.slice("/__asset/".length);
        const filePath = assetMap.get(key);
        if (!filePath || !fs.existsSync(filePath)) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
        fs.createReadStream(filePath).pipe(res);
        return;
      }

      const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      const target = path.resolve(distDir, rel);
      if (!target.startsWith(path.resolve(distDir)) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(target).pipe(res);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function launchStudioBrowser(executablePath) {
  const gpuArgs = [
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "--use-gl=angle",
    "--use-angle=vulkan",
    "--enable-features=Vulkan",
  ];
  const swArgs = [
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ];

  // Try hardware GPU first; verify WebGL2 works, else cleanly fall back to SwiftShader
  for (const [label, args] of [
    ["gpu-vulkan", gpuArgs],
    ["swiftshader", swArgs],
  ]) {
    try {
      const browser = await chromium.launch({
        executablePath,
        headless: true,
        args,
      });
      const testPage = await browser.newPage({ viewport: { width: 320, height: 180 } });
      const renderer = await testPage.evaluate(() => {
        const c = document.createElement("canvas");
        const gl = c.getContext("webgl2");
        if (!gl) return null;
        const dbg = gl.getExtension("WEBGL_debug_renderer_info");
        return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : "webgl2";
      });
      await testPage.close();
      if (renderer) {
        return { browser, backend: label, gpuRenderer: renderer };
      }
      await browser.close();
    } catch {
      // Try next backend
    }
  }
  throw new Error("Could not initialize headless Chromium with WebGL2 support.");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(path.join(DIST_DIR, "index.html"))) {
    throw new Error(`Built renderer missing at ${DIST_DIR}. Run setup_renderer first.`);
  }

  const manifest = JSON.parse(fs.readFileSync(args.manifest, "utf-8"));
  const storyboard = JSON.parse(fs.readFileSync(args.storyboard, "utf-8"));
  const captionsPath = args.captions || storyboard.captions_file || "";
  const captions = captionsPath && fs.existsSync(captionsPath)
    ? JSON.parse(fs.readFileSync(captionsPath, "utf-8"))
    : null;
  const audioPath = args.audio || storyboard.audio_file || "";

  if (args.fps > 0) storyboard.fps = args.fps;
  const width = storyboard.width || 1920;
  const height = storyboard.height || 1080;
  const fps = storyboard.fps || 30;

  // Map local asset files to loopback URLs
  const assetMap = new Map();
  let assetCounter = 0;
  const registerAsset = (filePath) => {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const ext = path.extname(filePath);
    const key = `asset_${assetCounter++}${ext}`;
    assetMap.set(key, path.resolve(filePath));
    return `/__asset/${key}`;
  };

  if (manifest.assets?.glb) {
    manifest.assets.glb_url = registerAsset(manifest.assets.glb);
  }
  if (manifest.assets?.hero_render_png) {
    manifest.assets.hero_render_url = registerAsset(manifest.assets.hero_render_png);
  }
  for (const plot of manifest.plots || []) {
    if (plot.kind === "image" && plot.source) {
      plot.image_url = registerAsset(plot.source);
    }
  }

  const { server, port } = await startStaticServer(DIST_DIR, assetMap);
  const exe = findBrowser(args.browser);
  const { browser, backend, gpuRenderer } = await launchStudioBrowser(exe);

  try {
    const page = await browser.newPage({
      viewport: { width, height },
      deviceScaleFactor: 1,
    });
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle" });
    await page.evaluate(
      ({ m, sb, cap }) => window.__EDA_STAGE__.load(m, sb, cap),
      { m: manifest, sb: storyboard, cap: captions }
    );

    const meta = await page.evaluate(() => window.__EDA_STAGE__.getMeta());
    const keyframesDir = args.keyframesDir || (args.output ? path.join(path.dirname(path.resolve(args.output)), "keyframes") : "");
    if (keyframesDir) fs.mkdirSync(keyframesDir, { recursive: true });

    // Pick representative QA frames (mid-action + hero orbit for 3D)
    const keyframeTargets = new Map();
    meta.scenes.forEach((sc, idx) => {
      const span = Math.max(1, sc.endFrame - sc.startFrame);
      const mid = sc.startFrame + Math.floor(span * 0.65);
      keyframeTargets.set(mid, `${String(idx + 1).padStart(2, "0")}_${sc.id}.png`);
      if (sc.type === "pcb_3d") {
        keyframeTargets.set(sc.startFrame + Math.floor(span * 0.22), `${String(idx + 1).padStart(2, "0")}_${sc.id}_assembly.png`);
        keyframeTargets.set(sc.startFrame + Math.floor(span * 0.58), `${String(idx + 1).padStart(2, "0")}_${sc.id}_hero.png`);
      }
    });

    const savedKeyframes = [];

    if (args.keyframesOnly) {
      for (const [fIdx, fname] of keyframeTargets.entries()) {
        await page.evaluate((f) => window.__EDA_STAGE__.seek(f), fIdx);
        const outPng = path.join(keyframesDir, fname);
        await page.screenshot({ path: outPng, type: "png" });
        savedKeyframes.push(outPng);
      }
      console.log(
        JSON.stringify(
          {
            success: true,
            mode: "keyframes_only",
            backend,
            gpuRenderer,
            totalFrames: meta.totalFrames,
            fps,
            keyframes: savedKeyframes,
            pageErrors,
          },
          null,
          2
        )
      );
      return;
    }

    const outMp4 = path.resolve(args.output);
    fs.mkdirSync(path.dirname(outMp4), { recursive: true });

    const isPreview = args.quality === "preview";
    const ffmpegArgs = [
      "-y",
      "-f",
      "image2pipe",
      "-vcodec",
      "mjpeg",
      "-framerate",
      String(fps),
      "-i",
      "pipe:0",
    ];
    const hasAudio = Boolean(audioPath && fs.existsSync(audioPath));
    if (!hasAudio) {
      throw new Error(
        "Mandatory voiceover audio is missing. Run narrate.py (or eda_video_tool generate_narration) before rendering the MP4."
      );
    }
    ffmpegArgs.push("-i", path.resolve(audioPath));
    ffmpegArgs.push(
      "-c:v",
      "libx264",
      "-preset",
      isPreview ? "veryfast" : "medium",
      "-crf",
      isPreview ? "22" : "16",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart"
    );
    if (hasAudio) {
      ffmpegArgs.push("-c:a", "aac", "-b:a", "192k", "-shortest");
    }
    ffmpegArgs.push(outMp4);

    const ff = spawn("ffmpeg", ffmpegArgs, { stdio: ["pipe", "pipe", "pipe"] });
    let ffErr = "";
    ff.stderr.on("data", (d) => {
      ffErr += d.toString();
      if (ffErr.length > 16000) ffErr = ffErr.slice(-16000);
    });

    const ffDone = new Promise((resolve, reject) => {
      ff.on("error", reject);
      ff.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`ffmpeg exited ${code}: ${ffErr.slice(-1500)}`));
      });
    });

    const startMs = Date.now();
    for (let f = 0; f < meta.totalFrames; f++) {
      await page.evaluate((idx) => window.__EDA_STAGE__.seek(idx), f);
      const buf = await page.screenshot({ type: "jpeg", quality: isPreview ? 88 : 95 });
      if (keyframesDir && keyframeTargets.has(f)) {
        const kfPath = path.join(keyframesDir, keyframeTargets.get(f));
        await page.screenshot({ path: kfPath, type: "png" });
        savedKeyframes.push(kfPath);
      }
      if (!ff.stdin.write(buf)) {
        await new Promise((r) => ff.stdin.once("drain", r));
      }
    }
    ff.stdin.end();
    await ffDone;

    const elapsedS = Number(((Date.now() - startMs) / 1000).toFixed(2));
    console.log(
      JSON.stringify(
        {
          success: true,
          output: outMp4,
          sizeBytes: fs.statSync(outMp4).size,
          width,
          height,
          fps,
          totalFrames: meta.totalFrames,
          durationS: Number((meta.totalFrames / fps).toFixed(2)),
          hasAudio,
          backend,
          gpuRenderer,
          elapsedS,
          keyframes: savedKeyframes,
          pageErrors,
        },
        null,
        2
      )
    );
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
