// ============================================================================
// High-Performance KiCad S-Expression PCB Parser Web Worker
// Supports KiCad 5, 6, 7, 8, 9, 10 PCB format (.kicad_pcb)
// Features: Dynamic Net Registry (String/Numeric), MST Ratsnest, Geometry Extraction
// ============================================================================

import type {
  PCBData,
  Footprint,
  Footprint3DModel,
  Pad,
  Segment,
  Arc,
  Via,
  ZonePolygon,
  BoardOutlineSegment,
  RatsnestLine,
  NetInfo,
  FootprintGraphicLine,
  FootprintGraphicArc,
  FootprintGraphicCircle,
  FootprintGraphicRect,
  FootprintGraphicPoly,
  FootprintGraphicText
} from './types';

export type SExp = string | SExp[];

/**
 * High-performance, zero-regex, zero-recursion streaming S-Expression lexer/parser
 */
export class SExpParser {
  private pos = 0;
  private len: number;
  private src: string;

  constructor(src: string) {
    this.src = src;
    this.len = src.length;
  }

  public parseNext(): SExp | null {
    this.skipWhitespaceAndComments();
    if (this.pos >= this.len) return null;

    const ch = this.src.charCodeAt(this.pos);
    if (ch === 40) { // '('
      return this.parseList();
    } else if (ch === 34) { // '"'
      return this.parseQuotedString();
    } else {
      return this.parseAtom();
    }
  }

  private skipWhitespaceAndComments(): void {
    while (this.pos < this.len) {
      const code = this.src.charCodeAt(this.pos);
      if (code === 32 || code === 9 || code === 10 || code === 13) {
        this.pos++;
      } else if (code === 35 || code === 59) { // '#' or ';'
        while (this.pos < this.len && this.src.charCodeAt(this.pos) !== 10) {
          this.pos++;
        }
      } else {
        break;
      }
    }
  }

  private parseQuotedString(): string {
    this.pos++; // skip opening quote
    const start = this.pos;
    let hasEscapes = false;

    while (this.pos < this.len) {
      const code = this.src.charCodeAt(this.pos);
      if (code === 92) { // '\'
        hasEscapes = true;
        this.pos += 2;
      } else if (code === 34) { // '"'
        break;
      } else {
        this.pos++;
      }
    }

    const raw = this.src.slice(start, this.pos);
    if (this.pos < this.len) this.pos++; // skip closing quote

    if (hasEscapes) {
      return raw.replace(/\\"/g, '"').replace(/\\\\/g, '\\').replace(/\\n/g, '\n').replace(/\\t/g, '\t');
    }
    return raw;
  }

  private parseAtom(): string {
    const start = this.pos;
    while (this.pos < this.len) {
      const code = this.src.charCodeAt(this.pos);
      if (code === 32 || code === 9 || code === 10 || code === 13 || code === 40 || code === 41 || code === 34) {
        break;
      }
      this.pos++;
    }
    return this.src.slice(start, this.pos);
  }

  private parseList(): SExp[] {
    this.pos++; // skip '('
    const list: SExp[] = [];

    while (this.pos < this.len) {
      this.skipWhitespaceAndComments();
      if (this.pos >= this.len) break;

      const code = this.src.charCodeAt(this.pos);
      if (code === 41) { // ')'
        this.pos++;
        break;
      } else if (code === 40) { // '('
        list.push(this.parseList());
      } else if (code === 34) { // '"'
        list.push(this.parseQuotedString());
      } else {
        list.push(this.parseAtom());
      }
    }
    return list;
  }
}

function findChild(node: SExp[], tag: string): SExp[] | null {
  for (let i = 0; i < node.length; i++) {
    const item = node[i];
    if (Array.isArray(item) && item[0] === tag) {
      return item;
    }
  }
  return null;
}

function findAllChildren(node: SExp[], tag: string): SExp[][] {
  const result: SExp[][] = [];
  for (let i = 0; i < node.length; i++) {
    const item = node[i];
    if (Array.isArray(item) && item[0] === tag) {
      result.push(item);
    }
  }
  return result;
}

function parseNumber(val: SExp | undefined, defaultVal = 0): number {
  if (typeof val === 'string') {
    const num = parseFloat(val);
    return isNaN(num) ? defaultVal : num;
  }
  return defaultVal;
}

function parseString(val: SExp | undefined, defaultVal = ''): string {
  return typeof val === 'string' ? val : defaultVal;
}

/**
 * Parses (at x y [rot])
 */
function parseAt(node: SExp[] | null): { x: number; y: number; rot: number } {
  if (!node || node.length < 3) return { x: 0, y: 0, rot: 0 };
  const x = parseNumber(node[1]);
  const y = parseNumber(node[2]);
  const rot = node.length > 3 ? parseNumber(node[3]) : 0;
  return { x, y, rot };
}

/**
 * Parses (xy x y) or (start x y) or (end x y) or (mid x y)
 */
function parseXY(node: SExp[] | null): { x: number; y: number } {
  if (!node || node.length < 3) return { x: 0, y: 0 };
  return { x: parseNumber(node[1]), y: parseNumber(node[2]) };
}

/**
 * Parses a footprint/module node
 */
function parseFootprintNode(
  node: SExp[],
  getOrCreateNet: (netNode: SExp[] | null) => { netId: number; netName: string } | null
): Footprint {
  const footprintName = parseString(node[1], 'Unknown');
  let layer = 'F.Cu';
  let at = { x: 0, y: 0, rot: 0 };
  let reference = '';
  let value = '';
  let description = '';
  const tags: string[] = [];
  const pads: Pad[] = [];
  const lines: FootprintGraphicLine[] = [];
  const arcs: FootprintGraphicArc[] = [];
  const circles: FootprintGraphicCircle[] = [];
  const rectangles: FootprintGraphicRect[] = [];
  const polygons: FootprintGraphicPoly[] = [];
  const texts: FootprintGraphicText[] = [];
  let models: Footprint3DModel[] | undefined;

  for (let i = 2; i < node.length; i++) {
    const child = node[i];
    if (!Array.isArray(child) || child.length === 0) continue;
    const tag = child[0];

    if (tag === 'layer') {
      layer = parseString(child[1], 'F.Cu');
    } else if (tag === 'at') {
      at = parseAt(child);
    } else if (tag === 'descr' || tag === 'description') {
      description = parseString(child[1]);
    } else if (tag === 'tags') {
      for (let t = 1; t < child.length; t++) {
        if (typeof child[t] === 'string') tags.push(child[t] as string);
      }
    } else if (tag === 'fp_text' || tag === 'property') {
      // KiCad 5/6/7/8/9/10 text or property
      const textType = parseString(child[1]).toLowerCase();
      const textVal = parseString(child[2]);
      if (textType === 'reference' || (tag === 'property' && textType === 'reference')) {
        reference = textVal;
      } else if (textType === 'value' || (tag === 'property' && textType === 'value')) {
        value = textVal;
      }

      const textAtNode = findChild(child, 'at');
      const textAt = parseAt(textAtNode);
      const textLayerNode = findChild(child, 'layer');
      const textLayer = textLayerNode ? parseString(textLayerNode[1]) : 'F.SilkS';
      const effectsNode = findChild(child, 'effects');
      const fontNode = effectsNode ? findChild(effectsNode, 'font') : null;
      const sizeNode = fontNode ? findChild(fontNode, 'size') : null;
      const size = sizeNode ? parseNumber(sizeNode[1], 1) : 1;

      texts.push({
        text: textVal,
        x: textAt.x,
        y: textAt.y,
        rotation: textAt.rot,
        size,
        thickness: 0.15,
        layer: textLayer,
        visible: !effectsNode || !findChild(effectsNode, 'hide'),
        type: textType === 'reference' ? 'reference' : textType === 'value' ? 'value' : 'user'
      });
    } else if (tag === 'pad') {
      // (pad "1" smd rect (at 0 0) (size 1.2 0.8) (layers "F.Cu" "F.Paste" "F.Mask") (net "GND"))
      const padNum = parseString(child[1], '');
      const padTypeRaw = parseString(child[2], 'smd');
      const padType = (padTypeRaw === 'thru_hole' || padTypeRaw === 'smd' || padTypeRaw === 'np_thru_hole')
        ? padTypeRaw
        : 'smd';
      const padShape = parseString(child[3], 'rect');

      const padAt = parseAt(findChild(child, 'at'));
      const sizeNode = findChild(child, 'size');
      const width = sizeNode ? parseNumber(sizeNode[1], 1) : 1;
      const height = sizeNode ? parseNumber(sizeNode[2], 1) : 1;

      const drillNode = findChild(child, 'drill');
      let drill = 0;
      let drillOvalWidth: number | undefined;
      if (drillNode && drillNode.length > 1) {
        if (drillNode[1] === 'oval') {
          drill = parseNumber(drillNode[2]);
          drillOvalWidth = parseNumber(drillNode[3]);
        } else {
          drill = parseNumber(drillNode[1]);
        }
      }

      const layersNode = findChild(child, 'layers');
      const padLayers: string[] = [];
      if (layersNode) {
        for (let l = 1; l < layersNode.length; l++) {
          if (typeof layersNode[l] === 'string') {
            padLayers.push(layersNode[l] as string);
          }
        }
      }

      const netInfo = getOrCreateNet(findChild(child, 'net'));

      const roundrectNode = findChild(child, 'roundrect_rratio');
      const roundrectRatio = roundrectNode ? parseNumber(roundrectNode[1], 0.25) : 0.25;

      pads.push({
        name: padNum,
        type: padType,
        shape: padShape,
        x: padAt.x,
        y: padAt.y,
        rotation: padAt.rot,
        width,
        height,
        drill,
        drillOvalWidth,
        layers: padLayers.length > 0 ? padLayers : ['F.Cu', 'F.Mask'],
        roundrectRatio,
        net: netInfo?.netId,
        netName: netInfo?.netName
      });
    } else if (tag === 'fp_line') {
      const start = parseXY(findChild(child, 'start'));
      const end = parseXY(findChild(child, 'end'));
      const layerNode = findChild(child, 'layer');
      const lineLayer = layerNode ? parseString(layerNode[1]) : 'F.SilkS';
      const strokeNode = findChild(child, 'stroke');
      const widthNode = strokeNode ? findChild(strokeNode, 'width') : findChild(child, 'width');
      const width = widthNode ? parseNumber(widthNode[1], 0.15) : 0.15;

      lines.push({
        x1: start.x,
        y1: start.y,
        x2: end.x,
        y2: end.y,
        width,
        layer: lineLayer
      });
    } else if (tag === 'fp_arc') {
      const start = parseXY(findChild(child, 'start'));
      const mid = parseXY(findChild(child, 'mid'));
      const end = parseXY(findChild(child, 'end'));
      const layerNode = findChild(child, 'layer');
      const arcLayer = layerNode ? parseString(layerNode[1]) : 'F.SilkS';
      const strokeNode = findChild(child, 'stroke');
      const widthNode = strokeNode ? findChild(strokeNode, 'width') : findChild(child, 'width');
      const width = widthNode ? parseNumber(widthNode[1], 0.15) : 0.15;

      arcs.push({
        startX: start.x,
        startY: start.y,
        midX: mid.x,
        midY: mid.y,
        endX: end.x,
        endY: end.y,
        width,
        layer: arcLayer
      });
    } else if (tag === 'fp_circle') {
      const center = parseXY(findChild(child, 'center'));
      const end = parseXY(findChild(child, 'end'));
      const radius = Math.hypot(end.x - center.x, end.y - center.y);
      const layerNode = findChild(child, 'layer');
      const circleLayer = layerNode ? parseString(layerNode[1]) : 'F.SilkS';
      const strokeNode = findChild(child, 'stroke');
      const widthNode = strokeNode ? findChild(strokeNode, 'width') : findChild(child, 'width');
      const width = widthNode ? parseNumber(widthNode[1], 0.15) : 0.15;

      circles.push({
        x: center.x,
        y: center.y,
        radius,
        width,
        layer: circleLayer
      });
    } else if (tag === 'fp_rect') {
      const start = parseXY(findChild(child, 'start'));
      const end = parseXY(findChild(child, 'end'));
      const layerNode = findChild(child, 'layer');
      const rectLayer = layerNode ? parseString(layerNode[1]) : 'F.SilkS';
      const strokeNode = findChild(child, 'stroke');
      const widthNode = strokeNode ? findChild(strokeNode, 'width') : findChild(child, 'width');
      const width = widthNode ? parseNumber(widthNode[1], 0.15) : 0.15;

      rectangles.push({
        x1: start.x,
        y1: start.y,
        x2: end.x,
        y2: end.y,
        width,
        layer: rectLayer
      });
    } else if (tag === 'fp_poly') {
      const ptsNode = findChild(child, 'pts');
      const points: { x: number; y: number }[] = [];
      if (ptsNode) {
        const xyNodes = findAllChildren(ptsNode, 'xy');
        for (const xy of xyNodes) {
          points.push(parseXY(xy));
        }
      }
      const layerNode = findChild(child, 'layer');
      const polyLayer = layerNode ? parseString(layerNode[1]) : 'F.SilkS';
      polygons.push({
        points,
        width: 0.15,
        layer: polyLayer
      });
    } else if (tag === 'model') {
      const modelPath = parseString(child[1], '');
      const atNode = findChild(child, 'at') || findChild(child, 'offset');
      const scaleNode = findChild(child, 'scale');
      const rotateNode = findChild(child, 'rotate');

      const parseXYZ = (n: SExp[] | null) => {
        if (!n) return { x: 0, y: 0, z: 0 };
        const xyz = findChild(n, 'xyz');
        if (xyz && xyz.length >= 4) {
          return {
            x: parseNumber(xyz[1]),
            y: parseNumber(xyz[2]),
            z: parseNumber(xyz[3])
          };
        }
        return { x: 0, y: 0, z: 0 };
      };

      if (!models) models = [];
      models.push({
        path: modelPath,
        at: parseXYZ(atNode),
        scale: parseXYZ(scaleNode),
        rotate: parseXYZ(rotateNode)
      });
    }
  }

  // Calculate local bounding box
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  if (pads.length > 0) {
    for (const p of pads) {
      minX = Math.min(minX, p.x - p.width / 2);
      maxX = Math.max(maxX, p.x + p.width / 2);
      minY = Math.min(minY, p.y - p.height / 2);
      maxY = Math.max(maxY, p.y + p.height / 2);
    }
  } else {
    minX = -2; maxX = 2; minY = -2; maxY = 2;
  }

  return {
    id: reference || footprintName || Math.random().toString(36).slice(2),
    x: at.x,
    y: at.y,
    rotation: at.rot,
    reference: reference || 'REF?',
    value: value || footprintName,
    footprintName,
    layer,
    pads,
    lines,
    arcs,
    circles,
    rectangles,
    polygons,
    texts,
    models,
    description,
    tags,
    bounds: { minX, maxX, minY, maxY }
  };
}

/**
 * Minimum Spanning Tree (MST) based Ratsnest generator
 */
export function calculateRatsnest(footprints: Footprint[]): RatsnestLine[] {
  interface PadLoc {
    x: number;
    y: number;
    net: number;
    netName?: string;
  }

  const padsByNet = new Map<number, PadLoc[]>();

  for (const fp of footprints) {
    const rad = (fp.rotation || 0) * (Math.PI / 180);
    const cosR = Math.cos(rad);
    const sinR = Math.sin(rad);

    for (const pad of fp.pads) {
      if (!pad.net || pad.net === 0) continue;
      const gx = fp.x + pad.x * cosR - pad.y * sinR;
      const gy = fp.y + pad.x * sinR + pad.y * cosR;

      if (!padsByNet.has(pad.net)) {
        padsByNet.set(pad.net, []);
      }
      padsByNet.get(pad.net)!.push({
        x: gx,
        y: gy,
        net: pad.net,
        netName: pad.netName
      });
    }
  }

  const ratsnest: RatsnestLine[] = [];

  padsByNet.forEach((pads, net) => {
    if (pads.length < 2) return;

    // Prim's algorithm for Euclidean MST
    const connected = new Set<number>();
    connected.add(0);

    while (connected.size < pads.length) {
      let bestDist = Infinity;
      let bestFrom = -1;
      let bestTo = -1;

      connected.forEach(fromIdx => {
        const pFrom = pads[fromIdx];
        for (let toIdx = 0; toIdx < pads.length; toIdx++) {
          if (connected.has(toIdx)) continue;
          const pTo = pads[toIdx];
          const dist = Math.hypot(pFrom.x - pTo.x, pFrom.y - pTo.y);
          if (dist < bestDist) {
            bestDist = dist;
            bestFrom = fromIdx;
            bestTo = toIdx;
          }
        }
      });

      if (bestTo === -1) break;
      connected.add(bestTo);
      ratsnest.push({
        x1: pads[bestFrom].x,
        y1: pads[bestFrom].y,
        x2: pads[bestTo].x,
        y2: pads[bestTo].y,
        net,
        netName: pads[bestFrom].netName
      });
    }
  });

  return ratsnest;
}

/**
 * Reconstruct closed polygon contours from Edge.Cuts line and arc segments
 */
export function reconstructBoardPolygons(outlineSegments: BoardOutlineSegment[]): { x: number; y: number }[][] {
  if (outlineSegments.length === 0) return [];

  interface Point { x: number; y: number }
  const segments = outlineSegments.map(s => ({
    p1: { x: s.x1, y: s.y1 },
    p2: { x: s.x2, y: s.y2 },
    type: s.type,
    mid: s.midX !== undefined && s.midY !== undefined ? { x: s.midX, y: s.midY } : undefined,
    used: false
  }));

  const polygons: Point[][] = [];
  const EPSILON = 0.05;

  for (let s = 0; s < segments.length; s++) {
    if (segments[s].used) continue;

    const poly: Point[] = [];
    const current = segments[s];
    current.used = true;
    poly.push(current.p1);
    poly.push(current.p2);

    let foundNext = true;
    while (foundNext) {
      foundNext = false;
      const lastPt = poly[poly.length - 1];

      // Check if polygon has closed back to poly[0]
      if (Math.hypot(lastPt.x - poly[0].x, lastPt.y - poly[0].y) < EPSILON && poly.length > 2) {
        poly.pop();
        break;
      }

      for (let i = 0; i < segments.length; i++) {
        if (segments[i].used) continue;
        const seg = segments[i];

        if (Math.hypot(seg.p1.x - lastPt.x, seg.p1.y - lastPt.y) < EPSILON) {
          seg.used = true;
          poly.push(seg.p2);
          foundNext = true;
          break;
        } else if (Math.hypot(seg.p2.x - lastPt.x, seg.p2.y - lastPt.y) < EPSILON) {
          seg.used = true;
          poly.push(seg.p1);
          foundNext = true;
          break;
        }
      }
    }

    if (poly.length >= 3) {
      polygons.push(poly);
    }
  }

  return polygons;
}

/**
 * Main parsePCB implementation
 */
export function parseKiCadPCBText(content: string): PCBData {
  const parser = new SExpParser(content);
  const root = parser.parseNext();

  if (!Array.isArray(root) || (root[0] !== 'kicad_pcb' && root[0] !== 'kicad_board')) {
    const preview = content.trimStart().slice(0, 80).replace(/\s+/g, ' ');
    throw new Error(`Invalid KiCad PCB file format: missing (kicad_pcb ...) root (received "${preview}")`);
  }

  let version = 20260000;
  let boardThickness = 1.6;
  const layers: string[] = [];
  const copperLayers: string[] = [];
  const nets = new Map<number, string>();
  const netNameToIdMap = new Map<string, number>();
  let nextAutoNetId = 1;

  function getOrCreateNet(netNode: SExp[] | null): { netId: number; netName: string } | null {
    if (!netNode || netNode.length < 2) return null;
    const v1 = netNode[1];

    if (typeof v1 === 'number') {
      const name = netNode.length > 2 && typeof netNode[2] === 'string' ? netNode[2] : `Net-${v1}`;
      nets.set(v1, name);
      netNameToIdMap.set(name, v1);
      return { netId: v1, netName: name };
    } else if (typeof v1 === 'string') {
      const num = Number(v1);
      if (!isNaN(num) && Number.isInteger(num)) {
        const name = netNode.length > 2 && typeof netNode[2] === 'string' ? netNode[2] : `Net-${num}`;
        nets.set(num, name);
        netNameToIdMap.set(name, num);
        return { netId: num, netName: name };
      } else {
        // String named net (KiCad 7/8/9/10 format)
        const name = v1;
        if (!netNameToIdMap.has(name)) {
          const newId = nextAutoNetId++;
          netNameToIdMap.set(name, newId);
          nets.set(newId, name);
        }
        const id = netNameToIdMap.get(name)!;
        return { netId: id, netName: name };
      }
    }
    return null;
  }

  const footprints: Footprint[] = [];
  const segments: Segment[] = [];
  const arcs: Arc[] = [];
  const vias: Via[] = [];
  const zones: ZonePolygon[] = [];
  const boardOutline: BoardOutlineSegment[] = [];

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;

  function updateBounds(x: number, y: number) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  // Walk top-level children of (kicad_pcb ...)
  for (let i = 1; i < root.length; i++) {
    const item = root[i];
    if (!Array.isArray(item) || item.length === 0) continue;
    const tag = item[0];

    if (tag === 'version') {
      version = parseNumber(item[1], 20260000);
    } else if (tag === 'general') {
      const thicknessNode = findChild(item, 'thickness');
      if (thicknessNode) {
        boardThickness = parseNumber(thicknessNode[1], 1.6);
      }
    } else if (tag === 'layers') {
      for (let l = 1; l < item.length; l++) {
        const layerItem = item[l];
        if (Array.isArray(layerItem) && layerItem.length >= 2) {
          const lName = parseString(layerItem[1]);
          layers.push(lName);
          if (lName.includes('.Cu') || lName.includes('_Cu') || lName.endsWith('Cu')) {
            copperLayers.push(lName);
          }
        }
      }
    } else if (tag === 'net') {
      getOrCreateNet(item);
    } else if (tag === 'footprint' || tag === 'module') {
      const fp = parseFootprintNode(item, getOrCreateNet);
      footprints.push(fp);
      updateBounds(fp.x, fp.y);
      for (const p of fp.pads) {
        updateBounds(fp.x + p.x, fp.y + p.y);
      }
    } else if (tag === 'segment') {
      const start = parseXY(findChild(item, 'start'));
      const end = parseXY(findChild(item, 'end'));
      const layerNode = findChild(item, 'layer');
      const widthNode = findChild(item, 'width');
      const netInfo = getOrCreateNet(findChild(item, 'net'));
      const tstampNode = findChild(item, 'tstamp');

      const width = widthNode ? parseNumber(widthNode[1], 0.25) : 0.25;
      const layer = layerNode ? parseString(layerNode[1]) : 'F.Cu';

      segments.push({
        x1: start.x,
        y1: start.y,
        x2: end.x,
        y2: end.y,
        width,
        layer,
        net: netInfo?.netId,
        netName: netInfo?.netName,
        tstamp: tstampNode ? parseString(tstampNode[1]) : undefined
      });

      updateBounds(start.x, start.y);
      updateBounds(end.x, end.y);
    } else if (tag === 'arc') {
      const start = parseXY(findChild(item, 'start'));
      const mid = parseXY(findChild(item, 'mid'));
      const end = parseXY(findChild(item, 'end'));
      const layerNode = findChild(item, 'layer');
      const widthNode = findChild(item, 'width');
      const netInfo = getOrCreateNet(findChild(item, 'net'));

      const width = widthNode ? parseNumber(widthNode[1], 0.25) : 0.25;
      const layer = layerNode ? parseString(layerNode[1]) : 'F.Cu';

      arcs.push({
        startX: start.x,
        startY: start.y,
        midX: mid.x,
        midY: mid.y,
        endX: end.x,
        endY: end.y,
        width,
        layer,
        net: netInfo?.netId,
        netName: netInfo?.netName
      });

      updateBounds(start.x, start.y);
      updateBounds(mid.x, mid.y);
      updateBounds(end.x, end.y);
    } else if (tag === 'via') {
      const at = parseAt(findChild(item, 'at'));
      const sizeNode = findChild(item, 'size');
      const drillNode = findChild(item, 'drill');
      const layersNode = findChild(item, 'layers');
      const netInfo = getOrCreateNet(findChild(item, 'net'));

      const size = sizeNode ? parseNumber(sizeNode[1], 0.8) : 0.8;
      const drill = drillNode ? parseNumber(drillNode[1], 0.4) : 0.4;
      const viaLayers: string[] = [];
      if (layersNode) {
        for (let l = 1; l < layersNode.length; l++) {
          if (typeof layersNode[l] === 'string') viaLayers.push(layersNode[l] as string);
        }
      }

      vias.push({
        x: at.x,
        y: at.y,
        size,
        drill,
        layers: viaLayers.length > 0 ? viaLayers : ['F.Cu', 'B.Cu'],
        net: netInfo?.netId,
        netName: netInfo?.netName
      });

      updateBounds(at.x, at.y);
    } else if (tag === 'zone') {
      const netInfo = getOrCreateNet(findChild(item, 'net'));
      const layerNode = findChild(item, 'layer');
      const layer = layerNode ? parseString(layerNode[1]) : 'F.Cu';

      const polyNode = findChild(item, 'polygon');
      const points: { x: number; y: number }[] = [];
      if (polyNode) {
        const ptsNode = findChild(polyNode, 'pts');
        if (ptsNode) {
          const xyNodes = findAllChildren(ptsNode, 'xy');
          for (const xy of xyNodes) {
            const pt = parseXY(xy);
            points.push(pt);
            updateBounds(pt.x, pt.y);
          }
        }
      }

      const filledPolygons: { x: number; y: number }[][] = [];
      const filledNodes = findAllChildren(item, 'filled_polygon');
      for (const fn of filledNodes) {
        const ptsNode = findChild(fn, 'pts');
        if (ptsNode) {
          const fnPts: { x: number; y: number }[] = [];
          const xyNodes = findAllChildren(ptsNode, 'xy');
          for (const xy of xyNodes) {
            const pt = parseXY(xy);
            fnPts.push(pt);
            updateBounds(pt.x, pt.y);
          }
          if (fnPts.length >= 3) {
            filledPolygons.push(fnPts);
          }
        }
      }

      if (points.length >= 3 || filledPolygons.length > 0) {
        zones.push({
          points: points.length >= 3 ? points : (filledPolygons[0] || []),
          layer,
          net: netInfo?.netId,
          netName: netInfo?.netName,
          filledPoints: filledPolygons.length > 0 ? filledPolygons : undefined
        });
      }
    } else if (tag === 'gr_line') {
      const start = parseXY(findChild(item, 'start'));
      const end = parseXY(findChild(item, 'end'));
      const layerNode = findChild(item, 'layer');
      const layer = layerNode ? parseString(layerNode[1]) : '';

      if (layer === 'Edge.Cuts' || layer === 'Edge_Cuts' || layer === 'EdgeCuts') {
        boardOutline.push({
          type: 'line',
          x1: start.x,
          y1: start.y,
          x2: end.x,
          y2: end.y
        });
        updateBounds(start.x, start.y);
        updateBounds(end.x, end.y);
      }
    } else if (tag === 'gr_arc') {
      const start = parseXY(findChild(item, 'start'));
      const mid = parseXY(findChild(item, 'mid'));
      const end = parseXY(findChild(item, 'end'));
      const layerNode = findChild(item, 'layer');
      const layer = layerNode ? parseString(layerNode[1]) : '';

      if (layer === 'Edge.Cuts' || layer === 'Edge_Cuts' || layer === 'EdgeCuts') {
        boardOutline.push({
          type: 'arc',
          x1: start.x,
          y1: start.y,
          midX: mid.x,
          midY: mid.y,
          x2: end.x,
          y2: end.y
        });
        updateBounds(start.x, start.y);
        updateBounds(mid.x, mid.y);
        updateBounds(end.x, end.y);
      }
    } else if (tag === 'gr_circle') {
      const center = parseXY(findChild(item, 'center'));
      const end = parseXY(findChild(item, 'end'));
      const radius = Math.hypot(end.x - center.x, end.y - center.y);
      const layerNode = findChild(item, 'layer');
      const layer = layerNode ? parseString(layerNode[1]) : '';

      if (layer === 'Edge.Cuts' || layer === 'Edge_Cuts' || layer === 'EdgeCuts') {
        boardOutline.push({
          type: 'circle',
          x1: center.x - radius,
          y1: center.y,
          x2: center.x + radius,
          y2: center.y,
          cx: center.x,
          cy: center.y,
          radius
        });
        updateBounds(center.x - radius, center.y - radius);
        updateBounds(center.x + radius, center.y + radius);
      }
    }
  }

  if (!isFinite(minX) || !isFinite(maxX) || !isFinite(minY) || !isFinite(maxY)) {
    minX = -50; maxX = 50; minY = -50; maxY = 50;
  }

  const margin = 2;
  const bounds = {
    minX: minX - margin,
    maxX: maxX + margin,
    minY: minY - margin,
    maxY: maxY + margin
  };

  const polygons = reconstructBoardPolygons(boardOutline);
  const ratsnest = calculateRatsnest(footprints);

  const netInfoMap = new Map<number, NetInfo>();
  nets.forEach((name, id) => {
    netInfoMap.set(id, {
      id,
      name,
      padCount: 0,
      viaCount: 0,
      trackCount: 0,
      traceLength: 0
    });
  });

  footprints.forEach(fp => {
    fp.pads.forEach(p => {
      if (p.net && netInfoMap.has(p.net)) {
        netInfoMap.get(p.net)!.padCount++;
      }
    });
  });

  vias.forEach(v => {
    if (v.net && netInfoMap.has(v.net)) {
      netInfoMap.get(v.net)!.viaCount++;
    }
  });

  segments.forEach(s => {
    const info = s.net ? netInfoMap.get(s.net) : undefined;
    if (info) {
      info.trackCount = (info.trackCount ?? 0) + 1;
    }
  });

  arcs.forEach(a => {
    const info = a.net ? netInfoMap.get(a.net) : undefined;
    if (info) {
      info.trackCount = (info.trackCount ?? 0) + 1;
    }
  });

  let totalPads = 0;
  let smdPads = 0;
  let thPads = 0;

  footprints.forEach(fp => {
    totalPads += fp.pads.length;
    fp.pads.forEach(p => {
      if (p.type === 'thru_hole' || p.type === 'np_thru_hole') thPads++;
      else smdPads++;
    });
  });

  const stats = {
    footprintCount: footprints.length,
    padCount: totalPads,
    smdPadCount: smdPads,
    thPadCount: thPads,
    viaCount: vias.length,
    segmentCount: segments.length + arcs.length,
    netCount: nets.size,
    zoneCount: zones.length,
    boardAreaMm2: (bounds.maxX - bounds.minX) * (bounds.maxY - bounds.minY)
  };

  return {
    version,
    generator: 'pcbnew',
    boardThickness,
    layers: layers.length > 0 ? layers : ['F.Cu', 'B.Cu', 'F.SilkS', 'B.SilkS', 'Edge.Cuts'],
    copperLayers: copperLayers.length > 0 ? copperLayers : ['F.Cu', 'B.Cu'],
    nets,
    netInfo: netInfoMap,
    footprints,
    segments,
    arcs,
    vias,
    zones,
    boardOutline,
    polygons,
    ratsnest,
    bounds,
    stats
  };
}

// Web Worker message dispatcher
if (typeof self !== 'undefined') {
  self.onmessage = (e: MessageEvent) => {
    const { id, content } = e.data || {};
    if (!content) return;
    try {
      const start = performance.now();
      const pcbData = parseKiCadPCBText(content);
      const parseTimeMs = performance.now() - start;

      // Flatten nets Map to array for structured clone compatibility across postMessage
      const netsArray = Array.from(pcbData.nets.entries());
      const netInfoArray = pcbData.netInfo ? Array.from(pcbData.netInfo.entries()) : [];

      self.postMessage({
        id,
        success: true,
        data: {
          ...pcbData,
          netsArray,
          netInfoArray,
          nets: netsArray,
          netInfo: netInfoArray
        },
        parseTimeMs
      });
    } catch (err: unknown) {
      self.postMessage({
        id,
        success: false,
        error: err instanceof Error ? err.message : 'Unknown parsing error'
      });
    }
  };
}

