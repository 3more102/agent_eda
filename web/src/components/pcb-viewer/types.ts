// ============================================================================
// Ultra-High-Performance KiCad 2D/3D PCB Engine - Types & Definitions
// ============================================================================

export type SolderMaskColor = 'green' | 'blue' | 'red' | 'black' | 'white' | 'purple' | 'yellow';
export type SurfaceFinish = 'enig' | 'hasl' | 'bare' | 'osp' | 'silver';
export type ViewMode = '2d' | '3d';
export type ActiveTool = 'select' | 'measure' | 'pan';
export type CameraPreset = 'top' | 'bottom' | 'iso' | 'front' | 'right';
export type ThemeMode = 'light' | 'dark';

export interface Pad {
  name: string;
  type: 'thru_hole' | 'smd' | 'np_thru_hole' | 'connect';
  shape: 'rect' | 'roundrect' | 'circle' | 'oval' | 'trapezoid' | 'custom' | string;
  x: number;
  y: number;
  rotation: number;
  width: number;
  height: number;
  drill: number;
  drillOvalWidth?: number;
  layers: string[];
  roundrectRatio?: number;
  net?: number;
  netName?: string;
  pinFunction?: string;
}

export interface FootprintGraphicLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  layer: string;
}

export interface FootprintGraphicArc {
  cx?: number;
  cy?: number;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  midX: number;
  midY: number;
  width: number;
  layer: string;
}

export interface FootprintGraphicCircle {
  x: number;
  y: number;
  radius: number;
  width: number;
  layer: string;
  fill?: boolean;
}

export interface FootprintGraphicRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  layer: string;
  fill?: boolean;
}

export interface FootprintGraphicPoly {
  points: { x: number; y: number }[];
  width: number;
  layer: string;
  fill?: boolean;
}

export interface FootprintGraphicText {
  text: string;
  x: number;
  y: number;
  rotation: number;
  size: number;
  thickness: number;
  layer: string;
  visible: boolean;
  type: 'reference' | 'value' | 'user';
}

export interface Footprint3DModel {
  path: string;
  at: { x: number; y: number; z: number };
  scale: { x: number; y: number; z: number };
  rotate: { x: number; y: number; z: number };
}

export interface Footprint {
  id: string;
  x: number;
  y: number;
  rotation: number;
  reference: string;
  value: string;
  footprintName: string;
  layer: string; // 'F.Cu', 'B.Cu', etc.
  pads: Pad[];
  lines: FootprintGraphicLine[];
  arcs: FootprintGraphicArc[];
  circles: FootprintGraphicCircle[];
  rectangles: FootprintGraphicRect[];
  polygons: FootprintGraphicPoly[];
  texts: FootprintGraphicText[];
  models?: Footprint3DModel[];
  description?: string;
  tags?: string[];
  bounds?: { minX: number; maxX: number; minY: number; maxY: number };
}

export interface Segment {
  id?: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  layer: string;
  net?: number;
  netName?: string;
  tstamp?: string;
}

export interface Arc {
  id?: string;
  startX: number;
  startY: number;
  midX: number;
  midY: number;
  endX: number;
  endY: number;
  width: number;
  layer: string;
  net?: number;
  netName?: string;
  tstamp?: string;
}

export interface Via {
  id?: string;
  x: number;
  y: number;
  size: number;
  drill: number;
  layers: string[];
  net?: number;
  netName?: string;
  type?: 'thru_hole' | 'blind' | 'micro';
  tstamp?: string;
}

export interface ZonePolygon {
  id?: string;
  points: { x: number; y: number }[];
  layer: string;
  net?: number;
  netName?: string;
  filledPoints?: { x: number; y: number }[][];
  hatchStyle?: string;
  minThickness?: number;
}

export interface BoardOutlineSegment {
  type: 'line' | 'arc' | 'circle';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  midX?: number;
  midY?: number;
  cx?: number;
  cy?: number;
  radius?: number;
}

export interface RatsnestLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  net: number;
  netName?: string;
}

export interface NetInfo {
  id: number;
  name: string;
  padCount: number;
  viaCount: number;
  trackCount?: number;
  traceLength: number;
  color?: string;
}

export interface PCBStats {
  footprintCount: number;
  padCount: number;
  smdPadCount: number;
  thPadCount: number;
  viaCount: number;
  segmentCount: number;
  netCount: number;
  zoneCount: number;
  boardAreaMm2: number;
}

export interface PCBData {
  version?: number;
  generator?: string;
  general?: {
    thickness?: number;
    drawings?: number;
    tracks?: number;
    zones?: number;
    modules?: number;
    nets?: number;
  };
  footprints: Footprint[];
  segments: Segment[];
  arcs: Arc[];
  vias: Via[];
  zones: ZonePolygon[];
  boardThickness: number;
  boardOutline: BoardOutlineSegment[];
  polygons: { x: number; y: number }[][];
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
  layers: string[];
  copperLayers: string[];
  ratsnest: RatsnestLine[];
  nets: Map<number, string>;
  netInfo?: Map<number, NetInfo>;
  netInfoMap?: Map<number, NetInfo>;
  stats?: PCBStats;
}

export interface VisibilityState {
  board: boolean;
  components: boolean;
  pads: boolean;
  traces: boolean;
  vias: boolean;
  labels: boolean;
  silkscreen: boolean;
  copperZones: boolean;
  topCopper: boolean;
  bottomCopper: boolean;
  innerCopper: boolean;
  ratsnest: boolean;
  solderMask: boolean;
}

export interface MeasurementPoint {
  x: number;
  y: number;
  z?: number;
  screenX?: number;
  screenY?: number;
  worldX?: number;
  worldY?: number;
  snapLabel?: string;
  snapType?: 'pad' | 'via' | 'component' | 'board' | 'free';
}

export interface MeasurementResult {
  p1?: MeasurementPoint;
  p2?: MeasurementPoint;
  start?: MeasurementPoint;
  end?: MeasurementPoint;
  distanceMm: number;
  distanceMils: number;
  distanceIn?: number;
  dxMm: number;
  dyMm: number;
  dzMm?: number;
  dxMils: number;
  dyMils: number;
  dzMils?: number;
  angleDeg?: number;
}

export interface InspectionState {
  hoveredNet: number | null;
  hoveredNetName: string | null;
  selectedNet: number | null;
  selectedNetName: string | null;
  selectedComponent: Footprint | null;
  hoveredComponent: Footprint | null;
  activeTool: ActiveTool;
  measurePoints: MeasurementPoint[];
  solderMaskColor: SolderMaskColor;
  surfaceFinish: SurfaceFinish;
  show3DComponents: boolean;
  cameraPreset: CameraPreset;
}

export interface IndexedPad extends Pad {
  globalX: number;
  globalY: number;
  footprintRef: string;
}

export interface SpatialBBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  type: 'footprint' | 'pad' | 'segment' | 'arc' | 'via' | 'zone';
  data: Footprint | IndexedPad | Segment | Arc | Via | ZonePolygon;
  net?: number;
}
