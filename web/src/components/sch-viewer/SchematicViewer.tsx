import React, { useState, useRef, useEffect, useCallback, useMemo, type JSX } from "react";
import { useLocation, useSearchParams } from "react-router";
import { Download, Loader2, Upload } from "lucide-react";
import { loadKicadTextFile, type KicadViewerLocationState } from "@/lib/kicad-file-loader";
import { getKicadFileName } from "@/lib/kicad-pcb";

// ─── Robust iterative S-expression parser ─────────────────────────────────────

function parseSexp(text: string): unknown[] {
  const tokens: string[] = [];
  let i = 0;
  const n = text.length;

  while (i < n) {
    const ch = text[i];
    if (ch === "(" || ch === ")") {
      tokens.push(ch);
      i++;
    } else if (ch === '"') {
      let j = i + 1;
      let str = "";
      while (j < n) {
        if (text[j] === "\\" && j + 1 < n) {
          const next = text[j + 1];
          str += next === '"' ? '"' : next === "n" ? "\n" : text[j] + next;
          j += 2;
        } else if (text[j] === '"') {
          break;
        } else {
          str += text[j++];
        }
      }
      tokens.push(str);
      i = j + 1;
    } else if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i++;
    } else {
      let j = i;
      while (j < n && ![" ", "\t", "\r", "\n", "(", ")", '"'].includes(text[j])) j++;
      tokens.push(text.slice(i, j));
      i = j;
    }
  }

  const stack: unknown[][] = [];
  let current: unknown[] | null = null;

  for (const tok of tokens) {
    if (tok === "(") {
      const newNode: unknown[] = [];
      if (current !== null) stack.push(current);
      current = newNode;
    } else if (tok === ")") {
      if (current === null) continue;
      if (stack.length === 0) return current;
      const parent = stack.pop()!;
      parent.push(current);
      current = parent;
    } else {
      if (current !== null) current.push(tok);
    }
  }
  return current ?? [];
}

// ─── Tree query helpers ───────────────────────────────────────────────────────

// Deep search (used ONLY for internal graphics)
function findAll(node: unknown, tag: string): unknown[][] {
  const results: unknown[][] = [];
  if (!Array.isArray(node)) return results;
  const queue: unknown[][] = [node as unknown[]];
  while (queue.length) {
    const n = queue.shift()!;
    if (!Array.isArray(n)) continue;
    if (n[0] === tag) results.push(n);
    for (let i = 1; i < n.length; i++) {
      if (Array.isArray(n[i])) queue.push(n[i] as unknown[]);
    }
  }
  return results;
}

// Strict shallow search (prevents recursive leakage of library text into schematic)
function findChildren(node: unknown, tag: string): unknown[][] {
  if (!Array.isArray(node)) return [];
  return node.filter((c) => Array.isArray(c) && c[0] === tag) as unknown[][];
}

function findFirst(node: unknown, tag: string): unknown[] | null {
  if (!Array.isArray(node)) return null;
  if ((node as unknown[])[0] === tag) return node as unknown[];
  for (let i = 1; i < (node as unknown[]).length; i++) {
    if (Array.isArray((node as unknown[])[i])) {
      const found = findFirst((node as unknown[])[i], tag);
      if (found) return found;
    }
  }
  return null;
}

function getAttr(node: unknown[] | null, tag: string): unknown[] | null {
  if (!node) return null;
  for (let i = 1; i < node.length; i++) {
    if (Array.isArray(node[i]) && (node[i] as unknown[])[0] === tag) return (node[i] as unknown[]).slice(1);
  }
  return null;
}

function num(v: unknown): number {
  const f = parseFloat(String(v));
  return Number.isNaN(f) ? 0 : f;
}

// Checks KiCad's (effects (font ...) hide) structure
function isNodeHidden(node: unknown[]): boolean {
  const effects = findFirst(node, "effects");
  if (!effects) return false;
  for (let i = 1; i < effects.length; i++) {
    const item = effects[i];
    if (item === "hide") return true;
    if (Array.isArray(item) && item[0] === "hide") return true;
  }
  return false;
}

// ─── Types ────────────────────────────────────────────────────────────────────

interface Point { x: number; y: number }
interface Wire { points: Point[] }
interface BusEntry { x: number; y: number; w: number; h: number }
interface Junction { x: number; y: number; r: number }
interface NoConnect { x: number; y: number }
interface Label { text: string; x: number; y: number; angle: number }
interface Rectangle { x1: number; y1: number; x2: number; y2: number }
interface Circle { cx: number; cy: number; r: number }
interface Arc { x1: number; y1: number; mx: number; my: number; x2: number; y2: number; hasMid: boolean }
interface SymProp { name: string; value: string; x: number; y: number; angle: number; hidden: boolean }
interface SchSymbol { libId: string; x: number; y: number; angle: number; mirror: string | null; props: SymProp[] }
interface SchData {
  wires: Wire[]; busses: Wire[]; busEntries: BusEntry[]; junctions: Junction[];
  noConnects: NoConnect[]; labels: Label[]; globalLabels: Label[]; hierLabels: Label[];
  polylines: Wire[]; rectangles: Rectangle[]; circles: Circle[]; arcs: Arc[];
  symbols: SchSymbol[]; libDefs: Record<string, unknown[]>; texts: Label[];
}

// ─── Schematic data extractor ─────────────────────────────────────────────────

export function parseSchematic(text: string): SchData {
  const tree = parseSexp(text) as unknown[];
  if (!Array.isArray(tree) || tree[0] !== "kicad_sch") {
    throw new Error(`Root node is "${Array.isArray(tree) ? tree[0] : tree}" – expected "kicad_sch"`);
  }

  const xyList = (ptsNode: unknown): Point[] =>
    ptsNode ? findChildren(ptsNode, "xy").map((xy) => ({ x: num(xy[1]), y: num(xy[2]) })) : [];

  const wires: Wire[] = findChildren(tree, "wire").map((w) => ({ points: xyList(findFirst(w, "pts")) }));
  const busses: Wire[] = findChildren(tree, "bus").map((b) => ({ points: xyList(findFirst(b, "pts")) }));
  const busEntries: BusEntry[] = findChildren(tree, "bus_entry").map((be) => {
    const at = getAttr(be, "at");
    const sz = getAttr(be, "size");
    return { x: num(at?.[0]), y: num(at?.[1]), w: num(sz?.[0]), h: num(sz?.[1]) };
  });
  const junctions: Junction[] = findChildren(tree, "junction").map((j) => {
    const at = getAttr(j, "at");
    const d = num(getAttr(j, "diameter")?.[0]);
    return { x: num(at?.[0]), y: num(at?.[1]), r: d > 0 ? d / 2 : 0.5 };
  });
  const noConnects: NoConnect[] = findChildren(tree, "no_connect").map((nc) => {
    const at = getAttr(nc, "at");
    return { x: num(at?.[0]), y: num(at?.[1]) };
  });
  const labels: Label[] = findChildren(tree, "label").map((l) => {
    const at = getAttr(l, "at");
    return { text: typeof l[1] === "string" ? l[1] : "", x: num(at?.[0]), y: num(at?.[1]), angle: num(at?.[2]) };
  });
  const globalLabels: Label[] = findChildren(tree, "global_label").map((gl) => {
    const at = getAttr(gl, "at");
    return { text: typeof gl[1] === "string" ? gl[1] : "", x: num(at?.[0]), y: num(at?.[1]), angle: num(at?.[2]) };
  });
  const hierLabels: Label[] = findChildren(tree, "hierarchical_label").map((hl) => {
    const at = getAttr(hl, "at");
    return { text: typeof hl[1] === "string" ? hl[1] : "", x: num(at?.[0]), y: num(at?.[1]), angle: num(at?.[2]) };
  });
  const polylines: Wire[] = findChildren(tree, "polyline").map((pl) => ({ points: xyList(findFirst(pl, "pts")) }));
  const rectangles: Rectangle[] = findChildren(tree, "rectangle").map((r) => {
    const s = getAttr(r, "start");
    const e = getAttr(r, "end");
    return { x1: num(s?.[0]), y1: num(s?.[1]), x2: num(e?.[0]), y2: num(e?.[1]) };
  });
  const circles: Circle[] = findChildren(tree, "circle").map((c) => {
    const ct = getAttr(c, "center");
    return { cx: num(ct?.[0]), cy: num(ct?.[1]), r: num(getAttr(c, "radius")?.[0]) };
  });
  const arcs: Arc[] = findChildren(tree, "arc").map((a) => {
    const s = getAttr(a, "start");
    const m = getAttr(a, "mid");
    const e = getAttr(a, "end");
    return { x1: num(s?.[0]), y1: num(s?.[1]), mx: num(m?.[0]), my: num(m?.[1]), x2: num(e?.[0]), y2: num(e?.[1]), hasMid: Boolean(m) };
  });

  const symbols: SchSymbol[] = findChildren(tree, "symbol").map((s) => {
    const at = getAttr(s, "at");
    const libId = String(getAttr(s, "lib_id")?.[0] ?? "");
    const mirror = String(getAttr(s, "mirror")?.[0] ?? "") || null;
    const props: SymProp[] = findChildren(s, "property").map((p) => {
      const pat = getAttr(p, "at");
      return {
        name: String(p[1]),
        value: String(p[2]),
        x: num(pat?.[0]),
        y: num(pat?.[1]),
        angle: num(pat?.[2]),
        hidden: isNodeHidden(p),
      };
    });
    return { libId, x: num(at?.[0]), y: num(at?.[1]), angle: num(at?.[2]), mirror, props };
  });

  const libSymbols = findFirst(tree, "lib_symbols");
  const libDefs: Record<string, unknown[]> = {};
  if (libSymbols) {
    findChildren(libSymbols, "symbol").forEach((d) => {
      libDefs[String(d[1])] = d;
    });
  }

  const texts: Label[] = findChildren(tree, "text").map((t) => {
    const at = getAttr(t, "at");
    return { text: typeof t[1] === "string" ? t[1] : "", x: num(at?.[0]), y: num(at?.[1]), angle: num(at?.[2]) };
  }).filter((t) => t.text);

  return { wires, busses, busEntries, junctions, noConnects, labels, globalLabels, hierLabels, polylines, rectangles, circles, arcs, symbols, libDefs, texts };
}

// ─── Coordinate helpers ───────────────────────────────────────────────────────

const SC = 10;
const IGNORED_PROPS = new Set(["ki_fp_filters", "ki_description", "ki_keywords", "ki_uuid"]);

function getBounds(sch: SchData) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  };
  for (const w of [...sch.wires, ...sch.busses, ...sch.polylines]) w.points.forEach((p) => add(p.x, p.y));
  for (const j of sch.junctions) add(j.x, j.y);
  for (const nc of sch.noConnects) add(nc.x, nc.y);
  for (const l of [...sch.labels, ...sch.globalLabels, ...sch.hierLabels]) add(l.x, l.y);
  for (const s of sch.symbols) { add(s.x - 7, s.y - 7); add(s.x + 7, s.y + 7); }
  for (const r of sch.rectangles) { add(r.x1, r.y1); add(r.x2, r.y2); }
  for (const c of sch.circles) { add(c.cx - c.r, c.cy - c.r); add(c.cx + c.r, c.cy + c.r); }
  for (const t of sch.texts) add(t.x, t.y);
  if (!Number.isFinite(x0)) return { x0: -10, y0: -10, x1: 10, y1: 10 };
  const pad = 8;
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
}

// ─── Symbol Graphics & Pins ───────────────────────────────────────────────────

function SymbolGraphics({ def }: { def: unknown[] | undefined }): JSX.Element | null {
  if (!def || !Array.isArray(def)) return null;
  const elems: JSX.Element[] = [];
  const parts: unknown[][] = [def];

  for (let i = 1; i < def.length; i++) {
    if (Array.isArray(def[i]) && (def[i] as unknown[])[0] === "symbol") parts.push(def[i] as unknown[]);
  }

  for (const [pIdx, part] of parts.entries()) {
    findAll(part, "polyline").forEach((pl, i) => {
      const pts = findFirst(pl, "pts");
      if (!pts) return;
      const xys = findAll(pts, "xy").map((xy) => `${num(xy[1]) * SC},${num(xy[2]) * SC}`);
      if (xys.length < 2) return;
      const fillType = getAttr(findFirst(pl, "fill"), "type")?.[0];
      const filled = fillType === "background" || fillType === "foreground";
      elems.push(
        <polyline
          key={`pl_${pIdx}_${i}`}
          points={xys.join(" ")}
          stroke="var(--sym)"
          strokeWidth="1.5"
          fill={filled ? "var(--sym-fill)" : "none"}
          strokeLinejoin="round"
          strokeLinecap="round"
        />,
      );
    });

    findAll(part, "rectangle").forEach((r, i) => {
      const s = getAttr(r, "start");
      const e = getAttr(r, "end");
      if (!s || !e) return;
      const x1 = num(s[0]) * SC, y1 = num(s[1]) * SC, x2 = num(e[0]) * SC, y2 = num(e[1]) * SC;
      elems.push(
        <rect
          key={`r_${pIdx}_${i}`}
          x={Math.min(x1, x2)}
          y={Math.min(y1, y2)}
          width={Math.abs(x2 - x1)}
          height={Math.abs(y2 - y1)}
          stroke="var(--sym)"
          strokeWidth="1.5"
          fill="var(--sym-fill)"
        />,
      );
    });

    findAll(part, "circle").forEach((c, i) => {
      const ct = getAttr(c, "center");
      if (!ct) return;
      const r = num(getAttr(c, "radius")?.[0]) * SC;
      elems.push(
        <circle
          key={`c_${pIdx}_${i}`}
          cx={num(ct[0]) * SC}
          cy={num(ct[1]) * SC}
          r={Math.max(r, 0.5)}
          stroke="var(--sym)"
          strokeWidth="1.5"
          fill="var(--sym-fill)"
        />,
      );
    });

    findAll(part, "arc").forEach((a, i) => {
      const s = getAttr(a, "start");
      const m = getAttr(a, "mid");
      const e = getAttr(a, "end");
      if (!s || !e) return;
      const x1 = num(s[0]) * SC, y1 = num(s[1]) * SC, x2 = num(e[0]) * SC, y2 = num(e[1]) * SC;
      if (m) {
        const mx = num(m[0]) * SC, my = num(m[1]) * SC;
        elems.push(<path key={`arc_${pIdx}_${i}`} d={`M${x1},${y1} Q${mx},${my} ${x2},${y2}`} stroke="var(--sym)" strokeWidth="1.5" fill="none" />);
      } else {
        elems.push(<line key={`arc_l_${pIdx}_${i}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--sym)" strokeWidth="1.5" />);
      }
    });
  }
  return <>{elems}</>;
}

// Renders pin labels, avoiding mirroring issues and respecting 'hide' tags
function SymbolTextAndPins({ def, sx, sy }: { def: unknown[] | undefined; sx: number; sy: number }): JSX.Element | null {
  if (!def || !Array.isArray(def)) return null;
  const elems: JSX.Element[] = [];
  const parts: unknown[][] = [def];

  for (let i = 1; i < def.length; i++) {
    if (Array.isArray(def[i]) && (def[i] as unknown[])[0] === "symbol") parts.push(def[i] as unknown[]);
  }

  parts.forEach((part, pIdx) => {
    findAll(part, "text").forEach((t, i) => {
      const at = getAttr(t, "at");
      if (!at || isNodeHidden(t)) return;
      const txt = typeof t[1] === "string" ? t[1] : "";
      if (!txt) return;
      const px = num(at[0]) * SC, py = num(at[1]) * SC;
      elems.push(
        <text
          key={`txt_${pIdx}_${i}`}
          transform={`translate(${px}, ${py}) scale(${1 / sx}, ${1 / sy})`}
          fontSize="6"
          fill="var(--sym)"
          textAnchor="middle"
          dominantBaseline="central"
        >
          {txt}
        </text>,
      );
    });

    findAll(part, "pin").forEach((pin, i) => {
      const at = getAttr(pin, "at");
      if (!at) return;
      const px = num(at[0]) * SC, py = num(at[1]) * SC, angle = num(at[2]);
      const len = num(getAttr(pin, "length")?.[0] ?? 2.54) * SC;
      const rad = (angle * Math.PI) / 180;
      const ex = px + Math.cos(rad) * len, ey = py + Math.sin(rad) * len;

      elems.push(<line key={`pin_l_${pIdx}_${i}`} x1={px} y1={py} x2={ex} y2={ey} stroke="var(--pin)" strokeWidth="1.2" />);
      elems.push(<circle key={`pin_c_${pIdx}_${i}`} cx={px} cy={py} r={1.5} fill="var(--pin)" />);

      const nameNode = findFirst(pin, "name");
      const name = nameNode ? String(nameNode[1]) : "";
      const nameHidden = nameNode ? isNodeHidden(nameNode) : false;

      const numNode = findFirst(pin, "number");
      const number = numNode ? String(numNode[1]) : "";
      const numHidden = numNode ? isNodeHidden(numNode) : false;

      const perpX = -Math.sin(rad) * 0.4 * SC;
      const perpY = Math.cos(rad) * 0.4 * SC;
      const numX = px + Math.cos(rad) * (len * 0.6) + perpX;
      const numY = py + Math.sin(rad) * (len * 0.6) + perpY;
      const nameX = px + Math.cos(rad) * (len + 0.6 * SC);
      const nameY = py + Math.sin(rad) * (len + 0.6 * SC);

      if (number && number !== "~" && !numHidden) {
        elems.push(
          <text
            key={`num_${pIdx}_${i}`}
            transform={`translate(${numX}, ${numY}) scale(${1 / sx}, ${1 / sy})`}
            fontSize="4.5"
            fill="var(--pin-num)"
            textAnchor="middle"
            dominantBaseline="central"
          >
            {number}
          </text>,
        );
      }
      if (name && name !== "~" && !nameHidden) {
        elems.push(
          <text
            key={`nam_${pIdx}_${i}`}
            transform={`translate(${nameX}, ${nameY}) scale(${1 / sx}, ${1 / sy})`}
            fontSize="4.5"
            fill="var(--pin-name)"
            textAnchor="middle"
            dominantBaseline="central"
          >
            {name}
          </text>,
        );
      }
    });
  });
  return <>{elems}</>;
}

// ─── Theme colours ────────────────────────────────────────────────────────────

const THEMES = {
  light: {
    bg: "#ffffff", panel: "#f8fafc", border: "#e2e8f0",
    wire: "#2563eb", bus: "#7c3aed", sym: "#0284c7", symFill: "#f0f9ff",
    pin: "#16a34a", pinNum: "#dc2626", pinName: "#0369a1",
    junction: "#d97706", nc: "#ef4444",
    label: "#7c3aed", text: "#1e293b", grid: "#e2e8f0", labelBg: "#f1f5f9",
  },
  dark: {
    bg: "#0d1117", panel: "#161b22", border: "#30363d",
    wire: "#58a6ff", bus: "#d2a8ff", sym: "#79c0ff", symFill: "#1a2332",
    pin: "#56d364", pinNum: "#e5a50a", pinName: "#56b6c2",
    junction: "#f0883e", nc: "#f85149",
    label: "#ffa657", text: "#c9d1d9", grid: "#1e2530", labelBg: "#1f2937",
  },
};

type ThemeKey = keyof typeof THEMES;

// ─── Props ────────────────────────────────────────────────────────────────────

export interface KiCadSchViewerEmbedProps {
  content: string;
  fileName?: string;
  initialTheme?: ThemeKey;
  onOpenFileClick?: () => void;
  onDownload?: () => void;
}

// ─── Embeddable component ─────────────────────────────────────────────────────

export function KiCadSchViewerEmbed({
  content,
  fileName = "",
  initialTheme = "light",
  onOpenFileClick,
  onDownload,
}: KiCadSchViewerEmbedProps): JSX.Element {
  const [theme, setTheme] = useState<ThemeKey>(initialTheme);
  const [showGrid, setShowGrid] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  const [panOrigin, setPanOrigin] = useState({ x: 0, y: 0 });
  const [tip, setTip] = useState<{ label: string; x: number; y: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const c = THEMES[theme];

  const { sch, error } = useMemo<{ sch: SchData | null; error: string }>(() => {
    if (!content) return { sch: null, error: "" };
    try {
      return { sch: parseSchematic(content), error: "" };
    } catch (err) {
      return { sch: null, error: "Parse error: " + (err instanceof Error ? err.message : String(err)) };
    }
  }, [content]);

  const onWheel = useCallback((e: WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    setZoom((z) => {
      const nz = Math.max(0.02, Math.min(80, z * factor));
      setPan((p) => ({ x: mx - ((mx - p.x) * nz) / z, y: my - ((my - p.y) * nz) / z }));
      return nz;
    });
  }, []);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [onWheel, sch]);

  const touchStateRef = useRef<{
    active: boolean;
    lastX: number;
    lastY: number;
    initialDistance: number | null;
    initialZoom: number;
    initialPan: { x: number; y: number };
    midpoint: { x: number; y: number };
  }>({
    active: false,
    lastX: 0,
    lastY: 0,
    initialDistance: null,
    initialZoom: 1,
    initialPan: { x: 0, y: 0 },
    midpoint: { x: 0, y: 0 },
  });

  const onTouchStart = useCallback(
    (e: React.TouchEvent<SVGSVGElement>) => {
      if (e.touches.length === 1) {
        touchStateRef.current = {
          active: true,
          lastX: e.touches[0].clientX,
          lastY: e.touches[0].clientY,
          initialDistance: null,
          initialZoom: zoom,
          initialPan: pan,
          midpoint: { x: 0, y: 0 },
        };
      } else if (e.touches.length === 2) {
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const dist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
        const rect = svgRef.current?.getBoundingClientRect();
        const midX = (t1.clientX + t2.clientX) / 2 - (rect?.left || 0);
        const midY = (t1.clientY + t2.clientY) / 2 - (rect?.top || 0);
        touchStateRef.current = {
          active: true,
          lastX: midX,
          lastY: midY,
          initialDistance: dist,
          initialZoom: zoom,
          initialPan: pan,
          midpoint: { x: midX, y: midY },
        };
      }
    },
    [zoom, pan],
  );

  const onTouchMove = useCallback((e: React.TouchEvent<SVGSVGElement>) => {
    if (!touchStateRef.current.active) return;
    if (e.touches.length === 1 && touchStateRef.current.initialDistance === null) {
      const dx = e.touches[0].clientX - touchStateRef.current.lastX;
      const dy = e.touches[0].clientY - touchStateRef.current.lastY;
      touchStateRef.current.lastX = e.touches[0].clientX;
      touchStateRef.current.lastY = e.touches[0].clientY;
      setPan((p) => ({ x: p.x + dx, y: p.y + dy }));
    } else if (e.touches.length === 2 && touchStateRef.current.initialDistance) {
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
      const scaleFactor = dist / touchStateRef.current.initialDistance;
      const newZoom = Math.max(0.02, Math.min(80, touchStateRef.current.initialZoom * scaleFactor));
      const mid = touchStateRef.current.midpoint;
      const initPan = touchStateRef.current.initialPan;
      const initZoom = touchStateRef.current.initialZoom;
      setZoom(newZoom);
      setPan({
        x: mid.x - (mid.x - initPan.x) * (newZoom / initZoom),
        y: mid.y - (mid.y - initPan.y) * (newZoom / initZoom),
      });
    }
  }, []);

  const onTouchEnd = useCallback(() => {
    touchStateRef.current.active = false;
    touchStateRef.current.initialDistance = null;
  }, []);

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === "touch") return;
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setPanning(true);
    setPanOrigin({ x: e.clientX - pan.x, y: e.clientY - pan.y });
  };
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (panning) setPan({ x: e.clientX - panOrigin.x, y: e.clientY - panOrigin.y });
  };
  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setPanning(false);
  };

  const fit = useCallback(() => {
    if (!sch || !containerRef.current) return;
    const b = getBounds(sch);
    const w = (b.x1 - b.x0) * SC, h = (b.y1 - b.y0) * SC;
    if (!w || !h) return;
    const cw = containerRef.current.clientWidth || 800;
    const ch = containerRef.current.clientHeight || 600;
    const nz = Math.min(cw / w, ch / h) * 0.92;
    setZoom(nz);
    setPan({ x: (cw - w * nz) / 2 - b.x0 * SC * nz, y: (ch - h * nz) / 2 - b.y0 * SC * nz });
  }, [sch]);

  useEffect(() => {
    if (!sch) return;
    const timer = window.setTimeout(fit, 60);
    return () => window.clearTimeout(timer);
  }, [sch, fit]);

  const cssVars: React.CSSProperties = {
    "--wire": c.wire, "--bus": c.bus, "--sym": c.sym, "--sym-fill": c.symFill,
    "--pin": c.pin, "--pin-num": c.pinNum, "--pin-name": c.pinName,
    "--junction": c.junction, "--nc": c.nc, "--label": c.label, "--text": c.text,
  } as React.CSSProperties;

  const mkBtn = (active = false): React.CSSProperties => ({
    background: active ? c.wire + "28" : "transparent",
    border: `1px solid ${c.border}`,
    color: c.text,
    borderRadius: 4,
    padding: "3px 8px",
    cursor: "pointer",
    fontSize: 11,
    fontFamily: "monospace",
    display: "flex",
    alignItems: "center",
    gap: 4,
  });

  const staticSchematicGraphics = useMemo(() => {
    if (!sch) return null;
    const bounds = getBounds(sch);
    const ox = -bounds.x0 * SC, oy = -bounds.y0 * SC;

    return (
      <g transform={`translate(${ox},${oy})`}>
        {sch.wires.map((w, i) => w.points.length > 1 && (
          <polyline
            key={`w${i}`}
            points={w.points.map((p) => `${p.x * SC},${p.y * SC}`).join(" ")}
            stroke="var(--wire)"
            strokeWidth="1.5"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
        {sch.busses.map((bus, i) => bus.points.length > 1 && (
          <polyline
            key={`bus${i}`}
            points={bus.points.map((p) => `${p.x * SC},${p.y * SC}`).join(" ")}
            stroke="var(--bus)"
            strokeWidth="3"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
        {sch.busEntries.map((be, i) => (
          <line key={`be${i}`} x1={be.x * SC} y1={be.y * SC} x2={(be.x + be.w) * SC} y2={(be.y + be.h) * SC} stroke="var(--bus)" strokeWidth="1.5" />
        ))}
        {sch.polylines.map((pl, i) => pl.points.length > 1 && (
          <polyline key={`pl${i}`} points={pl.points.map((p) => `${p.x * SC},${p.y * SC}`).join(" ")} stroke="var(--sym)" strokeWidth="1.2" fill="none" />
        ))}
        {sch.rectangles.map((r, i) => (
          <rect
            key={`rect${i}`}
            x={Math.min(r.x1, r.x2) * SC}
            y={Math.min(r.y1, r.y2) * SC}
            width={Math.abs(r.x2 - r.x1) * SC}
            height={Math.abs(r.y2 - r.y1) * SC}
            stroke="var(--sym)"
            strokeWidth="1.2"
            fill="none"
          />
        ))}
        {sch.circles.map((ci, i) => (
          <circle key={`ci${i}`} cx={ci.cx * SC} cy={ci.cy * SC} r={ci.r * SC} stroke="var(--sym)" strokeWidth="1.2" fill="none" />
        ))}
        {sch.arcs.map((a, i) => (
          <path key={`arc${i}`} d={`M${a.x1 * SC},${a.y1 * SC} Q${a.mx * SC},${a.my * SC} ${a.x2 * SC},${a.y2 * SC}`} stroke="var(--sym)" strokeWidth="1.2" fill="none" />
        ))}
        {sch.junctions.map((j, i) => (
          <circle key={`jn${i}`} cx={j.x * SC} cy={j.y * SC} r={j.r * SC} fill="var(--junction)" />
        ))}
        {sch.noConnects.map((nc, i) => {
          const s = 4;
          return (
            <g key={`nc${i}`} transform={`translate(${nc.x * SC},${nc.y * SC})`}>
              <line x1={-s} y1={-s} x2={s} y2={s} stroke="var(--nc)" strokeWidth="1.5" />
              <line x1={s} y1={-s} x2={-s} y2={s} stroke="var(--nc)" strokeWidth="1.5" />
            </g>
          );
        })}
        {sch.labels.map((l, i) => (
          <text
            key={`lbl${i}`}
            x={l.x * SC}
            y={l.y * SC}
            transform={`rotate(${-l.angle}, ${l.x * SC}, ${l.y * SC})`}
            fontSize="8"
            fill="var(--label)"
            fontFamily="monospace"
            dominantBaseline="central"
          >
            {l.text}
          </text>
        ))}
        {sch.globalLabels.map((gl, i) => {
          const tw = gl.text.length * 5.5 + 8, th = 13, pt = 6;
          const flip = gl.angle > 89 && gl.angle < 271;
          return (
            <g key={`gl${i}`} transform={`translate(${gl.x * SC},${gl.y * SC}) rotate(${-gl.angle})`}>
              <path d={`M 0,${-th / 2} L ${tw},${-th / 2} L ${tw + pt},0 L ${tw},${th / 2} L 0,${th / 2} Z`} fill={c.labelBg} stroke="var(--label)" strokeWidth="1.2" />
              <circle cx="0" cy="0" r="1.5" fill="var(--label)" />
              <text
                x={tw / 2 + 2}
                y="0"
                transform={flip ? `rotate(180, ${tw / 2 + 2}, 0)` : ""}
                fontSize="7"
                fill="var(--label)"
                fontFamily="monospace"
                textAnchor="middle"
                dominantBaseline="central"
              >
                {gl.text}
              </text>
            </g>
          );
        })}
        {sch.hierLabels.map((hl, i) => {
          const tw = hl.text.length * 5.5 + 8, th = 12, pt = 5;
          const flip = hl.angle > 89 && hl.angle < 271;
          return (
            <g key={`hl${i}`} transform={`translate(${hl.x * SC},${hl.y * SC}) rotate(${-hl.angle})`}>
              <path d={`M 0,${-th / 2} L ${tw},${-th / 2} L ${tw + pt},0 L ${tw},${th / 2} L 0,${th / 2} Z`} fill={c.labelBg} stroke="var(--bus)" strokeWidth="1.2" strokeDasharray="3,2" />
              <text
                x={tw / 2 + 2}
                y="0"
                transform={flip ? `rotate(180, ${tw / 2 + 2}, 0)` : ""}
                fontSize="7"
                fill="var(--bus)"
                fontFamily="monospace"
                textAnchor="middle"
                dominantBaseline="central"
              >
                {hl.text}
              </text>
            </g>
          );
        })}
        {sch.symbols.map((sym, i) => {
          const def = sch.libDefs[sym.libId];
          let sx = 1, sy = 1;
          if (sym.mirror === "x") sy = -1;
          if (sym.mirror === "y") sx = -1;
          sy *= -1;

          let gfxXf = `translate(${sym.x * SC},${sym.y * SC})`;
          if (sym.angle) gfxXf += ` rotate(${-sym.angle})`;
          gfxXf += ` scale(${sx}, ${sy})`;

          return (
            <g key={`sym${i}`} style={{ cursor: "crosshair" }}>
              <rect
                x={(sym.x - 2) * SC}
                y={(sym.y - 2) * SC}
                width="40"
                height="40"
                fill="transparent"
                onMouseEnter={(e) => {
                  const ref = sym.props.find((p) => p.name === "Reference")?.value || "";
                  const val = sym.props.find((p) => p.name === "Value")?.value || "";
                  setTip({ label: `${ref}  ${val}`, x: e.clientX, y: e.clientY });
                }}
                onMouseMove={(e) => setTip((t) => (t ? { ...t, x: e.clientX, y: e.clientY } : null))}
                onMouseLeave={() => setTip(null)}
              />
              <g transform={gfxXf}>
                <SymbolGraphics def={def} />
                <SymbolTextAndPins def={def} sx={sx} sy={sy} />
              </g>
            </g>
          );
        })}

        {sch.symbols.flatMap((sym, si) =>
          sym.props
            .filter((p) => !p.hidden && !IGNORED_PROPS.has(p.name))
            .map((p, pi) => {
              const rot = p.angle ? `rotate(${-p.angle}, ${p.x * SC}, ${p.y * SC})` : "";
              const isRef = p.name === "Reference";
              const color = isRef ? "var(--sym)" : "var(--text)";
              return (
                <text
                  key={`prop_${si}_${pi}`}
                  x={p.x * SC}
                  y={p.y * SC}
                  transform={rot}
                  fontSize="7"
                  fill={color}
                  fontFamily="monospace"
                  textAnchor="middle"
                  dominantBaseline="central"
                  style={{ pointerEvents: "none" }}
                >
                  {p.value}
                </text>
              );
            }),
        )}

        {sch.texts.map((t, i) => (
          <text
            key={`txt${i}`}
            x={t.x * SC}
            y={t.y * SC}
            transform={t.angle ? `rotate(${-t.angle},${t.x * SC},${t.y * SC})` : undefined}
            fontSize="8"
            fill="var(--text)"
            fontFamily="monospace"
          >
            {t.text}
          </text>
        ))}
      </g>
    );
  }, [sch, c]);

  function renderSch() {
    const gridSz = SC;
    const gx = ((pan.x % (gridSz * zoom)) + gridSz * zoom) % (gridSz * zoom);
    const gy = ((pan.y % (gridSz * zoom)) + gridSz * zoom) % (gridSz * zoom);

    return (
      <svg
        ref={svgRef}
        width="100%"
        height="100%"
        style={{ display: "block", cursor: panning ? "grabbing" : "grab", userSelect: "none", ...cssVars, touchAction: "none" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        <defs>
          <pattern id="dotgrid" width={gridSz} height={gridSz} patternUnits="userSpaceOnUse" patternTransform={`translate(${gx},${gy}) scale(${zoom})`}>
            <circle cx={gridSz / 2} cy={gridSz / 2} r="0.6" fill={c.grid} />
          </pattern>
        </defs>
        {showGrid && <rect width="100%" height="100%" fill="url(#dotgrid)" />}
        <g transform={`translate(${pan.x},${pan.y}) scale(${zoom})`}>{staticSchematicGraphics}</g>
      </svg>
    );
  }

  const stats = sch
    ? [
        { icon: "〰", label: "Wires", v: sch.wires.length },
        { icon: "⬡", label: "Components", v: sch.symbols.length },
        { icon: "⌗", label: "Labels", v: sch.labels.length + sch.globalLabels.length + sch.hierLabels.length },
        { icon: "●", label: "Junctions", v: sch.junctions.length },
      ]
    : [];

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", background: c.bg, color: c.text, fontFamily: "'JetBrains Mono','Courier New',monospace", overflow: "hidden" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 12px", background: c.panel, borderBottom: `1px solid ${c.border}`, flexShrink: 0, flexWrap: "wrap" }}>
        {fileName && (
          <span
            style={{ fontSize: 10, background: c.wire + "22", color: c.wire, padding: "2px 6px", borderRadius: 3, border: `1px solid ${c.wire}44`, maxWidth: "240px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
            title={fileName}
          >
            {fileName}
          </span>
        )}
        <div style={{ marginLeft: "auto", display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap" }}>
          {sch && (
            <>
              <button type="button" onClick={fit} style={mkBtn()}>⊞ Fit</button>
              <button type="button" onClick={() => setZoom((z) => Math.min(z * 1.25, 80))} style={mkBtn()}>＋</button>
              <span style={{ fontSize: 11, minWidth: 38, textAlign: "center", opacity: 0.6 }}>{Math.round(zoom * 100)}%</span>
              <button type="button" onClick={() => setZoom((z) => Math.max(z / 1.25, 0.02))} style={mkBtn()}>－</button>
              <button type="button" onClick={() => setShowGrid((g) => !g)} style={mkBtn(showGrid)}>⊹ Grid</button>
            </>
          )}
          {onOpenFileClick && (
            <button type="button" onClick={onOpenFileClick} style={mkBtn()}>
              <Upload size={11} />
              <span>Open</span>
            </button>
          )}
          {onDownload && sch && (
            <button type="button" onClick={onDownload} style={mkBtn()}>
              <Download size={11} />
              <span>Download</span>
            </button>
          )}
          <button type="button" onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))} style={mkBtn()}>
            {theme === "dark" ? "☀" : "☾"}
          </button>
        </div>
      </div>

      {sch && (
        <div style={{ display: "flex", background: c.border, gap: 1, flexShrink: 0, overflowX: "auto" }}>
          {stats.map((s) => (
            <div key={s.label} style={{ flex: "1 0 auto", minWidth: 70, background: c.panel, padding: "3px 8px", display: "flex", gap: 4, alignItems: "center", fontSize: 10 }}>
              <span style={{ opacity: 0.45 }}>{s.icon}</span>
              <span style={{ fontWeight: 700, color: c.wire }}>{s.v}</span>
              <span style={{ opacity: 0.4, fontSize: 9 }}>{s.label}</span>
            </div>
          ))}
        </div>
      )}

      <div ref={containerRef} style={{ flex: 1, position: "relative", overflow: "hidden" }}>
        {error ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", color: c.nc, fontSize: 12 }}>⚠ {error}</div>
        ) : sch ? (
          renderSch()
        ) : (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", opacity: 0.4, fontSize: 12 }}>Parsing schematic…</div>
        )}
        {tip && (
          <div style={{ position: "fixed", left: tip.x + 12, top: tip.y - 10, zIndex: 999, background: c.panel, border: `1px solid ${c.wire}`, color: c.wire, fontSize: 11, padding: "3px 8px", borderRadius: 4, pointerEvents: "none", fontFamily: "monospace" }}>
            {tip.label}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Route-aware standalone page wrapper ──────────────────────────────────────

export default function KiCadSchViewer(): JSX.Element {
  const [token] = useState(() => localStorage.getItem("token"));
  const [content, setContent] = useState("");
  const [fileName, setFileName] = useState("");
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const routeState = (location.state as KicadViewerLocationState | null) ?? null;

  const queryPath =
    searchParams.get("file_path") ||
    searchParams.get("path") ||
    searchParams.get("file") ||
    routeState?.filePath ||
    "";
  const requestedProfile = searchParams.get("profile") || null;
  const requestedSessionId = searchParams.get("session_id") || null;
  const routeFileName = routeState?.fileName ?? null;
  const workspaceCwd = routeState?.workspaceCwd ?? null;

  useEffect(() => {
    if (!queryPath) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    setContent("");

    void loadKicadTextFile({
      rawPath: queryPath,
      profile: requestedProfile,
      sessionId: requestedSessionId,
      workspaceCwd,
      routeFileName,
      token,
      kindLabel: "KiCad schematic",
    })
      .then((loaded) => {
        if (cancelled) return;
        setContent(loaded.content);
        setFileName(loaded.fileName);
        setError("");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to fetch schematic file");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [queryPath, requestedProfile, requestedSessionId, routeFileName, token, workspaceCwd]);

  const loadFile = useCallback((file: File | undefined) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".kicad_sch")) {
      setError("File must end with .kicad_sch");
      return;
    }
    setError("");
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = (event) => setContent(String(event.target?.result ?? ""));
    reader.readAsText(file);
  }, []);

  const handleDownload = useCallback(() => {
    if (!content) return;
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName || getKicadFileName(queryPath || "schematic.kicad_sch", "schematic.kicad_sch");
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }, [content, fileName, queryPath]);

  const fileInput = (
    <input
      ref={fileInputRef}
      type="file"
      accept=".kicad_sch"
      style={{ display: "none" }}
      onChange={(e) => {
        loadFile(e.target.files?.[0]);
        e.target.value = "";
      }}
    />
  );

  if (loading) {
    return (
      <div className="h-[calc(100dvh-5.5rem)] min-h-[36rem] flex items-center justify-center bg-slate-50 text-slate-800 rounded-xl border border-slate-200">
        {fileInput}
        <div className="text-center">
          <Loader2 className="w-12 h-12 text-sky-600 animate-spin mx-auto mb-4" />
          <p className="text-lg font-bold text-slate-900">Loading KiCad Schematic...</p>
        </div>
      </div>
    );
  }

  if (content) {
    return (
      <div className="w-full h-[calc(100dvh-5.5rem)] min-h-[36rem] overflow-hidden rounded-xl border border-slate-200">
        {fileInput}
        <KiCadSchViewerEmbed
          content={content}
          fileName={fileName}
          onOpenFileClick={() => fileInputRef.current?.click()}
          onDownload={handleDownload}
        />
      </div>
    );
  }

  const c = THEMES.light;
  return (
    <div
      className="w-full h-[calc(100dvh-5.5rem)] min-h-[36rem] rounded-xl border border-slate-200"
      style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", background: c.bg, color: c.text, fontFamily: "monospace" }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        loadFile(e.dataTransfer.files[0]);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
    >
      {fileInput}
      <div style={{ border: `2px dashed ${dragging ? c.wire : c.border}`, borderRadius: 12, padding: 48, textAlign: "center", transition: "all 0.18s", maxWidth: 480 }}>
        <div style={{ fontSize: 18, fontWeight: 700, color: c.wire, marginBottom: 12 }}>Drop your .kicad_sch file here</div>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          style={{ cursor: "pointer", fontSize: 12, color: c.wire, opacity: 0.85, background: "transparent", border: `1px solid ${c.border}`, borderRadius: 6, padding: "6px 14px" }}
        >
          Select .kicad_sch File
        </button>
        {error && <div style={{ color: c.nc, marginTop: 16, fontSize: 12 }}>⚠ {error}</div>}
      </div>
    </div>
  );
}
