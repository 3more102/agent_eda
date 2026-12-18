import React from "react";
import { easeOutCubic, easeOutQuart, rangeProgress } from "../easing";
import type { SceneSpec } from "../types";

interface IntroSceneProps {
  scene: SceneSpec;
  progress: number;
}

export const IntroScene: React.FC<IntroSceneProps> = ({ scene, progress }) => {
  const title = scene.headline || "Agent-EDA Design";
  const subtitle = scene.subtitle || "Automated Electronics Design Walkthrough";
  const objective = scene.objective || "";
  const specs = scene.specs || [];

  const frameIn = easeOutCubic(rangeProgress(progress, 0.0, 0.18));
  const titleChars = Math.floor(easeOutQuart(rangeProgress(progress, 0.08, 0.44)) * title.length + 0.5);
  const subIn = easeOutCubic(rangeProgress(progress, 0.25, 0.48));
  const objWords = objective.split(/\s+/).filter(Boolean);
  const objRevealed = Math.floor(easeOutCubic(rangeProgress(progress, 0.36, 0.72)) * objWords.length + 0.5);
  const traceSweep = easeOutCubic(rangeProgress(progress, 0.04, 0.65));

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {/* Decorative Animated Blueprint Circuit Traces */}
      <svg
        width="1920"
        height="1080"
        viewBox="0 0 1920 1080"
        style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
      >
        <defs>
          <linearGradient id="traceBlue" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#38d9ff" stopOpacity="0.65" />
            <stop offset="100%" stopColor="#9f6bff" stopOpacity="0.45" />
          </linearGradient>
        </defs>
        {[
          "M 0 210 H 260 L 320 270 H 510",
          "M 1920 260 H 1640 L 1570 330 H 1410",
          "M 0 850 H 310 L 390 770 H 560",
          "M 1920 820 H 1590 L 1510 740 H 1360",
        ].map((d, i) => (
          <g key={i}>
            <path
              d={d}
              fill="none"
              stroke="url(#traceBlue)"
              strokeWidth="2.5"
              strokeDasharray="900"
              strokeDashoffset={900 * (1 - traceSweep)}
            />
          </g>
        ))}

        {/* Blueprint corner brackets */}
        <g stroke="rgba(118, 206, 255, 0.45)" strokeWidth="2" fill="none" opacity={frameIn}>
          <path d="M 140 210 V 160 H 190" />
          <path d="M 1780 210 V 160 H 1730" />
          <path d="M 140 870 V 920 H 190" />
          <path d="M 1780 870 V 920 H 1730" />
        </g>
      </svg>

      {/* Center Lettered Objective Card */}
      <div
        style={{
          position: "relative",
          width: 1460,
          padding: "76px 84px",
          borderRadius: 28,
          background: "linear-gradient(160deg, rgba(10, 34, 84, 0.78) 0%, rgba(6, 21, 56, 0.88) 100%)",
          border: "1px solid rgba(124, 204, 255, 0.34)",
          boxShadow: "0 34px 90px rgba(1, 8, 26, 0.65), inset 0 1px 0 rgba(190, 232, 255, 0.2)",
          opacity: frameIn,
          transform: `translateY(${(1 - frameIn) * 28}px) scale(${0.97 + 0.03 * frameIn})`,
        }}
      >
        {/* Eyebrow */}
        <div
          className="mono"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 10,
            padding: "8px 16px",
            borderRadius: 999,
            background: "rgba(56, 217, 255, 0.12)",
            border: "1px solid rgba(86, 224, 255, 0.38)",
            color: "#7be8ff",
            fontSize: 15,
            fontWeight: 700,
            letterSpacing: "0.18em",
            textTransform: "uppercase",
            marginBottom: 28,
          }}
        >
          <span>BOLTZPCB · AGENT-EDA</span>
          <span>•</span>
          <span>DESIGN OBJECTIVE</span>
        </div>

        {/* Kinetic Lettered Headline */}
        <h1
          style={{
            fontSize: 74,
            fontWeight: 800,
            lineHeight: 1.08,
            letterSpacing: "-0.025em",
            color: "#ffffff",
            marginBottom: 18,
            minHeight: 84,
            textShadow: "0 8px 32px rgba(5, 22, 62, 0.8)",
          }}
        >
          {title.slice(0, titleChars)}
          {titleChars < title.length && (
            <span style={{ color: "#58e2ff", opacity: 0.9 }}>▍</span>
          )}
        </h1>

        {/* Subtitle */}
        <div
          style={{
            fontSize: 24,
            fontWeight: 500,
            color: "#8fd0ff",
            letterSpacing: "0.02em",
            marginBottom: 34,
            opacity: subIn,
            transform: `translateY(${(1 - subIn) * 10}px)`,
          }}
        >
          {subtitle}
        </div>

        {/* Accent Divider */}
        <div
          style={{
            width: `${Math.round(traceSweep * 100)}%`,
            maxWidth: 420,
            height: 3,
            borderRadius: 3,
            background: "linear-gradient(90deg, #4ce6ff 0%, #9f6bff 75%, transparent 100%)",
            marginBottom: 34,
          }}
        />

        {/* Word-by-Word Objective Statement */}
        <p
          style={{
            fontSize: 31,
            lineHeight: 1.48,
            fontWeight: 450,
            color: "#eef6ff",
            maxWidth: 1220,
            marginBottom: 42,
          }}
        >
          {objWords.map((w, idx) => (
            <span
              key={idx}
              style={{
                opacity: idx < objRevealed ? 1 : 0.08,
                display: "inline-block",
                marginRight: 9,
              }}
            >
              {w}
            </span>
          ))}
        </p>

        {/* Spec Pills */}
        {specs.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 14 }}>
            {specs.map((spec, idx) => {
              const p = easeOutCubic(rangeProgress(progress, 0.36 + idx * 0.05, 0.52 + idx * 0.05));
              return (
                <div
                  key={idx}
                  className="mono"
                  style={{
                    padding: "11px 20px",
                    borderRadius: 12,
                    background: "rgba(18, 62, 146, 0.48)",
                    border: "1px solid rgba(118, 206, 255, 0.36)",
                    color: "#e6f5ff",
                    fontSize: 17,
                    fontWeight: 600,
                    opacity: p,
                    transform: `translateY(${(1 - p) * 14}px)`,
                  }}
                >
                  {spec}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
