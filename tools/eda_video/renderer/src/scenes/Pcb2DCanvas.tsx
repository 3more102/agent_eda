import React from "react";
import { easeOutBack, easeOutCubic, rangeProgress } from "../easing";
import type { PcbData } from "../types";

export interface Pcb2DBaseProps {
  pcb: PcbData;
  mode: "placement" | "routing";
  progress: number;
}

const LAYER_COLORS: Record<string, string> = {
  "F.Cu": "#38e88c",
  "B.Cu": "#46b8ff",
  "In1.Cu": "#ffbe4f",
  "In2.Cu": "#c685ff",
};

function layerColor(layer: string): string {
  return LAYER_COLORS[layer] || "#58e6d0";
}

export const Pcb2DCanvas: React.FC<Pcb2DBaseProps> = ({ pcb, mode, progress }) => {
  const [minX, minY, maxX, maxY] = pcb.board_bbox;
  const bw = Math.max(10, maxX - minX);
  const bh = Math.max(10, maxY - minY);
  const padX = bw * 0.12;
  const padY = bh * 0.14;
  const viewBox = `${minX - padX} ${minY - padY} ${bw + padX * 2} ${bh + padY * 2}`;
  const unitStroke = Math.max(0.12, Math.min(0.45, Math.max(bw, bh) * 0.004));

  const outlineP = mode === "routing" ? 1 : easeOutCubic(rangeProgress(progress, 0.0, 0.14));
  const fpPhase = mode === "routing" ? 1 : rangeProgress(progress, 0.12, 0.80);
  const ratsnestIn = mode === "routing" ? 1 : easeOutCubic(rangeProgress(progress, 0.76, 0.96));

  const routePhase = mode === "routing" ? rangeProgress(progress, 0.04, 0.86) : 0;
  const zonePhase = mode === "routing" ? easeOutCubic(rangeProgress(progress, 0.78, 0.96)) : 0;

  const nFp = Math.max(1, pcb.footprints.length);
  const nTracks = Math.max(1, pcb.tracks.length);

  // Track which nets are completed so ratsnest disappears cleanly as each net routes
  const completedNets = new Set<number>();
  if (mode === "routing" && pcb.tracks.length > 0) {
    const netLastIndex = new Map<number, number>();
    pcb.tracks.forEach((tr, i) => netLastIndex.set(tr.net_id, i));
    const currentIdx = Math.floor(routePhase * pcb.tracks.length);
    netLastIndex.forEach((lastIdx, netId) => {
      if (currentIdx >= lastIdx) completedNets.add(netId);
    });
  }

  return (
    <div className="canvas-card">
      <svg
        width="100%"
        height="100%"
        viewBox={viewBox}
        preserveAspectRatio="xMidYMid meet"
        style={{ display: "block" }}
      >
        <defs>
          <linearGradient id="pcbSubstrate" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#0a3b26" />
            <stop offset="50%" stopColor="#0d4a30" />
            <stop offset="100%" stopColor="#072b1c" />
          </linearGradient>
          <filter id="traceSpark" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation={unitStroke * 2.5} result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Board substrate fill */}
        <rect
          x={minX}
          y={minY}
          width={bw}
          height={bh}
          rx={Math.min(bw, bh) * 0.025}
          fill="url(#pcbSubstrate)"
          opacity={outlineP * 0.94}
        />

        {/* Copper Zones (fade in during final routing stage) */}
        {zonePhase > 0.01 &&
          pcb.zones.map((z, zi) => (
            <g key={`z-${zi}`} opacity={zonePhase * 0.2}>
              {z.polygons.map((poly, pi) => (
                <polygon
                  key={`zp-${pi}`}
                  points={poly.map((pt) => `${pt[0]},${pt[1]}`).join(" ")}
                  fill={layerColor(z.layer)}
                  stroke={layerColor(z.layer)}
                  strokeWidth={unitStroke * 0.4}
                />
              ))}
            </g>
          ))}

        {/* Edge.Cuts Board Outline */}
        {pcb.edge_cuts.length > 0 ? (
          pcb.edge_cuts.map((seg, i) => {
            const pts = seg.map((p) => `${p[0]},${p[1]}`).join(" ");
            return (
              <polyline
                key={`ec-${i}`}
                points={pts}
                fill="none"
                stroke="#f5d061"
                strokeWidth={unitStroke * 1.4}
                strokeLinecap="round"
                opacity={outlineP}
              />
            );
          })
        ) : (
          <rect
            x={minX}
            y={minY}
            width={bw}
            height={bh}
            fill="none"
            stroke="#f5d061"
            strokeWidth={unitStroke * 1.4}
            opacity={outlineP}
          />
        )}

        {/* Dimension Callouts */}
        <g opacity={outlineP * 0.85}>
          <line
            x1={minX}
            y1={maxY + padY * 0.42}
            x2={maxX}
            y2={maxY + padY * 0.42}
            stroke="#7bd9ff"
            strokeWidth={unitStroke * 0.7}
          />
          <text
            x={(minX + maxX) / 2}
            y={maxY + padY * 0.76}
            fill="#9de4ff"
            fontSize={Math.max(1.4, Math.min(3.4, unitStroke * 7.5))}
            fontFamily="JetBrains Mono, monospace"
            textAnchor="middle"
          >
            {pcb.board_size_mm[0].toFixed(1)} mm × {pcb.board_size_mm[1].toFixed(1)} mm
          </text>
        </g>

        {/* Ratsnest Air-wires */}
        {ratsnestIn > 0.01 &&
          pcb.ratsnest.map((r, i) => {
            if (completedNets.has(r.net_id)) return null;
            return (
              <line
                key={`rn-${i}`}
                x1={r.x0}
                y1={r.y0}
                x2={r.x1}
                y2={r.y1}
                stroke="rgba(165, 224, 255, 0.42)"
                strokeWidth={unitStroke * 0.55}
                strokeDasharray={`${unitStroke * 2.2} ${unitStroke * 1.8}`}
                opacity={ratsnestIn * (mode === "routing" ? 0.65 : 0.85)}
              />
            );
          })}

        {/* Routed Copper Tracks (One by One / Net by Net in Routing Mode) */}
        {mode === "routing" &&
          pcb.tracks.map((tr, idx) => {
            const t0 = (idx / nTracks) * 0.88;
            const t1 = Math.min(1, t0 + Math.max(0.04, 3.0 / nTracks));
            const p = easeOutCubic(rangeProgress(routePhase, t0, t1));
            if (p <= 0.001) return null;
            const len = Math.max(0.01, tr.length || Math.hypot(tr.x1 - tr.x0, tr.y1 - tr.y0));
            const col = layerColor(tr.layer);
            const active = p > 0.04 && p < 0.96;
            return (
              <g key={`tr-${idx}`}>
                <line
                  x1={tr.x0}
                  y1={tr.y0}
                  x2={tr.x1}
                  y2={tr.y1}
                  stroke={col}
                  strokeWidth={Math.max(unitStroke * 0.9, tr.width)}
                  strokeLinecap="round"
                  strokeDasharray={len}
                  strokeDashoffset={len * (1 - p)}
                  opacity={tr.layer === "F.Cu" ? 0.95 : 0.82}
                  filter={active ? "url(#traceSpark)" : undefined}
                />
                {active && (
                  <circle
                    cx={tr.x0 + (tr.x1 - tr.x0) * p}
                    cy={tr.y0 + (tr.y1 - tr.y0) * p}
                    r={Math.max(unitStroke * 2.1, tr.width * 1.25)}
                    fill="#ffffff"
                  />
                )}
              </g>
            );
          })}

        {/* Vias (appear progressively with routing) */}
        {mode === "routing" &&
          pcb.vias.map((v, idx) => {
            const threshold = (idx / Math.max(1, pcb.vias.length)) * 0.86;
            const p = easeOutBack(rangeProgress(routePhase, threshold, threshold + 0.08));
            if (p <= 0.01) return null;
            return (
              <g key={`via-${idx}`} opacity={p}>
                <circle cx={v.x} cy={v.y} r={(v.size / 2) * p} fill="#e6be5c" />
                <circle cx={v.x} cy={v.y} r={(v.drill / 2) * p} fill="#07193f" />
              </g>
            );
          })}

        {/* Footprints (Placed One by One in Placement Mode, Static in Routing Mode) */}
        {pcb.footprints.map((fp, idx) => {
          let raw = 1;
          if (mode === "placement") {
            const t0 = (idx / nFp) * 0.84;
            const t1 = Math.min(1, t0 + Math.max(0.10, 1.8 / nFp));
            raw = rangeProgress(fpPhase, t0, t1);
          }
          if (raw <= 0.001) return null;
          const sc = mode === "placement" ? easeOutBack(raw, 1.15) : 1;
          const isFresh = mode === "placement" && raw > 0.02 && raw < 0.95;
          const fontSize = Math.max(0.85, Math.min(2.1, Math.min(fp.width, fp.height) * 0.34));

          return (
            <g
              key={`fp-${fp.ref}-${idx}`}
              transform={`translate(${fp.cx} ${fp.cy}) scale(${sc}) translate(${-fp.cx} ${-fp.cy})`}
              opacity={Math.min(1, raw * 1.6)}
            >
              {/* Fresh placement highlight pulse */}
              {isFresh && (
                <rect
                  x={fp.bbox[0] - unitStroke * 3}
                  y={fp.bbox[1] - unitStroke * 3}
                  width={Math.max(1, fp.bbox[2] - fp.bbox[0]) + unitStroke * 6}
                  height={Math.max(1, fp.bbox[3] - fp.bbox[1]) + unitStroke * 6}
                  rx={unitStroke * 2}
                  fill="rgba(76, 230, 255, 0.16)"
                  stroke="#5ae6ff"
                  strokeWidth={unitStroke * 1.1}
                  opacity={1 - raw * 0.8}
                />
              )}

              {/* Subtle component body fill */}
              {fp.package_hint !== "hole" && (
                <rect
                  x={fp.bbox[0]}
                  y={fp.bbox[1]}
                  width={Math.max(0.5, fp.bbox[2] - fp.bbox[0])}
                  height={Math.max(0.5, fp.bbox[3] - fp.bbox[1])}
                  rx={unitStroke * 1.0}
                  fill="rgba(16, 24, 34, 0.58)"
                  stroke="rgba(220, 240, 255, 0.28)"
                  strokeWidth={unitStroke * 0.45}
                />
              )}

              {/* Pads (ENIG Gold + Drill holes) */}
              {fp.pads.map((pad, pidx) => {
                const isNp = pad.type === "np_thru_hole";
                return (
                  <g
                    key={`pad-${pidx}`}
                    transform={`translate(${pad.x} ${pad.y}) rotate(${-pad.angle})`}
                  >
                    {!isNp && (
                      pad.shape === "circle" ? (
                        <circle cx={0} cy={0} r={pad.w / 2} fill="#e6be5c" />
                      ) : (
                        <rect
                          x={-pad.w / 2}
                          y={-pad.h / 2}
                          width={pad.w}
                          height={pad.h}
                          rx={pad.shape === "roundrect" || pad.shape === "oval" ? Math.min(pad.w, pad.h) * 0.28 : 0}
                          fill="#e6be5c"
                        />
                      )
                    )}
                    {pad.drill > 0 && <circle cx={0} cy={0} r={pad.drill / 2} fill="#061635" />}
                  </g>
                );
              })}

              {/* Silkscreen graphics */}
              {fp.silk.map((line, lidx) => (
                <polyline
                  key={`sk-${lidx}`}
                  points={line.map((pt) => `${pt[0]},${pt[1]}`).join(" ")}
                  fill="none"
                  stroke="rgba(240, 248, 255, 0.82)"
                  strokeWidth={unitStroke * 0.65}
                  strokeLinecap="round"
                />
              ))}

              {/* Refdes */}
              {fp.package_hint !== "hole" && (
                <text
                  x={fp.cx}
                  y={fp.cy + fontSize * 0.35}
                  fill="#ffffff"
                  fontSize={fontSize}
                  fontWeight={700}
                  fontFamily="JetBrains Mono, monospace"
                  textAnchor="middle"
                  opacity={0.92}
                >
                  {fp.ref}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {/* Layer Legend in Routing Mode */}
      {mode === "routing" && (
        <div
          className="mono"
          style={{
            position: "absolute",
            bottom: 18,
            right: 22,
            display: "flex",
            gap: 14,
            padding: "8px 14px",
            borderRadius: 10,
            background: "rgba(4, 15, 38, 0.84)",
            border: "1px solid rgba(118, 198, 255, 0.28)",
            fontSize: 13,
          }}
        >
          {[
            ["F.Cu Top", "#38e88c"],
            ["B.Cu Bottom", "#46b8ff"],
            ["Vias / Pads", "#e6be5c"],
          ].map(([lbl, col]) => (
            <span key={lbl} style={{ display: "flex", alignItems: "center", gap: 6, color: "#dceeff" }}>
              <span style={{ width: 10, height: 10, borderRadius: "50%", background: col }} />
              {lbl}
            </span>
          ))}
        </div>
      )}
    </div>
  );
};

export function getPlacementTelemetry(pcb: PcbData, progress: number): { label: string; sub?: string } {
  if (progress < 0.12) {
    return { label: "Board Outline", sub: `${pcb.board_size_mm[0]} × ${pcb.board_size_mm[1]} mm` };
  }
  const p = rangeProgress(progress, 0.12, 0.80);
  if (progress < 0.82 && pcb.footprints.length > 0) {
    const idx = Math.min(pcb.footprints.length - 1, Math.floor(p * pcb.footprints.length));
    const cur = pcb.footprints[idx];
    return {
      label: `Placing ${cur.ref} (${idx + 1}/${pcb.footprints.length})`,
      sub: `${cur.value || cur.package_hint} · ${cur.pads.length} pads`,
    };
  }
  return {
    label: `Floorplan Ready`,
    sub: `${pcb.footprint_count} footprints · ${pcb.ratsnest.length} ratsnest links`,
  };
}

export function getRoutingTelemetry(pcb: PcbData, progress: number): { label: string; sub?: string } {
  const p = rangeProgress(progress, 0.04, 0.86);
  if (pcb.tracks.length === 0) {
    return { label: "Routing Pending", sub: `${pcb.ratsnest.length} unrouted air-wires` };
  }
  if (progress < 0.88) {
    const idx = Math.min(pcb.tracks.length - 1, Math.floor(p * pcb.tracks.length));
    const tr = pcb.tracks[idx];
    return {
      label: `Routing Net: ${tr.net_name || `NET_${tr.net_id}`}`,
      sub: `${tr.layer} · ${idx + 1}/${pcb.tracks.length} segments`,
    };
  }
  return {
    label: `Copper Routing Complete`,
    sub: `${pcb.track_count} segments · ${pcb.via_count} vias · ${pcb.zone_count} zones`,
  };
}
