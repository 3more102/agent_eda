import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StageFrame } from "./components/StageFrame";
import { IntroScene } from "./scenes/IntroScene";
import { SchematicScene, getSchematicTelemetry } from "./scenes/SchematicScene";
import { PlotsScene } from "./scenes/PlotsScene";
import { Pcb2DCanvas, getPlacementTelemetry, getRoutingTelemetry } from "./scenes/Pcb2DCanvas";
import { Pcb3DScene, getPcb3DTelemetry } from "./scenes/Pcb3DScene";
import type { CaptionsPayload, Manifest, SceneSpec, Storyboard } from "./types";

declare global {
  interface Window {
    __EDA_STAGE__?: {
      load: (manifest: Manifest, storyboard: Storyboard, captions?: CaptionsPayload | null) => Promise<void>;
      seek: (frame: number) => Promise<void>;
      getMeta: () => { totalFrames: number; fps: number; width: number; height: number; scenes: { id: string; type: string; startFrame: number; endFrame: number }[] };
    };
  }
}

interface TimelineEntry {
  scene: SceneSpec;
  startFrame: number;
  endFrame: number;
  startS: number;
  endS: number;
}

export const App: React.FC = () => {
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [storyboard, setStoryboard] = useState<Storyboard | null>(null);
  const [captions, setCaptions] = useState<CaptionsPayload | null>(null);
  const [frame, setFrame] = useState(0);
  const pcb3dReadyRef = useRef<(() => void) | null>(null);
  const isPcb3dReady = useRef(false);

  const timeline = useMemo<TimelineEntry[]>(() => {
    if (!storyboard) return [];
    const fps = storyboard.fps || 30;
    const out: TimelineEntry[] = [];
    let fCursor = 0;
    let sCursor = 0;
    for (const s of storyboard.scenes) {
      const durS = Math.max(0.5, Number(s.duration_s) || 5);
      const count = Math.max(1, Math.round(durS * fps));
      out.push({
        scene: s,
        startFrame: fCursor,
        endFrame: fCursor + count,
        startS: sCursor,
        endS: sCursor + durS,
      });
      fCursor += count;
      sCursor += durS;
    }
    return out;
  }, [storyboard]);

  const totalFrames = timeline.length > 0 ? timeline[timeline.length - 1].endFrame : 1;

  const handle3dReady = useCallback(() => {
    isPcb3dReady.current = true;
    if (pcb3dReadyRef.current) {
      pcb3dReadyRef.current();
      pcb3dReadyRef.current = null;
    }
  }, []);

  useEffect(() => {
    window.__EDA_STAGE__ = {
      load: async (m, sb, cap) => {
        isPcb3dReady.current = !m.pcb || !sb.scenes.some((s) => s.type === "pcb_3d");
        setManifest(m);
        setStoryboard(sb);
        setCaptions(cap ?? null);
        setFrame(0);
        // Wait for React commit + 3D GLB load if pcb_3d scene exists
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        });
        if (!isPcb3dReady.current) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 15000);
            pcb3dReadyRef.current = () => {
              clearTimeout(timer);
              resolve();
            };
          });
        }
      },
      seek: async (f: number) => {
        setFrame(f);
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        });
      },
      getMeta: () => ({
        totalFrames,
        fps: storyboard?.fps || 30,
        width: storyboard?.width || 1920,
        height: storyboard?.height || 1080,
        scenes: timeline.map((t) => ({
          id: t.scene.id,
          type: t.scene.type,
          startFrame: t.startFrame,
          endFrame: t.endFrame,
        })),
      }),
    };
  }, [storyboard, timeline, totalFrames]);

  if (!manifest || !storyboard || timeline.length === 0) {
    return (
      <div className="stage-root" style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div className="blueprint-grid" />
        <div className="mono" style={{ color: "#8ad4ff", fontSize: 22 }}>
          Agent-EDA Studio Renderer Ready
        </div>
      </div>
    );
  }

  const fps = storyboard.fps || 30;
  const clampedFrame = Math.max(0, Math.min(totalFrames - 1, frame));
  const activeIdx = Math.max(
    0,
    timeline.findIndex((t) => clampedFrame >= t.startFrame && clampedFrame < t.endFrame)
  );
  const entry = timeline[activeIdx] || timeline[0];
  const scene = entry.scene;
  const span = Math.max(1, entry.endFrame - entry.startFrame - 1);
  const localProgress = Math.max(0, Math.min(1, (clampedFrame - entry.startFrame) / span));
  const globalTimeS = clampedFrame / fps;

  // Pick synchronized caption from captions.json, falling back to scene caption
  let captionText = scene.caption || "";
  if (captions && captions.captions.length > 0) {
    const activeCue = captions.captions.find((c) => globalTimeS >= c.start_s && globalTimeS <= c.end_s);
    captionText = activeCue ? activeCue.text : "";
  }

  let liveChip: { label: string; sub?: string } | null = null;
  if (scene.type === "schematic" && manifest.schematic) {
    liveChip = getSchematicTelemetry(manifest.schematic, localProgress);
  } else if (scene.type === "placement" && manifest.pcb) {
    liveChip = getPlacementTelemetry(manifest.pcb, localProgress);
  } else if (scene.type === "routing" && manifest.pcb) {
    liveChip = getRoutingTelemetry(manifest.pcb, localProgress);
  } else if (scene.type === "pcb_3d") {
    liveChip = getPcb3DTelemetry(localProgress);
  }

  const has3dScene = storyboard.scenes.some((s) => s.type === "pcb_3d") && Boolean(manifest.pcb);
  const is3dActive = scene.type === "pcb_3d";

  return (
    <StageFrame
      projectName={storyboard.project_name || manifest.project_name}
      scenes={storyboard.scenes}
      activeIndex={activeIdx}
      scene={scene}
      localProgress={localProgress}
      captionText={captionText}
      liveChip={liveChip}
      hideHeader={scene.type === "intro"}
    >
      {/* Keep Pcb3DScene mounted once so GLB loads cleanly during __EDA_STAGE__.load() */}
      {has3dScene && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            visibility: is3dActive ? "visible" : "hidden",
            pointerEvents: "none",
          }}
        >
          <Pcb3DScene
            manifest={manifest}
            scene={is3dActive ? scene : storyboard.scenes.find((s) => s.type === "pcb_3d")!}
            progress={is3dActive ? localProgress : 0}
            onReady={handle3dReady}
          />
        </div>
      )}

      {scene.type === "intro" && <IntroScene scene={scene} progress={localProgress} />}
      {scene.type === "schematic" && manifest.schematic && (
        <SchematicScene schematic={manifest.schematic} progress={localProgress} />
      )}
      {scene.type === "plots" && manifest.plots.length > 0 && (
        <PlotsScene plots={manifest.plots} progress={localProgress} />
      )}
      {scene.type === "placement" && manifest.pcb && (
        <Pcb2DCanvas pcb={manifest.pcb} mode="placement" progress={localProgress} />
      )}
      {scene.type === "routing" && manifest.pcb && (
        <Pcb2DCanvas pcb={manifest.pcb} mode="routing" progress={localProgress} />
      )}
    </StageFrame>
  );
};
