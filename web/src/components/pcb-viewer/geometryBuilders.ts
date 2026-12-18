import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type {
  PCBData,
  Footprint,
  SurfaceFinish,
  SolderMaskColor
} from './types';
import { MaterialCache, PALETTE_3D } from './materials';
import { buildMeshBVH, disposeMeshBVH } from './spatialIndex';

export interface BuiltPCBScene {
  rootGroup: THREE.Group;
  layers: {
    board: THREE.Group;
    topCopper: THREE.Group;
    bottomCopper: THREE.Group;
    innerCopper: THREE.Group;
    pads: THREE.Group;
    vias: THREE.Group;
    silkscreen: THREE.Group;
    copperZones: THREE.Group;
    components: THREE.Group;
    ratsnest: THREE.Group;
    labels: THREE.Group;
  };
  interactableMeshes: THREE.Mesh[];
  netMeshMap: Map<number, THREE.Mesh[]>;
  footprintMeshMap: Map<string, THREE.Object3D>;
  dispose: () => void;
}

function sampleArc(
  x1: number, y1: number,
  mx: number, my: number,
  x2: number, y2: number,
  segments = 14
): { x: number; y: number }[] {
  const d = 2 * (x1 * (my - y2) + mx * (y2 - y1) + x2 * (y1 - my));
  if (Math.abs(d) < 1e-6) {
    const pts: { x: number; y: number }[] = [];
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      pts.push({ x: x1 + t * (x2 - x1), y: y1 + t * (y2 - y1) });
    }
    return pts;
  }

  const ux = ((x1 * x1 + y1 * y1) * (my - y2) + (mx * mx + my * my) * (y2 - y1) + (x2 * x2 + y2 * y2) * (y1 - my)) / d;
  const uy = ((x1 * x1 + y1 * y1) * (x2 - mx) + (mx * mx + my * my) * (x1 - x2) + (x2 * x2 + y2 * y2) * (y1 - my)) / d;
  const radius = Math.hypot(x1 - ux, y1 - uy);

  const a1 = Math.atan2(y1 - uy, x1 - ux);
  let am = Math.atan2(my - uy, mx - ux);
  let a2 = Math.atan2(y2 - uy, x2 - ux);

  while (am < a1) am += Math.PI * 2;
  while (a2 < a1) a2 += Math.PI * 2;

  let totalAngle = a2 - a1;
  let clockwise = false;
  if (am > a2) {
    totalAngle = (Math.PI * 2) - totalAngle;
    clockwise = true;
  }

  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const a = clockwise ? a1 - t * totalAngle : a1 + t * totalAngle;
    pts.push({
      x: ux + radius * Math.cos(a),
      y: uy + radius * Math.sin(a)
    });
  }

  return pts;
}

function createSilkscreenTextPlane(
  text: string,
  textColor = '#FFFFFF'
): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, 1024, 512);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = textColor;
  ctx.font = `900 320px "Segoe UI", Roboto, -apple-system, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
  ctx.lineWidth = 16;
  ctx.strokeText(text, 512, 256);
  ctx.fillText(text, 512, 256);

  const texture = new THREE.CanvasTexture(canvas);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 16;
  texture.needsUpdate = true;

  const mat = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    opacity: 0.98,
    side: THREE.DoubleSide,
    depthWrite: false
  });

  const planeH = 1.4;
  const planeW = Math.max(1.8, Math.min(8.0, text.length * 0.9 + 0.8));

  const geom = new THREE.PlaneGeometry(planeW, planeH);
  const mesh = new THREE.Mesh(geom, mat);
  mesh.userData = { isSilkscreenText: true };
  return mesh;
}

export function buildPCB3DScene(
  pcbData: PCBData,
  options: {
    solderMaskColor: SolderMaskColor;
    surfaceFinish: SurfaceFinish;
  }
): BuiltPCBScene {
  const rootGroup = new THREE.Group();
  rootGroup.name = 'PCB_ROOT';

  const layers = {
    board: new THREE.Group(),
    topCopper: new THREE.Group(),
    bottomCopper: new THREE.Group(),
    innerCopper: new THREE.Group(),
    pads: new THREE.Group(),
    vias: new THREE.Group(),
    silkscreen: new THREE.Group(),
    copperZones: new THREE.Group(),
    components: new THREE.Group(),
    ratsnest: new THREE.Group(),
    labels: new THREE.Group(),
  };

  Object.values(layers).forEach(g => rootGroup.add(g));

  const { bounds, boardThickness } = pcbData;
  const bt = boardThickness || 1.6;

  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;

  const mapX = (x: number) => x - cx;
  const mapY = (y: number) => -(y - cy);

  const interactableMeshes: THREE.Mesh[] = [];
  const netMeshMap = new Map<number, THREE.Mesh[]>();
  const footprintMeshMap = new Map<string, THREE.Object3D>();
  const geometriesToDispose: THREE.BufferGeometry[] = [];

  const finishMat = MaterialCache.getFinishMaterial(options.surfaceFinish);
  const solderMaskMat = MaterialCache.getSolderMaskMaterial(options.solderMaskColor);
  const fr4Mat = MaterialCache.getFR4Material();
  const drillMat = MaterialCache.getDrillMaterial();
  const silkMat = MaterialCache.getSilkscreenMaterial('white');

  const traceUnderMaskMat = MaterialCache.getTraceMaterial(options.solderMaskColor);

  const polygons = pcbData.polygons && pcbData.polygons.length > 0
    ? pcbData.polygons
    : [];

  let boardShape: THREE.Shape;

  if (polygons.length > 0) {
    let mainPoly = polygons[0];
    let maxArea = 0;
    for (const poly of polygons) {
      let area = 0;
      for (let i = 0; i < poly.length; i++) {
        const j = (i + 1) % poly.length;
        area += poly[i].x * poly[j].y - poly[j].x * poly[i].y;
      }
      if (Math.abs(area) > maxArea) {
        maxArea = Math.abs(area);
        mainPoly = poly;
      }
    }

    boardShape = new THREE.Shape();
    const first = mainPoly[0];
    boardShape.moveTo(mapX(first.x), mapY(first.y));
    for (let i = 1; i < mainPoly.length; i++) {
      boardShape.lineTo(mapX(mainPoly[i].x), mapY(mainPoly[i].y));
    }
    boardShape.closePath();
  } else {
    // Fallback rounded rectangle aligning with board bounds
    const minX = mapX(bounds.minX);
    const maxX = mapX(bounds.maxX);
    const maxY = mapY(bounds.minY); // inverted Y
    const minY = mapY(bounds.maxY);
    const rad = Math.min(1.5, (maxX - minX) * 0.04, (maxY - minY) * 0.04);

    boardShape = new THREE.Shape();
    boardShape.moveTo(minX + rad, minY);
    boardShape.lineTo(maxX - rad, minY);
    boardShape.quadraticCurveTo(maxX, minY, maxX, minY + rad);
    boardShape.lineTo(maxX, maxY - rad);
    boardShape.quadraticCurveTo(maxX, maxY, maxX - rad, maxY);
    boardShape.lineTo(minX + rad, maxY);
    boardShape.quadraticCurveTo(minX, maxY, minX, maxY - rad);
    boardShape.lineTo(minX, minY + rad);
    boardShape.quadraticCurveTo(minX, minY, minX + rad, minY);
  }

  // Add mounting hole cutouts to the board shape
  for (const fp of pcbData.footprints) {
    const ref = (fp.reference || '').toUpperCase();
    const fpName = (fp.footprintName || '').toLowerCase();
    if (ref.startsWith('MH') || fpName.includes('mountinghole')) {
      const hx = mapX(fp.x);
      const hy = mapY(fp.y);
      let drillR = 1.25; // Default 2.5mm mounting hole
      for (const pad of fp.pads) {
        if (pad.drill) {
          drillR = pad.drill / 2;
          break;
        }
      }
      const holePath = new THREE.Path();
      holePath.absarc(hx, hy, drillR, 0, Math.PI * 2, true);
      boardShape.holes.push(holePath);
    }
  }

  // Board Extrusion: Group 0 = CAPS (solder mask), Group 1 = SIDES (FR4 core)
  const boardGeom = new THREE.ExtrudeGeometry(boardShape, {
    depth: bt,
    bevelEnabled: false
  });
  geometriesToDispose.push(boardGeom);

  const boardMesh = new THREE.Mesh(boardGeom, [solderMaskMat, fr4Mat]);
  boardMesh.position.set(0, 0, -bt);
  boardMesh.castShadow = true;
  boardMesh.receiveShadow = true;
  layers.board.add(boardMesh);

  const topTraceGeoms: THREE.BufferGeometry[] = [];
  const botTraceGeoms: THREE.BufferGeometry[] = [];

  const addTraceSegmentGeom = (
    x1: number, y1: number,
    x2: number, y2: number,
    width: number,
    targetList: THREE.BufferGeometry[]
  ) => {
    const p1x = mapX(x1), p1y = mapY(y1);
    const p2x = mapX(x2), p2y = mapY(y2);

    const dx = p2x - p1x;
    const dy = p2y - p1y;
    const len = Math.hypot(dx, dy);
    if (len < 0.005) return;

    const angle = Math.atan2(dy, dx);
    const hw = Math.max(0.15, width) / 2;

    const shape = new THREE.Shape();
    shape.moveTo(-len / 2, -hw);
    shape.lineTo(len / 2, -hw);
    shape.absarc(len / 2, 0, hw, -Math.PI / 2, Math.PI / 2, false);
    shape.lineTo(-len / 2, hw);
    shape.absarc(-len / 2, 0, hw, Math.PI / 2, (3 * Math.PI) / 2, false);

    const geom = new THREE.ShapeGeometry(shape);
    geom.rotateZ(angle);
    geom.translate((p1x + p2x) / 2, (p1y + p2y) / 2, 0);

    targetList.push(geom);
    geometriesToDispose.push(geom);
  };

  for (const seg of pcbData.segments) {
    const isTop = seg.layer.startsWith('F.') || seg.layer.startsWith('Top') || seg.layer === 'F_Cu';
    const target = isTop ? topTraceGeoms : botTraceGeoms;
    addTraceSegmentGeom(seg.x1, seg.y1, seg.x2, seg.y2, seg.width || 0.25, target);
  }

  for (const arc of pcbData.arcs) {
    const isTop = arc.layer.startsWith('F.') || arc.layer.startsWith('Top') || arc.layer === 'F_Cu';
    const target = isTop ? topTraceGeoms : botTraceGeoms;

    const pts = sampleArc(arc.startX, arc.startY, arc.midX, arc.midY, arc.endX, arc.endY, 14);
    for (let i = 0; i < pts.length - 1; i++) {
      addTraceSegmentGeom(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, arc.width || 0.25, target);
    }
  }

  if (topTraceGeoms.length > 0) {
    const mergedTop = mergeGeometries(topTraceGeoms, false);
    if (mergedTop) {
      buildMeshBVH(mergedTop);
      geometriesToDispose.push(mergedTop);
      const topMesh = new THREE.Mesh(mergedTop, traceUnderMaskMat);
      topMesh.position.set(0, 0, 0.008);
      topMesh.receiveShadow = true;
      layers.topCopper.add(topMesh);
      interactableMeshes.push(topMesh);
    }
  }

  if (botTraceGeoms.length > 0) {
    const mergedBot = mergeGeometries(botTraceGeoms, false);
    if (mergedBot) {
      buildMeshBVH(mergedBot);
      geometriesToDispose.push(mergedBot);
      const botMesh = new THREE.Mesh(mergedBot, traceUnderMaskMat);
      botMesh.position.set(0, 0, -bt - 0.008);
      botMesh.rotation.x = Math.PI;
      botMesh.receiveShadow = true;
      layers.bottomCopper.add(botMesh);
      interactableMeshes.push(botMesh);
    }
  }

  const viaBarrelGeoms: THREE.BufferGeometry[] = [];
  const viaDrillGeoms: THREE.BufferGeometry[] = [];

  for (const via of pcbData.vias) {
    const rOuter = (via.size || 0.8) / 2;
    const rDrill = (via.drill || 0.4) / 2;
    const vx = mapX(via.x);
    const vy = mapY(via.y);

    const barrelGeom = new THREE.CylinderGeometry(rOuter, rOuter, bt + 0.06, 16);
    barrelGeom.rotateX(Math.PI / 2);
    barrelGeom.translate(vx, vy, -bt / 2);
    viaBarrelGeoms.push(barrelGeom);
    geometriesToDispose.push(barrelGeom);

    const drillGeom = new THREE.CylinderGeometry(rDrill, rDrill, bt + 0.15, 16);
    drillGeom.rotateX(Math.PI / 2);
    drillGeom.translate(vx, vy, -bt / 2);
    viaDrillGeoms.push(drillGeom);
    geometriesToDispose.push(drillGeom);
  }

  if (viaBarrelGeoms.length > 0) {
    const mergedViaBarrels = mergeGeometries(viaBarrelGeoms, false);
    if (mergedViaBarrels) {
      buildMeshBVH(mergedViaBarrels);
      geometriesToDispose.push(mergedViaBarrels);
      const viaMesh = new THREE.Mesh(mergedViaBarrels, finishMat);
      viaMesh.position.set(0, 0, 0);
      viaMesh.receiveShadow = true;
      layers.vias.add(viaMesh);
      interactableMeshes.push(viaMesh);
    }
  }

  if (viaDrillGeoms.length > 0) {
    const mergedViaDrills = mergeGeometries(viaDrillGeoms, false);
    if (mergedViaDrills) {
      geometriesToDispose.push(mergedViaDrills);
      const drillMesh = new THREE.Mesh(mergedViaDrills, drillMat);
      drillMesh.position.set(0, 0, 0);
      layers.vias.add(drillMesh);
    }
  }

  const topPadGeoms: THREE.BufferGeometry[] = [];
  const botPadGeoms: THREE.BufferGeometry[] = [];
  const thRingGeoms: THREE.BufferGeometry[] = [];
  const padDrillGeoms: THREE.BufferGeometry[] = [];

  for (const fp of pcbData.footprints) {
    const fpRotRad = -(fp.rotation || 0) * (Math.PI / 180);
    const cosR = Math.cos(fpRotRad);
    const sinR = Math.sin(fpRotRad);

    const fpx = mapX(fp.x);
    const fpy = mapY(fp.y);

    for (const pad of fp.pads) {
      const plx = pad.x;
      const ply = -pad.y;

      const gx = fpx + plx * cosR - ply * sinR;
      const gy = fpy + plx * sinR + ply * cosR;
      const padTotalRot = fpRotRad - (pad.rotation || 0) * (Math.PI / 180);

      const w = pad.width || 1;
      const h = pad.height || 1;

      if (pad.type === 'thru_hole' || pad.type === 'np_thru_hole') {
        const outerR = Math.max(w, h) / 2;
        const drillR = (pad.drill || 0.8) / 2;

        const topRing = new THREE.RingGeometry(Math.max(0.2, drillR), outerR, 28);
        topRing.translate(gx, gy, 0.015);
        thRingGeoms.push(topRing);
        geometriesToDispose.push(topRing);

        const botRing = new THREE.RingGeometry(Math.max(0.2, drillR), outerR, 28);
        botRing.rotateX(Math.PI);
        botRing.translate(gx, gy, -bt - 0.015);
        thRingGeoms.push(botRing);
        geometriesToDispose.push(botRing);

        if (drillR > 0) {
          const drillGeom = new THREE.CylinderGeometry(drillR, drillR, bt + 0.2, 24);
          drillGeom.rotateX(Math.PI / 2);
          drillGeom.translate(gx, gy, -bt / 2);
          padDrillGeoms.push(drillGeom);
          geometriesToDispose.push(drillGeom);
        }
      } else {
        const isTop = pad.layers.some(l => l.startsWith('F.') || l.startsWith('Top') || l.startsWith('*.'));
        const targetList = isTop ? topPadGeoms : botPadGeoms;

        const padShape = new THREE.Shape();
        if (pad.shape === 'circle') {
          padShape.absarc(0, 0, w / 2, 0, Math.PI * 2, false);
        } else if (pad.shape === 'roundrect') {
          const rr = pad.roundrectRatio || 0.25;
          const r = Math.min(w, h) * rr;
          const hw = w / 2, hh = h / 2;
          padShape.moveTo(-hw + r, -hh);
          padShape.lineTo(hw - r, -hh);
          padShape.quadraticCurveTo(hw, -hh, hw, -hh + r);
          padShape.lineTo(hw, hh - r);
          padShape.quadraticCurveTo(hw, hh, hw - r, hh);
          padShape.lineTo(-hw + r, hh);
          padShape.quadraticCurveTo(-hw, hh, -hw, hh - r);
          padShape.lineTo(-hw, -hh + r);
          padShape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
        } else {
          const hw = w / 2, hh = h / 2;
          padShape.moveTo(-hw, -hh);
          padShape.lineTo(hw, -hh);
          padShape.lineTo(hw, hh);
          padShape.lineTo(-hw, hh);
          padShape.closePath();
        }

        const geom = new THREE.ShapeGeometry(padShape);
        geom.rotateZ(padTotalRot);
        geom.translate(gx, gy, 0);
        targetList.push(geom);
        geometriesToDispose.push(geom);
      }
    }
  }

  if (topPadGeoms.length > 0) {
    const mergedTopPads = mergeGeometries(topPadGeoms, false);
    if (mergedTopPads) {
      buildMeshBVH(mergedTopPads);
      geometriesToDispose.push(mergedTopPads);
      const topPadMesh = new THREE.Mesh(mergedTopPads, finishMat);
      topPadMesh.position.set(0, 0, 0.02);
      topPadMesh.receiveShadow = true;
      layers.pads.add(topPadMesh);
      interactableMeshes.push(topPadMesh);
    }
  }

  if (botPadGeoms.length > 0) {
    const mergedBotPads = mergeGeometries(botPadGeoms, false);
    if (mergedBotPads) {
      buildMeshBVH(mergedBotPads);
      geometriesToDispose.push(mergedBotPads);
      const botPadMesh = new THREE.Mesh(mergedBotPads, finishMat);
      botPadMesh.position.set(0, 0, -bt - 0.02);
      botPadMesh.rotation.x = Math.PI;
      botPadMesh.receiveShadow = true;
      layers.pads.add(botPadMesh);
      interactableMeshes.push(botPadMesh);
    }
  }

  if (thRingGeoms.length > 0) {
    const mergedTH = mergeGeometries(thRingGeoms, false);
    if (mergedTH) {
      buildMeshBVH(mergedTH);
      geometriesToDispose.push(mergedTH);
      const thMesh = new THREE.Mesh(mergedTH, finishMat);
      thMesh.position.set(0, 0, 0);
      thMesh.receiveShadow = true;
      layers.pads.add(thMesh);
      interactableMeshes.push(thMesh);
    }
  }

  if (padDrillGeoms.length > 0) {
    const mergedPadDrills = mergeGeometries(padDrillGeoms, false);
    if (mergedPadDrills) {
      geometriesToDispose.push(mergedPadDrills);
      const drillMesh = new THREE.Mesh(mergedPadDrills, drillMat);
      drillMesh.position.set(0, 0, 0);
      layers.pads.add(drillMesh);
    }
  }

  const silkTopGeoms: THREE.BufferGeometry[] = [];
  const silkBotGeoms: THREE.BufferGeometry[] = [];

  for (const fp of pcbData.footprints) {
    const fpRotRad = -(fp.rotation || 0) * (Math.PI / 180);
    const cosR = Math.cos(fpRotRad);
    const sinR = Math.sin(fpRotRad);

    const fpx = mapX(fp.x);
    const fpy = mapY(fp.y);

    for (const line of fp.lines) {
      if (!line.layer.includes('Silk') && !line.layer.includes('Fab')) continue;
      const isTop = !line.layer.startsWith('B.');
      const target = isTop ? silkTopGeoms : silkBotGeoms;

      const lx1 = line.x1;
      const ly1 = -line.y1;
      const lx2 = line.x2;
      const ly2 = -line.y2;

      const p1x = fpx + lx1 * cosR - ly1 * sinR;
      const p1y = fpy + lx1 * sinR + ly1 * cosR;
      const p2x = fpx + lx2 * cosR - ly2 * sinR;
      const p2y = fpy + lx2 * sinR + ly2 * cosR;

      const dx = p2x - p1x;
      const dy = p2y - p1y;
      const len = Math.hypot(dx, dy);
      if (len < 0.01) continue;

      const angle = Math.atan2(dy, dx);
      const hw = Math.max(0.12, line.width || 0.15) / 2;

      const shape = new THREE.Shape();
      shape.moveTo(-len / 2, -hw);
      shape.lineTo(len / 2, -hw);
      shape.lineTo(len / 2, hw);
      shape.lineTo(-len / 2, hw);
      shape.closePath();

      const geom = new THREE.ShapeGeometry(shape);
      geom.rotateZ(angle);
      geom.translate((p1x + p2x) / 2, (p1y + p2y) / 2, 0);

      target.push(geom);
      geometriesToDispose.push(geom);
    }

    if (fp.reference && !fp.reference.startsWith('REF?')) {
      const textMesh = createSilkscreenTextPlane(fp.reference, '#FFFFFF');
      const bh = fp.bounds ? (fp.bounds.maxY - fp.bounds.minY) / 2 + 1.1 : 1.5;
      textMesh.position.set(fpx, fpy + bh, 0.035);
      layers.silkscreen.add(textMesh);
    }
  }

  if (silkTopGeoms.length > 0) {
    const mergedSilkTop = mergeGeometries(silkTopGeoms, false);
    if (mergedSilkTop) {
      geometriesToDispose.push(mergedSilkTop);
      const silkTopMesh = new THREE.Mesh(mergedSilkTop, silkMat);
      silkTopMesh.position.set(0, 0, 0.03);
      layers.silkscreen.add(silkTopMesh);
    }
  }

  if (silkBotGeoms.length > 0) {
    const mergedSilkBot = mergeGeometries(silkBotGeoms, false);
    if (mergedSilkBot) {
      geometriesToDispose.push(mergedSilkBot);
      const silkBotMesh = new THREE.Mesh(mergedSilkBot, silkMat);
      silkBotMesh.position.set(0, 0, -bt - 0.03);
      silkBotMesh.rotation.x = Math.PI;
      layers.silkscreen.add(silkBotMesh);
    }
  }

  for (const fp of pcbData.footprints) {
    const isFront = !fp.layer.startsWith('B.');
    const compZ = isFront ? 0.03 : -bt - 0.03;
    const compGroup = buildParametricComponent3D(fp);

    if (compGroup) {
      const fpx = mapX(fp.x);
      const fpy = mapY(fp.y);
      const fpRotRad = -(fp.rotation || 0) * (Math.PI / 180);

      compGroup.position.set(fpx, fpy, compZ);
      compGroup.rotation.z = fpRotRad;
      if (!isFront) {
        compGroup.rotation.x = Math.PI;
      }
      compGroup.userData = {
        isComponent: true,
        footprint: fp,
        reference: fp.reference,
        value: fp.value
      };

      compGroup.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.userData = compGroup.userData;
          interactableMeshes.push(child);
        }
      });

      footprintMeshMap.set(fp.reference || fp.id, compGroup);
      layers.components.add(compGroup);
    }
  }

  if (pcbData.ratsnest && pcbData.ratsnest.length > 0) {
    const ratsnestMat = MaterialCache.getRatsnestMaterial();
    const positions: number[] = [];

    for (const r of pcbData.ratsnest) {
      positions.push(mapX(r.x1), mapY(r.y1), 0.05);
      positions.push(mapX(r.x2), mapY(r.y2), 0.05);
    }

    const ratsGeom = new THREE.BufferGeometry();
    ratsGeom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometriesToDispose.push(ratsGeom);

    const ratsMesh = new THREE.LineSegments(ratsGeom, ratsnestMat);
    layers.ratsnest.add(ratsMesh);
  }

  const dispose = () => {
    geometriesToDispose.forEach(g => {
      disposeMeshBVH(g);
      g.dispose();
    });
    MaterialCache.clear();
  };

  return {
    rootGroup,
    layers,
    interactableMeshes,
    netMeshMap,
    footprintMeshMap,
    dispose
  };
}

function buildParametricComponent3D(fp: Footprint): THREE.Group {
  const group = new THREE.Group();
  const ref = (fp.reference || '').toUpperCase();
  const fpName = (fp.footprintName || '').toLowerCase();
  const modelName = (fp.models && fp.models.length > 0 ? fp.models[0].path : '').toLowerCase();
  const pads = fp.pads;

  const icEpoxyMat = MaterialCache.getComponentMaterial(PALETTE_3D.components.icEpoxy, 0.45, 0.1);
  const pinMat = MaterialCache.getComponentMaterial(PALETTE_3D.components.icPin, 0.25, 0.85);

  if (ref.startsWith('MH') || fpName.includes('mountinghole')) {
    return group;
  }

  let minPx = Infinity, maxPx = -Infinity, minPy = Infinity, maxPy = -Infinity;
  let hasThruHole = false;
  let hasSMD = false;

  if (pads.length > 0) {
    for (const p of pads) {
      const px = p.x;
      const py = -p.y;
      minPx = Math.min(minPx, px);
      maxPx = Math.max(maxPx, px);
      minPy = Math.min(minPy, py);
      maxPy = Math.max(maxPy, py);
      if (p.type === 'thru_hole' || p.type === 'np_thru_hole') hasThruHole = true;
      else hasSMD = true;
    }
  } else {
    minPx = -1.5; maxPx = 1.5; minPy = -1.5; maxPy = 1.5;
  }

  const centerLocalX = (minPx + maxPx) / 2;
  const centerLocalY = (minPy + maxPy) / 2;
  const spanX = Math.max(0.1, maxPx - minPx);
  const spanY = Math.max(0.1, maxPy - minPy);

  const matches = (keyword: string) =>
    fpName.includes(keyword) || modelName.includes(keyword);

  if (ref.startsWith('J') || matches('pinheader') || matches('header') || matches('connector') || matches('pinsocket')) {
    if (pads.length >= 2) {
      const isSocket = matches('pinsocket') || matches('socket');
      const plasticMat = MaterialCache.getComponentMaterial(PALETTE_3D.components.connectorBlack, 0.55, 0.1);
      const goldPinMat = MaterialCache.getComponentMaterial(PALETTE_3D.components.connectorGold, 0.22, 0.85);

      const bodyW = spanX + 2.54;
      const bodyH = spanY + 2.54;
      const bodyHeight = isSocket ? 8.5 : 2.5;

      const bodyGeom = new THREE.BoxGeometry(bodyW, bodyH, bodyHeight);
      const bodyMesh = new THREE.Mesh(bodyGeom, plasticMat);
      bodyMesh.position.set(centerLocalX, centerLocalY, bodyHeight / 2);
      bodyMesh.castShadow = true;
      group.add(bodyMesh);

      for (const p of pads) {
        if (isSocket) {
          const holeGeom = new THREE.BoxGeometry(0.8, 0.8, 0.5);
          const holeMesh = new THREE.Mesh(holeGeom, MaterialCache.getDrillMaterial());
          holeMesh.position.set(p.x, -p.y, bodyHeight - 0.2);
          group.add(holeMesh);
        } else {
          const pinGeom = new THREE.BoxGeometry(0.64, 0.64, bodyHeight + 3.2);
          const pinMesh = new THREE.Mesh(pinGeom, goldPinMat);
          pinMesh.position.set(p.x, -p.y, (bodyHeight + 3.2) / 2 - 0.5);
          pinMesh.castShadow = true;
          group.add(pinMesh);
        }
      }
      return group;
    }
  }

  const isDIP = (ref.startsWith('U') || ref.startsWith('IC')) &&
    (matches('dip') || matches('dil') || matches('pdip') || (hasThruHole && pads.length >= 4 && !hasSMD));

  if (isDIP) {
    const isVerticalDIP = spanY >= spanX;
    const bodyW = isVerticalDIP ? Math.max(6.0, spanX - 0.8) : spanX + 2.54;
    const bodyH = isVerticalDIP ? spanY + 2.54 : Math.max(6.0, spanY - 0.8);
    const bodyHeight = 3.2;
    const standoff = 0.6;

    const bodyGeom = new THREE.BoxGeometry(bodyW, bodyH, bodyHeight);
    const bodyMesh = new THREE.Mesh(bodyGeom, icEpoxyMat);
    bodyMesh.position.set(centerLocalX, centerLocalY, bodyHeight / 2 + standoff);
    bodyMesh.castShadow = true;
    group.add(bodyMesh);

    const notchR = Math.min(1.2, bodyW * 0.18);
    const notchGeom = new THREE.CylinderGeometry(notchR, notchR, 0.4, 16, 1, false, 0, Math.PI);
    notchGeom.rotateX(Math.PI / 2);
    const notchMesh = new THREE.Mesh(notchGeom, icEpoxyMat);
    if (isVerticalDIP) {
      notchMesh.position.set(centerLocalX, centerLocalY + bodyH / 2, bodyHeight + standoff - 0.1);
    } else {
      notchMesh.rotateZ(Math.PI / 2);
      notchMesh.position.set(centerLocalX - bodyW / 2, centerLocalY, bodyHeight + standoff - 0.1);
    }
    group.add(notchMesh);

    for (const p of pads) {
      const px = p.x;
      const py = -p.y;

      const legGeom = new THREE.BoxGeometry(0.45, 0.45, bodyHeight + standoff + 1.2);
      const legMesh = new THREE.Mesh(legGeom, pinMat);
      legMesh.position.set(px, py, (bodyHeight + standoff + 1.2) / 2 - 1.2);
      group.add(legMesh);

      const shoulderW = Math.abs(px - centerLocalX) * 0.4;
      const shoulderGeom = new THREE.BoxGeometry(Math.max(0.6, shoulderW), 0.45, 0.25);
      const shoulderMesh = new THREE.Mesh(shoulderGeom, pinMat);
      shoulderMesh.position.set((px + centerLocalX) / 2, py, standoff + 0.8);
      group.add(shoulderMesh);
    }

    return group;
  }

  if (ref.startsWith('R') || ref.startsWith('VR') || ref.startsWith('RV') || matches('resistor') || matches('potentiometer')) {
    if (ref.startsWith('RV') || ref.startsWith('VR') || matches('potentiometer') || matches('trimmer') || matches('trimpot')) {
      const potW = Math.max(9.0, spanX + 2);
      const potH = Math.max(9.0, spanY + 2);
      const potTh = 5.0;

      const potMat = MaterialCache.getComponentMaterial(0x2563EB, 0.4, 0.1);
      const potBody = new THREE.Mesh(new THREE.BoxGeometry(potW, potH, potTh), potMat);
      potBody.position.set(centerLocalX, centerLocalY, potTh / 2 + 0.2);
      potBody.castShadow = true;
      group.add(potBody);

      const screwMat = MaterialCache.getComponentMaterial(0xFACC15, 0.2, 0.8);
      const screw = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 2.0, 1.2, 16), screwMat);
      screw.rotateX(Math.PI / 2);
      screw.position.set(centerLocalX, centerLocalY, potTh + 0.6);
      group.add(screw);

      return group;
    }

    if (hasThruHole && pads.length === 2) {
      const p1 = { x: pads[0].x, y: -pads[0].y };
      const p2 = { x: pads[1].x, y: -pads[1].y };
      const pitch = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);

      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);

      const bodyL = Math.min(Math.max(3.8, pitch * 0.62), 6.5);
      const bodyR = 1.2;
      const elevZ = 1.6;

      const axialMat = MaterialCache.getComponentMaterial(PALETTE_3D.components.axialResistorBeige, 0.45, 0.05);

      const lathePoints: THREE.Vector2[] = [];
      const halfL = bodyL / 2;
      lathePoints.push(new THREE.Vector2(0, -halfL));
      lathePoints.push(new THREE.Vector2(bodyR * 0.7, -halfL));
      lathePoints.push(new THREE.Vector2(bodyR, -halfL + 0.6));
      lathePoints.push(new THREE.Vector2(bodyR * 0.92, -halfL * 0.4));
      lathePoints.push(new THREE.Vector2(bodyR * 0.90, 0));
      lathePoints.push(new THREE.Vector2(bodyR * 0.92, halfL * 0.4));
      lathePoints.push(new THREE.Vector2(bodyR, halfL - 0.6));
      lathePoints.push(new THREE.Vector2(bodyR * 0.7, halfL));
      lathePoints.push(new THREE.Vector2(0, halfL));

      const latheGeom = new THREE.LatheGeometry(lathePoints, 24);
      latheGeom.rotateZ(Math.PI / 2);
      const bodyMesh = new THREE.Mesh(latheGeom, axialMat);
      bodyMesh.position.set(centerLocalX, centerLocalY, elevZ);
      bodyMesh.rotation.z = angle;
      bodyMesh.castShadow = true;
      group.add(bodyMesh);

      const bandColors = [0x5C2C16, 0x18181B, 0xDC2626, 0xFACC15];
      const bandOffsets = [-halfL * 0.65, -halfL * 0.35, -halfL * 0.05, halfL * 0.55];

      for (let b = 0; b < bandColors.length; b++) {
        const bandMat = MaterialCache.getComponentMaterial(bandColors[b], 0.35, 0.1);
        const bandGeom = new THREE.CylinderGeometry(bodyR * 0.94, bodyR * 0.94, 0.45, 24);
        bandGeom.rotateZ(Math.PI / 2);
        const bandMesh = new THREE.Mesh(bandGeom, bandMat);
        const offsetDist = bandOffsets[b];
        bandMesh.position.set(
          centerLocalX + cosA * offsetDist,
          centerLocalY + sinA * offsetDist,
          elevZ
        );
        bandMesh.rotation.z = angle;
        group.add(bandMesh);
      }

      const leadEndpoints = [
        { pad: p1, bodyEndDist: -halfL },
        { pad: p2, bodyEndDist: halfL }
      ];

      for (const { pad, bodyEndDist } of leadEndpoints) {
        const bodyEndX = centerLocalX + cosA * bodyEndDist;
        const bodyEndY = centerLocalY + sinA * bodyEndDist;

        const path = new THREE.CurvePath<THREE.Vector3>();
        const pBottom = new THREE.Vector3(pad.x, pad.y, -1.0);
        const pTop = new THREE.Vector3(pad.x, pad.y, elevZ - 0.4);
        const pCorner = new THREE.Vector3(pad.x, pad.y, elevZ);
        const pBody = new THREE.Vector3(bodyEndX, bodyEndY, elevZ);

        path.add(new THREE.LineCurve3(pBottom, pTop));
        path.add(new THREE.QuadraticBezierCurve3(
          pTop,
          pCorner,
          new THREE.Vector3(
            pad.x + (bodyEndX - pad.x) * 0.25,
            pad.y + (bodyEndY - pad.y) * 0.25,
            elevZ
          )
        ));
        path.add(new THREE.LineCurve3(
          new THREE.Vector3(
            pad.x + (bodyEndX - pad.x) * 0.25,
            pad.y + (bodyEndY - pad.y) * 0.25,
            elevZ
          ),
          pBody
        ));

        const tubeGeom = new THREE.TubeGeometry(path, 16, 0.28, 8, false);
        const leadMesh = new THREE.Mesh(tubeGeom, pinMat);
        group.add(leadMesh);
      }

      return group;
    }

    let padAngle = 0;
    let padPitch = spanX;
    if (pads.length >= 2) {
      const p1 = { x: pads[0].x, y: -pads[0].y };
      const p2 = { x: pads[1].x, y: -pads[1].y };
      padPitch = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      padAngle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
    } else if (spanY > spanX) {
      padAngle = Math.PI / 2;
    }

    let w = Math.max(1.0, padPitch > 0.4 ? padPitch + 0.35 : 1.6);
    let h = Math.max(0.4, Math.min(w * 0.52, 1.25));
    let th = 0.45;

    if (matches('0805') || matches('2012')) { w = 2.0; h = 1.25; th = 0.55; }
    else if (matches('1206') || matches('3216')) { w = 3.2; h = 1.6; th = 0.65; }
    else if (matches('0402')) { w = 1.0; h = 0.5; th = 0.35; }

    const capW = Math.max(0.18, w * 0.22);
    const bodyW = Math.max(0.1, w - capW * 2);

    const chipGroup = new THREE.Group();
    chipGroup.position.set(centerLocalX, centerLocalY, th / 2);
    chipGroup.rotation.z = padAngle;

    const resBodyMat = MaterialCache.getComponentMaterial(PALETTE_3D.components.resistorBody, 0.55, 0.1);
    const body = new THREE.Mesh(new THREE.BoxGeometry(bodyW, h, th), resBodyMat);
    chipGroup.add(body);

    const end1 = new THREE.Mesh(new THREE.BoxGeometry(capW, h, th), pinMat);
    end1.position.set(-w / 2 + capW / 2, 0, 0);
    chipGroup.add(end1);

    const end2 = new THREE.Mesh(new THREE.BoxGeometry(capW, h, th), pinMat);
    end2.position.set(w / 2 - capW / 2, 0, 0);
    chipGroup.add(end2);

    group.add(chipGroup);
    return group;
  }

  if (ref.startsWith('C') || matches('cap')) {
    if (hasThruHole && pads.length === 2 && !matches('radial') && !matches('can') && !matches('cp_') && !matches('electrolytic')) {
      const p1 = { x: pads[0].x, y: -pads[0].y };
      const p2 = { x: pads[1].x, y: -pads[1].y };
      const pitch = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);

      const discR = Math.min(2.5, Math.max(1.8, pitch * 0.55));
      const discTh = 1.2;
      const elevZ = 2.4;

      const discMat = MaterialCache.getComponentMaterial(0xC26338, 0.45, 0.05);

      const discGeom = new THREE.CylinderGeometry(discR, discR, discTh, 24);
      discGeom.rotateX(Math.PI / 2);
      const discMesh = new THREE.Mesh(discGeom, discMat);
      discMesh.position.set(centerLocalX, centerLocalY, elevZ);
      discMesh.rotation.z = angle;
      group.add(discMesh);

      for (const p of [p1, p2]) {
        const leadGeom = new THREE.CylinderGeometry(0.24, 0.24, elevZ + 0.8, 10);
        leadGeom.rotateX(Math.PI / 2);
        const lead = new THREE.Mesh(leadGeom, pinMat);
        lead.position.set(p.x, p.y, (elevZ - 0.8) / 2);
        group.add(lead);
      }

      return group;
    }

    if (hasThruHole && (matches('radial') || matches('cp_') || matches('electrolytic'))) {
      const canR = Math.max(2.5, Math.min(5.0, spanX * 0.55));
      const canH = Math.max(6.0, canR * 2.0);

      const canMat = MaterialCache.getComponentMaterial(0x1E293B, 0.45, 0.1);
      const topMat = MaterialCache.getComponentMaterial(0xD1D5DB, 0.25, 0.85);

      const canGeom = new THREE.CylinderGeometry(canR, canR, canH, 24);
      canGeom.rotateX(Math.PI / 2);
      const canMesh = new THREE.Mesh(canGeom, canMat);
      canMesh.position.set(centerLocalX, centerLocalY, canH / 2 + 0.3);
      group.add(canMesh);

      const topGeom = new THREE.CylinderGeometry(canR * 0.94, canR * 0.94, 0.25, 24);
      topGeom.rotateX(Math.PI / 2);
      const topMesh = new THREE.Mesh(topGeom, topMat);
      topMesh.position.set(centerLocalX, centerLocalY, canH + 0.25);
      group.add(topMesh);

      return group;
    }

    let padAngle = 0;
    let padPitch = spanX;
    if (pads.length >= 2) {
      const p1 = { x: pads[0].x, y: -pads[0].y };
      const p2 = { x: pads[1].x, y: -pads[1].y };
      padPitch = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      padAngle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
    } else if (spanY > spanX) {
      padAngle = Math.PI / 2;
    }

    let w = Math.max(1.0, padPitch > 0.4 ? padPitch + 0.35 : 1.6);
    let h = Math.max(0.4, Math.min(w * 0.55, 1.25));
    let th = 0.8;

    if (matches('0805') || matches('2012')) { w = 2.0; h = 1.25; th = 1.0; }
    else if (matches('1206') || matches('3216')) { w = 3.2; h = 1.6; th = 1.2; }
    else if (matches('0402')) { w = 1.0; h = 0.5; th = 0.5; }

    const capW = Math.max(0.18, w * 0.22);
    const bodyW = Math.max(0.1, w - capW * 2);

    const chipGroup = new THREE.Group();
    chipGroup.position.set(centerLocalX, centerLocalY, th / 2);
    chipGroup.rotation.z = padAngle;

    const ceramicMat = MaterialCache.getComponentMaterial(PALETTE_3D.components.ceramicTan, 0.45, 0.05);
    const body = new THREE.Mesh(new THREE.BoxGeometry(bodyW, h, th), ceramicMat);
    chipGroup.add(body);

    const end1 = new THREE.Mesh(new THREE.BoxGeometry(capW, h, th), pinMat);
    end1.position.set(-w / 2 + capW / 2, 0, 0);
    chipGroup.add(end1);

    const end2 = new THREE.Mesh(new THREE.BoxGeometry(capW, h, th), pinMat);
    end2.position.set(w / 2 - capW / 2, 0, 0);
    chipGroup.add(end2);

    group.add(chipGroup);
    return group;
  }

  if (ref.startsWith('D') || matches('diode') || matches('led') || matches('osram') || matches('bpw') || matches('photodiode')) {
    if (matches('osram') || matches('bpw') || matches('dil2') || matches('photodiode')) {
      const bodyW = 4.5, bodyH = 5.0, bodyTh = 2.0;
      const photoBody = new THREE.Mesh(new THREE.BoxGeometry(bodyW, bodyH, bodyTh), icEpoxyMat);
      photoBody.position.set(centerLocalX, centerLocalY, bodyTh / 2 + 0.3);
      group.add(photoBody);

      const winMat = MaterialCache.getComponentMaterial(0x1E1B4B, 0.15, 0.3);
      const win = new THREE.Mesh(new THREE.BoxGeometry(bodyW * 0.75, bodyH * 0.75, 0.15), winMat);
      win.position.set(centerLocalX, centerLocalY, bodyTh + 0.35);
      group.add(win);

      for (const p of pads) {
        const lead = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 2.0), pinMat);
        lead.position.set(p.x, -p.y, 0.2);
        group.add(lead);
      }
      return group;
    }

    if (matches('led') && hasThruHole) {
      const ledR = matches('3mm') ? 1.5 : 2.5;
      const ledH = matches('3mm') ? 4.5 : 7.5;
      const ledColor = ref.includes('RED') || matches('red') ? 0xDC2626 : 0x16A34A;

      const ledMat = MaterialCache.getComponentMaterial(ledColor, 0.2, 0.05);

      const domeGeom = new THREE.SphereGeometry(ledR, 16, 16, 0, Math.PI * 2, 0, Math.PI / 2);
      domeGeom.rotateX(Math.PI / 2);
      const domeMesh = new THREE.Mesh(domeGeom, ledMat);
      domeMesh.position.set(centerLocalX, centerLocalY, ledH + 0.5);
      group.add(domeMesh);

      const cylGeom = new THREE.CylinderGeometry(ledR, ledR, ledH, 16);
      cylGeom.rotateX(Math.PI / 2);
      const cylMesh = new THREE.Mesh(cylGeom, ledMat);
      cylMesh.position.set(centerLocalX, centerLocalY, ledH / 2 + 0.5);
      group.add(cylMesh);

      for (const p of pads) {
        const wireGeom = new THREE.CylinderGeometry(0.25, 0.25, 2.0, 8);
        wireGeom.rotateX(Math.PI / 2);
        const wire = new THREE.Mesh(wireGeom, pinMat);
        wire.position.set(p.x, -p.y, 0.25);
        group.add(wire);
      }
      return group;
    }

    if (hasThruHole && pads.length === 2) {
      const p1 = { x: pads[0].x, y: -pads[0].y };
      const p2 = { x: pads[1].x, y: -pads[1].y };
      const pitch = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);

      const bodyL = Math.min(pitch * 0.6, 4.2);
      const bodyR = 1.0;
      const elevZ = 1.5;

      const diodeMat = MaterialCache.getComponentMaterial(0x18181B, 0.4, 0.1);
      const bodyGeom = new THREE.CylinderGeometry(bodyR, bodyR, bodyL, 16);
      bodyGeom.rotateZ(Math.PI / 2);
      const bodyMesh = new THREE.Mesh(bodyGeom, diodeMat);
      bodyMesh.position.set(centerLocalX, centerLocalY, elevZ);
      bodyMesh.rotation.z = angle;
      group.add(bodyMesh);

      const bandGeom = new THREE.CylinderGeometry(bodyR + 0.02, bodyR + 0.02, 0.6, 16);
      bandGeom.rotateZ(Math.PI / 2);
      const bandMesh = new THREE.Mesh(bandGeom, pinMat);
      bandMesh.position.set(
        centerLocalX + Math.cos(angle) * (-bodyL / 3),
        centerLocalY + Math.sin(angle) * (-bodyL / 3),
        elevZ
      );
      bandMesh.rotation.z = angle;
      group.add(bandMesh);

      for (const p of [p1, p2]) {
        const legGeom = new THREE.CylinderGeometry(0.28, 0.28, elevZ + 1.2, 8);
        legGeom.rotateX(Math.PI / 2);
        const leg = new THREE.Mesh(legGeom, pinMat);
        leg.position.set(p.x, p.y, (elevZ - 1.2) / 2);
        group.add(leg);
      }
      return group;
    }

    let padAngle = 0;
    let padPitch = spanX;
    if (pads.length >= 2) {
      const p1 = { x: pads[0].x, y: -pads[0].y };
      const p2 = { x: pads[1].x, y: -pads[1].y };
      padPitch = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      padAngle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
    } else if (spanY > spanX) {
      padAngle = Math.PI / 2;
    }

    const w = Math.max(1.6, padPitch > 0.4 ? padPitch + 0.4 : spanX);
    const h = Math.max(0.8, Math.min(w * 0.55, 1.4));
    const th = 0.9;
    const capW = Math.max(0.2, w * 0.18);
    const bodyW = Math.max(0.1, w - capW * 2);

    const chipGroup = new THREE.Group();
    chipGroup.position.set(centerLocalX, centerLocalY, th / 2);
    chipGroup.rotation.z = padAngle;

    const bodyMat = matches('led')
      ? MaterialCache.getComponentMaterial(PALETTE_3D.components.ledGreen, 0.2, 0.1)
      : icEpoxyMat;

    const body = new THREE.Mesh(new THREE.BoxGeometry(bodyW, h, th), bodyMat);
    chipGroup.add(body);

    const end1 = new THREE.Mesh(new THREE.BoxGeometry(capW, h, th), pinMat);
    end1.position.set(-w / 2 + capW / 2, 0, 0);
    chipGroup.add(end1);

    const end2 = new THREE.Mesh(new THREE.BoxGeometry(capW, h, th), pinMat);
    end2.position.set(w / 2 - capW / 2, 0, 0);
    chipGroup.add(end2);

    group.add(chipGroup);
    return group;
  }

  if (ref.startsWith('SW') || matches('switch') || matches('button')) {
    const swSize = Math.max(6.0, Math.min(spanX + 1.5, spanY + 1.5));
    const swHeight = 3.5;

    const baseGeom = new THREE.BoxGeometry(swSize, swSize, swHeight);
    const baseMesh = new THREE.Mesh(baseGeom, icEpoxyMat);
    baseMesh.position.set(centerLocalX, centerLocalY, swHeight / 2);
    baseMesh.castShadow = true;
    group.add(baseMesh);

    const bracketMat = MaterialCache.getComponentMaterial(PALETTE_3D.components.switchBracket, 0.3, 0.85);
    const bracketGeom = new THREE.BoxGeometry(swSize + 0.1, swSize + 0.1, 0.15);
    const bracketMesh = new THREE.Mesh(bracketGeom, bracketMat);
    bracketMesh.position.set(centerLocalX, centerLocalY, swHeight + 0.05);
    group.add(bracketMesh);

    const btnMat = MaterialCache.getComponentMaterial(PALETTE_3D.components.switchActuator, 0.45, 0.1);
    const btnGeom = new THREE.CylinderGeometry(swSize * 0.28, swSize * 0.28, 1.6, 20);
    btnGeom.rotateX(Math.PI / 2);
    const btnMesh = new THREE.Mesh(btnGeom, btnMat);
    btnMesh.position.set(centerLocalX, centerLocalY, swHeight + 0.8);
    btnMesh.castShadow = true;
    group.add(btnMesh);

    for (const p of pads) {
      const legGeom = new THREE.BoxGeometry(0.6, 0.6, 1.2);
      const leg = new THREE.Mesh(legGeom, pinMat);
      leg.position.set(p.x, -p.y, 0.5);
      group.add(leg);
    }

    return group;
  }

  if (ref.startsWith('Y') || ref.startsWith('X') || matches('crystal') || matches('hc49') || matches('hc-49')) {
    const metalMat = MaterialCache.getComponentMaterial(PALETTE_3D.components.crystalMetal, 0.20, 0.90);
    const canW = 11.0;
    const canD = 4.6;
    const canH = 10.5;

    const r = canD / 2;
    const shape = new THREE.Shape();
    shape.moveTo(-canW / 2 + r, -r);
    shape.lineTo(canW / 2 - r, -r);
    shape.absarc(canW / 2 - r, 0, r, -Math.PI / 2, Math.PI / 2, false);
    shape.lineTo(-canW / 2 + r, r);
    shape.absarc(-canW / 2 + r, 0, r, Math.PI / 2, (3 * Math.PI) / 2, false);

    const canGeom = new THREE.ExtrudeGeometry(shape, { depth: canH, bevelEnabled: false });
    const canMesh = new THREE.Mesh(canGeom, metalMat);
    canMesh.position.set(centerLocalX, centerLocalY, 0.5);
    canMesh.castShadow = true;
    group.add(canMesh);

    for (const p of pads) {
      const wireGeom = new THREE.CylinderGeometry(0.3, 0.3, 1.5, 10);
      wireGeom.rotateX(Math.PI / 2);
      const wire = new THREE.Mesh(wireGeom, pinMat);
      wire.position.set(p.x, -p.y, 0.25);
      group.add(wire);
    }

    return group;
  }

  if (matches('to-220') || matches('to220') || matches('to-247')) {
    const bodyW = 10.0, bodyH = 4.5, bodyTh = 9.0;
    const tabTh = 1.3, tabH = 6.0;

    const body = new THREE.Mesh(new THREE.BoxGeometry(bodyW, bodyH, bodyTh), icEpoxyMat);
    body.position.set(centerLocalX, centerLocalY, bodyTh / 2 + 1.5);
    body.castShadow = true;
    group.add(body);

    const tabMat = MaterialCache.getComponentMaterial(0xD1D5DB, 0.25, 0.85);
    const tab = new THREE.Mesh(new THREE.BoxGeometry(bodyW, tabTh, tabH), tabMat);
    tab.position.set(centerLocalX, centerLocalY + bodyH / 2 - tabTh / 2, bodyTh + tabH / 2 + 1.5);
    group.add(tab);

    for (const p of pads) {
      const leadGeom = new THREE.BoxGeometry(0.8, 0.5, 3.5);
      const lead = new THREE.Mesh(leadGeom, pinMat);
      lead.position.set(p.x, -p.y, 1.0);
      group.add(lead);
    }
    return group;
  }

  if (matches('sot-223') || matches('sot223') || (ref === 'U1' && pads.length === 4 && hasSMD)) {
    const bodyW = 6.5, bodyH = 3.5, bodyTh = 1.6;
    const body = new THREE.Mesh(new THREE.BoxGeometry(bodyW, bodyH, bodyTh), icEpoxyMat);
    body.position.set(centerLocalX, centerLocalY, bodyTh / 2 + 0.1);
    body.castShadow = true;
    group.add(body);

    const tab = new THREE.Mesh(new THREE.BoxGeometry(3.0, 1.8, 0.3), pinMat);
    tab.position.set(centerLocalX, centerLocalY + bodyH / 2 + 0.8, 0.15);
    group.add(tab);

    for (let i = -1; i <= 1; i++) {
      const lead = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.5, 0.3), pinMat);
      lead.position.set(centerLocalX + i * 2.3, centerLocalY - bodyH / 2 - 0.7, 0.15);
      group.add(lead);
    }
    return group;
  }

  if (ref.startsWith('Q') || matches('to-92') || matches('to92')) {
    const r = 2.0, height = 4.5;
    const to92Geom = new THREE.CylinderGeometry(r, r, height, 24, 1, false, 0, Math.PI);
    to92Geom.rotateX(Math.PI / 2);
    const bodyMat = MaterialCache.getComponentMaterial(PALETTE_3D.components.transistorBlack, 0.55, 0.05);
    const body = new THREE.Mesh(to92Geom, bodyMat);
    body.position.set(centerLocalX, centerLocalY, height / 2);
    body.castShadow = true;
    group.add(body);

    const backPlate = new THREE.Mesh(new THREE.BoxGeometry(r * 2, 0.2, height), bodyMat);
    backPlate.position.set(centerLocalX, centerLocalY, height / 2);
    group.add(backPlate);

    for (const p of pads) {
      const leadGeom = new THREE.CylinderGeometry(0.25, 0.25, 3, 8);
      leadGeom.rotateX(Math.PI / 2);
      const lead = new THREE.Mesh(leadGeom, pinMat);
      lead.position.set(p.x, -p.y, 0);
      group.add(lead);
    }
    return group;
  }

  if (ref.startsWith('U') || ref.startsWith('IC') || matches('soic') || matches('qfp') || matches('qfn') || matches('tssop') || matches('ssop')) {
    const bodyW = Math.max(2.4, spanX * 0.76);
    const bodyH = Math.max(2.4, spanY * 0.76);
    const bodyThickness = Math.min(1.4, Math.max(0.7, Math.min(bodyW, bodyH) * 0.22));

    const icBody = new THREE.Mesh(new THREE.BoxGeometry(bodyW, bodyH, bodyThickness), icEpoxyMat);
    icBody.position.set(centerLocalX, centerLocalY, bodyThickness / 2 + 0.1);
    icBody.castShadow = true;
    group.add(icBody);

    const dotGeom = new THREE.CylinderGeometry(0.28, 0.28, 0.05, 12);
    dotGeom.rotateX(Math.PI / 2);
    const dot = new THREE.Mesh(dotGeom, pinMat);
    dot.position.set(centerLocalX - bodyW / 2 + 0.55, centerLocalY + bodyH / 2 - 0.55, bodyThickness + 0.1);
    group.add(dot);

    for (const p of pads) {
      const pinGeom = new THREE.BoxGeometry(p.width || 0.35, p.height || 0.8, 0.18);
      const pinMesh = new THREE.Mesh(pinGeom, pinMat);
      pinMesh.position.set(p.x, -p.y, 0.09);
      group.add(pinMesh);
    }

    return group;
  }

  const w = Math.max(1.4, spanX * 0.8);
  const h = Math.max(1.4, spanY * 0.8);
  const th = Math.max(0.6, Math.min(w, h) * 0.35);

  const genericBody = new THREE.Mesh(new THREE.BoxGeometry(w, h, th), icEpoxyMat);
  genericBody.position.set(centerLocalX, centerLocalY, th / 2 + 0.05);
  genericBody.castShadow = true;
  group.add(genericBody);

  return group;
}
