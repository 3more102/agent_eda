import * as THREE from 'three';
import type { PCBData, MeasurementPoint, MeasurementResult } from './types';

export function findSnapTarget(
  pcbData: PCBData,
  worldX: number,
  worldY: number,
  toleranceMm = 1.2
): { x: number; y: number; snapLabel: string; snapType: 'pad' | 'via' | 'component' | 'board' | 'free' } {
  let closestDistSq = toleranceMm * toleranceMm;
  let snapTarget: { x: number; y: number; snapLabel: string; snapType: 'pad' | 'via' | 'component' | 'board' | 'free' } = {
    x: worldX,
    y: worldY,
    snapLabel: '',
    snapType: 'free'
  };

  for (const fp of pcbData.footprints) {
    const rad = -(fp.rotation || 0) * (Math.PI / 180);
    const cosR = Math.cos(rad);
    const sinR = Math.sin(rad);

    for (const pad of fp.pads) {
      const gx = fp.x + pad.x * cosR - pad.y * sinR;
      const gy = fp.y + pad.x * sinR + pad.y * cosR;
      const dx = worldX - gx;
      const dy = worldY - gy;
      const distSq = dx * dx + dy * dy;

      if (distSq < closestDistSq) {
        closestDistSq = distSq;
        const netStr = pad.netName ? ` (${pad.netName})` : pad.net ? ` (Net ${pad.net})` : '';
        snapTarget = {
          x: gx,
          y: gy,
          snapLabel: `${fp.reference || 'Comp'} Pin ${pad.name || '1'}${netStr}`,
          snapType: 'pad'
        };
      }
    }
  }

  for (const via of pcbData.vias) {
    const dx = worldX - via.x;
    const dy = worldY - via.y;
    const distSq = dx * dx + dy * dy;

    if (distSq < closestDistSq) {
      closestDistSq = distSq;
      const netStr = via.netName ? ` (${via.netName})` : via.net ? ` (Net ${via.net})` : '';
      snapTarget = {
        x: via.x,
        y: via.y,
        snapLabel: `Via Ø${via.drill || 0.4}mm${netStr}`,
        snapType: 'via'
      };
    }
  }

  const { bounds } = pcbData;
  const corners = [
    { x: bounds.minX, y: bounds.minY, name: 'Top-Left Corner' },
    { x: bounds.maxX, y: bounds.minY, name: 'Top-Right Corner' },
    { x: bounds.maxX, y: bounds.maxY, name: 'Bottom-Right Corner' },
    { x: bounds.minX, y: bounds.maxY, name: 'Bottom-Left Corner' },
    { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2, name: 'Board Origin (0,0)' }
  ];

  for (const c of corners) {
    const dx = worldX - c.x;
    const dy = worldY - c.y;
    const distSq = dx * dx + dy * dy;
    if (distSq < closestDistSq) {
      closestDistSq = distSq;
      snapTarget = {
        x: c.x,
        y: c.y,
        snapLabel: c.name,
        snapType: 'board'
      };
    }
  }

  return snapTarget;
}

export function calculateMeasurement(p1: MeasurementPoint, p2: MeasurementPoint): MeasurementResult {
  const dx = (p2.worldX ?? p2.x) - (p1.worldX ?? p1.x);
  const dy = (p2.worldY ?? p2.y) - (p1.worldY ?? p1.y);
  const dz = (p2.z ?? 0) - (p1.z ?? 0);

  const dist = Math.hypot(dx, dy, dz);
  const angleRad = Math.atan2(dy, dx);
  const angleDeg = (angleRad * 180) / Math.PI;

  return {
    p1,
    p2,
    start: p1,
    end: p2,
    distanceMm: dist,
    distanceMils: dist / 0.0254,
    distanceIn: dist / 25.4,
    dxMm: Math.abs(dx),
    dyMm: Math.abs(dy),
    dzMm: Math.abs(dz),
    dxMils: Math.abs(dx) / 0.0254,
    dyMils: Math.abs(dy) / 0.0254,
    dzMils: Math.abs(dz) / 0.0254,
    angleDeg: ((angleDeg % 360) + 360) % 360
  };
}

export function createMeasurementLabelTexture(distMm: number, distMils: number, isLight = false): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, 512, 160);

  ctx.fillStyle = isLight ? 'rgba(255, 255, 255, 0.95)' : 'rgba(15, 23, 42, 0.95)';
  ctx.strokeStyle = '#F43F5E';
  ctx.lineWidth = 6;

  const r = 24;
  ctx.beginPath();
  ctx.moveTo(r, 6);
  ctx.lineTo(512 - r, 6);
  ctx.quadraticCurveTo(512 - 6, 6, 512 - 6, r);
  ctx.lineTo(512 - 6, 160 - r);
  ctx.quadraticCurveTo(512 - 6, 160 - 6, 512 - r, 160 - 6);
  ctx.lineTo(r, 160 - 6);
  ctx.quadraticCurveTo(6, 160 - 6, 6, 160 - r);
  ctx.lineTo(6, r);
  ctx.quadraticCurveTo(6, 6, r, 6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = isLight ? '#0F172A' : '#FFFFFF';
  ctx.font = 'bold 52px monospace, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${distMm.toFixed(3)} mm`, 256, 56);

  ctx.fillStyle = '#E11D48';
  ctx.font = 'bold 36px monospace, sans-serif';
  ctx.fillText(`${distMils.toFixed(1)} mils`, 256, 114);

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
