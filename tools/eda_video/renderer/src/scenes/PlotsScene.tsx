import React from "react";
import { easeOutCubic, rangeProgress } from "../easing";
import type { PlotData } from "../types";

const SERIES_COLORS = ["#4ce6ff", "#56f0a5", "#ffb84d", "#c28bff"];

interface PlotsSceneProps {
  plots: PlotData[];
  progress: number;
}

const AnimatedSeriesCard: React.FC<{ plot: PlotData; progress: number; compact: boolean }> = ({
  plot,
  progress,
  compact,
}) => {
  const series = plot.series || [];
  const w = compact ? 860 : 1740;
  const h = compact ? 540 : 660;
  const ml = 88;
  const mr = 36;
  const mt = 76;
  const mb = 64;
  const pw = w - ml - mr;
  const ph = h - mt - mb;

  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const s of series) {
    for (const [x, y] of s.points) {
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
    }
  }
  if (!Number.isFinite(xMin) || xMax === xMin) {
    xMin = 0;
    xMax = 1;
  }
  if (!Number.isFinite(yMin) || yMax === yMin) {
    yMin = 0;
    yMax = 1;
  }
  const yPad = (yMax - yMin) * 0.12 || 0.5;
  yMin -= yPad;
  yMax += yPad;

  const mapX = (x: number) => ml + ((x - xMin) / (xMax - xMin)) * pw;
  const mapY = (y: number) => mt + ph - ((y - yMin) / (yMax - yMin)) * ph;

  const gridIn = easeOutCubic(rangeProgress(progress, 0.0, 0.18));
  const sweep = easeOutCubic(rangeProgress(progress, 0.14, 0.84));
  const calloutIn = easeOutCubic(rangeProgress(progress, 0.72, 0.92));

  return (
    <div
      style={{
        flex: 1,
        height: "100%",
        borderRadius: 18,
        background: "linear-gradient(180deg, rgba(8, 28, 70, 0.88) 0%, rgba(5, 18, 46, 0.94) 100%)",
        border: "1px solid rgba(118, 198, 255, 0.28)",
        padding: "18px 22px",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
        <div style={{ fontSize: 22, fontWeight: 700, color: "#ffffff" }}>{plot.title}</div>
        <div style={{ display: "flex", gap: 12 }}>
          {series.map((s, idx) => (
            <div
              key={idx}
              className="mono"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 7,
                padding: "4px 10px",
                borderRadius: 8,
                background: "rgba(12, 42, 98, 0.7)",
                border: `1px solid ${SERIES_COLORS[idx % SERIES_COLORS.length]}66`,
                fontSize: 13,
                color: "#e6f5ff",
              }}
            >
              <span
                style={{
                  width: 9,
                  height: 9,
                  borderRadius: "50%",
                  background: SERIES_COLORS[idx % SERIES_COLORS.length],
                }}
              />
              <span>{s.name}</span>
            </div>
          ))}
        </div>
      </div>

      <svg width="100%" height="100%" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid meet">
        {/* Grid lines */}
        <g opacity={gridIn}>
          {[0, 0.25, 0.5, 0.75, 1].map((f, i) => {
            const y = mt + ph * f;
            const val = yMax - (yMax - yMin) * f;
            return (
              <g key={`gy-${i}`}>
                <line x1={ml} y1={y} x2={ml + pw} y2={y} stroke="rgba(120, 192, 255, 0.16)" strokeDasharray="6 6" />
                <text
                  x={ml - 12}
                  y={y + 5}
                  textAnchor="end"
                  fill="#9cc8f5"
                  fontSize="14"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {Math.abs(val) >= 100 ? val.toFixed(0) : val.toFixed(2)}
                </text>
              </g>
            );
          })}
          {[0, 0.25, 0.5, 0.75, 1].map((f, i) => {
            const x = ml + pw * f;
            const val = xMin + (xMax - xMin) * f;
            return (
              <g key={`gx-${i}`}>
                <line x1={x} y1={mt} x2={x} y2={mt + ph} stroke="rgba(120, 192, 255, 0.12)" strokeDasharray="6 6" />
                <text
                  x={x}
                  y={mt + ph + 26}
                  textAnchor="middle"
                  fill="#9cc8f5"
                  fontSize="14"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {Math.abs(val) >= 100 ? val.toFixed(0) : val.toFixed(2)}
                </text>
              </g>
            );
          })}
          {/* Axes */}
          <line x1={ml} y1={mt} x2={ml} y2={mt + ph} stroke="rgba(140, 210, 255, 0.6)" strokeWidth="2" />
          <line x1={ml} y1={mt + ph} x2={ml + pw} y2={mt + ph} stroke="rgba(140, 210, 255, 0.6)" strokeWidth="2" />
          <text
            x={ml + pw / 2}
            y={h - 10}
            textAnchor="middle"
            fill="#b8dcff"
            fontSize="16"
            fontWeight="600"
          >
            {plot.x_label || "Time"}
          </text>
          <text
            x={24}
            y={mt + ph / 2}
            textAnchor="middle"
            fill="#b8dcff"
            fontSize="16"
            fontWeight="600"
            transform={`rotate(-90 24 ${mt + ph / 2})`}
          >
            {plot.y_label || "Amplitude"}
          </text>
        </g>

        {/* Animated Waveform Curves */}
        {series.map((s, sIdx) => {
          const pts = s.points;
          if (pts.length < 2) return null;
          const color = SERIES_COLORS[sIdx % SERIES_COLORS.length];
          const count = Math.max(2, Math.floor(pts.length * sweep));
          const sliced = pts.slice(0, count);
          const d = sliced
            .map(([x, y], i) => `${i === 0 ? "M" : "L"}${mapX(x).toFixed(1)},${mapY(y).toFixed(1)}`)
            .join(" ");
          const last = sliced[sliced.length - 1];
          const lx = mapX(last[0]);
          const ly = mapY(last[1]);

          const isSwitching = /ph|sw|gate|clk|pwm/i.test(s.name);
          return (
            <g key={`ser-${sIdx}`} opacity={isSwitching ? 0.52 : 0.98}>
              <path
                d={d}
                fill="none"
                stroke={color}
                strokeWidth={isSwitching ? "1.6" : "3.4"}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              <circle cx={lx} cy={ly} r={isSwitching ? "4.5" : "6.5"} fill={color} />
              <circle cx={lx} cy={ly} r={isSwitching ? "9" : "13"} fill={color} opacity="0.24" />
            </g>
          );
        })}

        {/* Summary Metric Pill */}
        {calloutIn > 0.01 && series[0] && (
          <g opacity={calloutIn}>
            <rect
              x={ml + pw - 270}
              y={mt + 12}
              width={254}
              height={76}
              rx={12}
              fill="rgba(5, 22, 56, 0.92)"
              stroke="rgba(104, 218, 255, 0.45)"
            />
            <text
              x={ml + pw - 252}
              y={mt + 38}
              fill="#7ee8ff"
              fontSize="14"
              fontWeight="700"
              fontFamily="JetBrains Mono, monospace"
            >
              {series[0].name} TELEMETRY
            </text>
            <text
              x={ml + pw - 252}
              y={mt + 66}
              fill="#ffffff"
              fontSize="16"
              fontFamily="JetBrains Mono, monospace"
            >
              Peak: {series[0].max} · End: {series[0].final}
            </text>
          </g>
        )}
      </svg>
    </div>
  );
};

export const PlotsScene: React.FC<PlotsSceneProps> = ({ plots, progress }) => {
  const visible = plots.slice(0, 2);
  const compact = visible.length > 1;
  const wipe = easeOutCubic(rangeProgress(progress, 0.1, 0.78));

  return (
    <div
      style={{
        position: "absolute",
        top: 214,
        left: 44,
        right: 44,
        bottom: 100,
        display: "flex",
        gap: 24,
      }}
    >
      {visible.map((plot, idx) =>
        plot.kind === "series" && plot.series && plot.series.length > 0 ? (
          <AnimatedSeriesCard key={idx} plot={plot} progress={progress} compact={compact} />
        ) : (
          <div
            key={idx}
            style={{
              flex: 1,
              borderRadius: 18,
              background: "rgba(6, 22, 56, 0.9)",
              border: "1px solid rgba(118, 198, 255, 0.3)",
              padding: 22,
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            <div style={{ fontSize: 22, fontWeight: 700, marginBottom: 14 }}>{plot.title}</div>
            <div style={{ flex: 1, position: "relative", overflow: "hidden", borderRadius: 12, background: "#ffffff" }}>
              {plot.image_url && (
                <img
                  src={plot.image_url}
                  alt={plot.title}
                  style={{
                    width: "100%",
                    height: "100%",
                    objectFit: "contain",
                    clipPath: `inset(0 ${((1 - wipe) * 100).toFixed(1)}% 0 0)`,
                  }}
                />
              )}
            </div>
          </div>
        )
      )}
    </div>
  );
};
