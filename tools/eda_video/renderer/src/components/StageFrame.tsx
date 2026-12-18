import React from "react";
import { easeOutCubic, rangeProgress } from "../easing";
import type { SceneSpec } from "../types";

const SHORT_LABELS: Record<SceneSpec["type"], string> = {
  intro: "OBJECTIVE",
  schematic: "SCHEMATIC",
  plots: "PLOTS",
  placement: "FOOTPRINTS",
  routing: "ROUTING",
  pcb_3d: "3D BOARD",
};

interface StageFrameProps {
  projectName: string;
  scenes: SceneSpec[];
  activeIndex: number;
  scene: SceneSpec;
  localProgress: number;
  captionText: string;
  liveChip?: { label: string; sub?: string } | null;
  hideHeader?: boolean;
  children: React.ReactNode;
}

export const StageFrame: React.FC<StageFrameProps> = ({
  projectName,
  scenes,
  activeIndex,
  scene,
  localProgress,
  captionText,
  liveChip,
  hideHeader = false,
  children,
}) => {
  const headerIn = easeOutCubic(rangeProgress(localProgress, 0.0, 0.1));
  const captionIn = easeOutCubic(rangeProgress(localProgress, 0.03, 0.1));

  return (
    <div className="stage-root">
      <div className="blueprint-grid" />
      {children}
      <div className="stage-vignette" />

      {/* Top HUD */}
      <div className="hud-top">
        <div className="brand-pill">
          <span className="brand-dot" />
          <span className="brand-title">AGENT-EDA</span>
          <span className="brand-sep" />
          <span className="brand-project">{projectName}</span>
        </div>

        <div className="stage-rail">
          {scenes.map((s, idx) => {
            const cls = idx === activeIndex ? "active" : idx < activeIndex ? "done" : "";
            return (
              <div key={s.id} className={`rail-step ${cls}`}>
                <span className="rail-index">{String(idx + 1).padStart(2, "0")}</span>
                <span>{SHORT_LABELS[s.type] ?? s.type.toUpperCase()}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Scene Title & Explanation */}
      {!hideHeader && (
        <div
          className="scene-header"
          style={{
            opacity: headerIn,
            transform: `translateY(${(1 - headerIn) * 14}px)`,
          }}
        >
          {scene.badge && (
            <div className="scene-badge">
              <span>{String(activeIndex + 1).padStart(2, "0")}</span>
              <span>/</span>
              <span>{scene.badge}</span>
            </div>
          )}
          {scene.headline && <div className="scene-headline">{scene.headline}</div>}
          {scene.explanation && <div className="scene-explanation">{scene.explanation}</div>}
        </div>
      )}

      {/* Live Engineering Telemetry Chip */}
      {liveChip && (
        <div className="live-chip" style={{ opacity: headerIn }}>
          <span className="live-chip-dot" />
          <div>
            <div className="live-chip-label">{liveChip.label}</div>
            {liveChip.sub && <div className="live-chip-sub">{liveChip.sub}</div>}
          </div>
        </div>
      )}

      {/* Bottom Captions */}
      {captionText && (
        <div className="caption-wrap" style={{ opacity: captionIn }}>
          <div className="caption-pill">{captionText}</div>
        </div>
      )}
    </div>
  );
};
