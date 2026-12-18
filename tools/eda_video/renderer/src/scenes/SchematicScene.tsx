import React, { useMemo } from "react";
import { easeOutBack, easeOutCubic, rangeProgress } from "../easing";
import type { SchematicData } from "../types";

interface SchematicSceneProps {
  schematic: SchematicData;
  progress: number;
  onTelemetry?: (label: string, sub?: string) => void;
}

export const SchematicScene: React.FC<SchematicSceneProps> = ({ schematic, progress }) => {
  const { mainSymbols, powerSymbols } = useMemo(() => {
    const main = schematic.symbols.filter((s) => !s.is_power);
    const pwr = schematic.symbols.filter((s) => s.is_power);
    return { mainSymbols: main, powerSymbols: pwr };
  }, [schematic.symbols]);

  const [minX, minY, maxX, maxY] = schematic.bbox;
  const vbW = Math.max(20, maxX - minX);
  const vbH = Math.max(20, maxY - minY);
  const padX = vbW * 0.06;
  const padY = vbH * 0.08;
  const viewBox = `${minX - padX} ${minY - padY} ${vbW + padX * 2} ${vbH + padY * 2}`;
  const baseStroke = Math.max(0.28, Math.min(0.6, Math.max(vbW, vbH) * 0.0022));

  // Animation Phases:
  // 0.00 -> 0.50: Symbols placed one by one
  // 0.50 -> 0.58: Power symbols drop in
  // 0.56 -> 0.90: Wires & buses draw progressively
  // 0.82 -> 0.94: Junctions & net labels appear
  const symPhase = rangeProgress(progress, 0.03, 0.52);
  const pwrPhase = rangeProgress(progress, 0.48, 0.60);
  const wirePhase = rangeProgress(progress, 0.54, 0.90);
  const labelPhase = rangeProgress(progress, 0.80, 0.94);

  const nMain = Math.max(1, mainSymbols.length);
  const nWires = Math.max(1, schematic.wires.length);

  return (
    <div className="canvas-card">
      {/* Subtle blueprint drafting grid inside schematic panel */}
      <svg
        width="100%"
        height="100%"
        viewBox={viewBox}
        preserveAspectRatio="xMidYMid meet"
        style={{ display: "block" }}
      >
        <defs>
          <filter id="schGlow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation={baseStroke * 2.5} result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Sheet border */}
        <rect
          x={minX - padX * 0.45}
          y={minY - padY * 0.45}
          width={vbW + padX * 0.9}
          height={vbH + padY * 0.9}
          rx={baseStroke * 4}
          fill="rgba(4, 17, 44, 0.55)"
          stroke="rgba(104, 186, 255, 0.25)"
          strokeWidth={baseStroke * 0.8}
        />

        {/* Wires & Buses (draw progressively) */}
        {schematic.wires.map((w, idx) => {
          const t0 = (idx / nWires) * 0.82;
          const t1 = Math.min(1, t0 + Math.max(0.12, 2.2 / nWires));
          const p = easeOutCubic(rangeProgress(wirePhase, t0, t1));
          if (p <= 0.001) return null;
          const len = Math.max(0.01, w.length || Math.hypot(w.x1 - w.x0, w.y1 - w.y0));
          const isBus = w.kind === "bus";
          const isActive = p > 0.05 && p < 0.98;
          return (
            <g key={`w-${idx}`}>
              <line
                x1={w.x0}
                y1={w.y0}
                x2={w.x1}
                y2={w.y1}
                stroke={isBus ? "#63b3ff" : "#56f0a5"}
                strokeWidth={isBus ? baseStroke * 2.2 : baseStroke * 1.15}
                strokeLinecap="round"
                strokeDasharray={len}
                strokeDashoffset={len * (1 - p)}
                filter={isActive ? "url(#schGlow)" : undefined}
              />
              {isActive && (
                <circle
                  cx={w.x0 + (w.x1 - w.x0) * p}
                  cy={w.y0 + (w.y1 - w.y0) * p}
                  r={baseStroke * 2.1}
                  fill="#a6ffe0"
                />
              )}
            </g>
          );
        })}

        {/* Junction Dots */}
        {labelPhase > 0.01 &&
          schematic.junctions.map((j, idx) => {
            const p = easeOutBack(rangeProgress(labelPhase, (idx / Math.max(1, schematic.junctions.length)) * 0.5, 0.9));
            return (
              <circle
                key={`j-${idx}`}
                cx={j.x}
                cy={j.y}
                r={baseStroke * 1.9 * p}
                fill="#56f0a5"
              />
            );
          })}

        {/* Main Circuit Symbols (Placed One by One) */}
        {mainSymbols.map((sym, idx) => {
          const t0 = (idx / nMain) * 0.84;
          const t1 = Math.min(1, t0 + Math.max(0.14, 1.5 / nMain));
          const raw = rangeProgress(symPhase, t0, t1);
          if (raw <= 0.001) return null;
          const scale = easeOutBack(raw, 1.15);
          const cx = (sym.bbox[0] + sym.bbox[2]) / 2;
          const cy = (sym.bbox[1] + sym.bbox[3]) / 2;
          const isFresh = raw > 0.02 && raw < 0.96;
          const fontSize = Math.max(1.1, Math.min(2.3, baseStroke * 3.8));

          return (
            <g
              key={`s-${sym.ref}-${idx}`}
              transform={`translate(${cx} ${cy}) scale(${scale}) translate(${-cx} ${-cy})`}
              opacity={Math.min(1, raw * 1.6)}
            >
              {/* Fresh placement highlight halo */}
              {isFresh && (
                <rect
                  x={sym.bbox[0] - baseStroke * 3}
                  y={sym.bbox[1] - baseStroke * 3}
                  width={Math.max(2, sym.bbox[2] - sym.bbox[0]) + baseStroke * 6}
                  height={Math.max(2, sym.bbox[3] - sym.bbox[1]) + baseStroke * 6}
                  rx={baseStroke * 2}
                  fill="rgba(76, 230, 255, 0.14)"
                  stroke="#5ae6ff"
                  strokeWidth={baseStroke * 1.1}
                  opacity={1 - raw * 0.8}
                />
              )}

              {/* Symbol Graphic Shapes */}
              {sym.shapes.map((sh, sidx) => {
                const fillColor =
                  sh.fill === "background"
                    ? "rgba(255, 224, 130, 0.16)"
                    : sh.fill === "outline"
                      ? "#ffd166"
                      : "none";
                if (sh.kind === "circle" && sh.cx != null && sh.cy != null && sh.r != null) {
                  return (
                    <circle
                      key={sidx}
                      cx={sh.cx}
                      cy={sh.cy}
                      r={sh.r}
                      fill={fillColor}
                      stroke="#ffd166"
                      strokeWidth={baseStroke * 1.15}
                    />
                  );
                }
                if (sh.kind === "polyline" && sh.pts && sh.pts.length >= 2) {
                  const ptsStr = sh.pts.map((pt) => `${pt[0]},${pt[1]}`).join(" ");
                  return (
                    <polyline
                      key={sidx}
                      points={ptsStr}
                      fill={fillColor}
                      stroke="#ffd166"
                      strokeWidth={baseStroke * 1.15}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  );
                }
                return null;
              })}

              {/* Symbol Pins */}
              {sym.pins.map((pin, pidx) => (
                <g key={`p-${pidx}`}>
                  <line
                    x1={pin.x0}
                    y1={pin.y0}
                    x2={pin.x1}
                    y2={pin.y1}
                    stroke="#9ed8ff"
                    strokeWidth={baseStroke * 0.95}
                    strokeLinecap="round"
                  />
                  <circle cx={pin.x0} cy={pin.y0} r={baseStroke * 0.75} fill="#5ae6ff" />
                </g>
              ))}

              {/* Reference & Value labels */}
              <text
                x={sym.ref_pos[0]}
                y={sym.ref_pos[1]}
                fill="#7de8ff"
                fontSize={fontSize}
                fontWeight={700}
                fontFamily="JetBrains Mono, monospace"
                textAnchor="middle"
              >
                {sym.ref}
              </text>
              {sym.value && (
                <text
                  x={sym.val_pos[0]}
                  y={sym.val_pos[1]}
                  fill="#dbeeff"
                  fontSize={fontSize * 0.85}
                  fontWeight={500}
                  fontFamily="Inter, sans-serif"
                  textAnchor="middle"
                >
                  {sym.value.slice(0, 18)}
                </text>
              )}
            </g>
          );
        })}

        {/* Power Symbols */}
        {pwrPhase > 0.01 &&
          powerSymbols.map((sym, idx) => {
            const p = easeOutCubic(rangeProgress(pwrPhase, (idx / Math.max(1, powerSymbols.length)) * 0.6, 1));
            const fontSize = Math.max(0.95, Math.min(1.9, baseStroke * 3.2));
            return (
              <g key={`pwr-${idx}`} opacity={p}>
                {sym.shapes.map((sh, sidx) =>
                  sh.kind === "polyline" && sh.pts ? (
                    <polyline
                      key={sidx}
                      points={sh.pts.map((pt) => `${pt[0]},${pt[1]}`).join(" ")}
                      fill="none"
                      stroke="#ff8a8a"
                      strokeWidth={baseStroke * 1.0}
                    />
                  ) : null
                )}
                {sym.value && (
                  <text
                    x={sym.x}
                    y={sym.y - baseStroke * 4}
                    fill="#ff9b9b"
                    fontSize={fontSize}
                    fontWeight={700}
                    fontFamily="JetBrains Mono, monospace"
                    textAnchor="middle"
                  >
                    {sym.value}
                  </text>
                )}
              </g>
            );
          })}

        {/* Net Labels */}
        {labelPhase > 0.01 &&
          schematic.labels.map((lb, idx) => {
            const p = easeOutCubic(rangeProgress(labelPhase, (idx / Math.max(1, schematic.labels.length)) * 0.5, 1));
            const fontSize = Math.max(1.3, Math.min(2.8, baseStroke * 4.8));
            return (
              <g key={`lb-${idx}`} opacity={p}>
                <rect
                  x={lb.x - fontSize * 0.4}
                  y={lb.y - fontSize * 1.05}
                  width={Math.max(fontSize * 2.5, lb.text.length * fontSize * 0.66 + fontSize * 0.8)}
                  height={fontSize * 1.35}
                  rx={baseStroke * 1.2}
                  fill="rgba(16, 56, 128, 0.85)"
                  stroke="#63d8ff"
                  strokeWidth={baseStroke * 0.6}
                />
                <text
                  x={lb.x + fontSize * 0.15}
                  y={lb.y - fontSize * 0.12}
                  fill="#e6f7ff"
                  fontSize={fontSize * 0.88}
                  fontWeight={700}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {lb.text}
                </text>
              </g>
            );
          })}
      </svg>
    </div>
  );
};

export function getSchematicTelemetry(schematic: SchematicData, progress: number): { label: string; sub?: string } {
  const main = schematic.symbols.filter((s) => !s.is_power);
  if (progress < 0.54 && main.length > 0) {
    const p = rangeProgress(progress, 0.03, 0.52);
    const idx = Math.min(main.length - 1, Math.floor(p * main.length));
    const cur = main[idx];
    return {
      label: `Placing ${cur.ref} (${idx + 1}/${main.length})`,
      sub: cur.value || cur.lib_id,
    };
  }
  if (progress < 0.90 && schematic.wires.length > 0) {
    const p = rangeProgress(progress, 0.54, 0.90);
    const done = Math.min(schematic.wires.length, Math.floor(p * schematic.wires.length) + 1);
    return {
      label: `Wiring Nets (${done}/${schematic.wires.length})`,
      sub: `${schematic.labels.length} net labels · ${schematic.junctions.length} junctions`,
    };
  }
  return {
    label: `Schematic Complete`,
    sub: `${main.length} symbols · ${schematic.wires.length} connections`,
  };
}
