export interface SchShape {
  kind: "polyline" | "circle";
  pts?: [number, number][];
  cx?: number;
  cy?: number;
  r?: number;
  fill?: string;
}

export interface SchPin {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  name: string;
  number: string;
}

export interface SchSymbol {
  ref: string;
  value: string;
  lib_id: string;
  footprint: string;
  x: number;
  y: number;
  angle: number;
  is_power: boolean;
  bbox: [number, number, number, number];
  ref_pos: [number, number];
  val_pos: [number, number];
  shapes: SchShape[];
  pins: SchPin[];
}

export interface SchWire {
  kind: "wire" | "bus";
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  length: number;
}

export interface SchLabel {
  kind: string;
  text: string;
  x: number;
  y: number;
  angle: number;
}

export interface SchematicData {
  file: string;
  name: string;
  title: string;
  bbox: [number, number, number, number];
  component_count: number;
  wire_count: number;
  symbols: SchSymbol[];
  wires: SchWire[];
  junctions: { x: number; y: number }[];
  labels: SchLabel[];
}

export interface PcbPad {
  num: string;
  type: string;
  shape: string;
  x: number;
  y: number;
  lx: number;
  ly: number;
  w: number;
  h: number;
  angle: number;
  drill: number;
  net_id: number;
  net_name: string;
}

export interface PcbFootprint {
  ref: string;
  value: string;
  footprint: string;
  layer: string;
  x: number;
  y: number;
  cx: number;
  cy: number;
  angle: number;
  width: number;
  height: number;
  bbox: [number, number, number, number];
  pads: PcbPad[];
  silk: [number, number][][];
  models: string[];
  has_3d_model: boolean;
  package_hint: string;
}

export interface PcbTrack {
  kind: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  width: number;
  layer: string;
  net_id: number;
  net_name: string;
  length: number;
}

export interface PcbVia {
  x: number;
  y: number;
  size: number;
  drill: number;
  net_id: number;
  net_name: string;
}

export interface PcbZone {
  net_id: number;
  net_name: string;
  layer: string;
  polygons: [number, number][][];
}

export interface PcbRatsnest {
  net_id: number;
  net_name: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface MissingModelSpec {
  ref: string;
  value: string;
  footprint: string;
  package_hint: string;
  x: number;
  y: number;
  angle: number;
  layer: string;
  width: number;
  height: number;
  pad_count: number;
  pads: PcbPad[];
}

export interface PcbData {
  file: string;
  name: string;
  thickness_mm: number;
  board_bbox: [number, number, number, number];
  board_size_mm: [number, number];
  edge_cuts: [number, number][][];
  net_count: number;
  footprint_count: number;
  track_count: number;
  via_count: number;
  zone_count: number;
  footprints: PcbFootprint[];
  tracks: PcbTrack[];
  vias: PcbVia[];
  zones: PcbZone[];
  ratsnest: PcbRatsnest[];
  missing_3d_models: MissingModelSpec[];
}

export interface PlotSeries {
  name: string;
  points: [number, number][];
  min: number;
  max: number;
  final: number;
}

export interface PlotData {
  kind: "series" | "image";
  title: string;
  source: string;
  x_label?: string;
  y_label?: string;
  series?: PlotSeries[];
  image_url?: string;
}

export interface Manifest {
  version: string;
  project_dir: string;
  project_name: string;
  schematic: SchematicData | null;
  pcb: PcbData | null;
  plots: PlotData[];
  assets: {
    kicad_cli_version?: string | null;
    glb?: string | null;
    glb_url?: string | null;
    hero_render_png?: string | null;
    hero_render_url?: string | null;
    schematic_svg?: string | null;
    warnings?: string[];
  };
}

export interface SceneSpec {
  id: string;
  type: "intro" | "schematic" | "plots" | "placement" | "routing" | "pcb_3d";
  duration_s: number;
  badge?: string;
  headline?: string;
  subtitle?: string;
  objective?: string;
  explanation?: string;
  narration?: string;
  caption?: string;
  specs?: string[];
  use_hero_raytrace?: boolean;
}

export interface Storyboard {
  version: string;
  width: number;
  height: number;
  fps: number;
  theme?: string;
  project_name: string;
  objective: string;
  scenes: SceneSpec[];
  audio_file?: string;
  captions_file?: string;
}

export interface CaptionCue {
  scene_id: string;
  start_s: number;
  end_s: number;
  text: string;
}

export interface CaptionsPayload {
  captions: CaptionCue[];
  total_duration_s: number;
}
