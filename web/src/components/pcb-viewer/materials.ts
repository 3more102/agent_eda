import * as THREE from 'three';
import type { SolderMaskColor, SurfaceFinish } from './types';

export const PALETTE_3D = {
  solderMask: {
    green: { color: 0x23683E, roughness: 0.50, metalness: 0.0 },
    blue: { color: 0x2563EB, roughness: 0.50, metalness: 0.0 },
    red: { color: 0xDC2626, roughness: 0.50, metalness: 0.0 },
    black: { color: 0x18181B, roughness: 0.60, metalness: 0.0 },
    white: { color: 0xF8FAFC, roughness: 0.45, metalness: 0.0 },
    purple: { color: 0x7C3AED, roughness: 0.50, metalness: 0.0 },
    yellow: { color: 0xD97706, roughness: 0.50, metalness: 0.0 }
  },
  fr4: {
    core: 0xB45309,
    edge: 0xD97706,
    roughness: 0.65
  },
  finishes: {
    enig: { color: 0xFBBF24, metalness: 0.85, roughness: 0.22 },
    hasl: { color: 0xE2E8F0, metalness: 0.82, roughness: 0.25 },
    bare: { color: 0xEA580C, metalness: 0.75, roughness: 0.28 },
    osp: { color: 0xC2410C, metalness: 0.55, roughness: 0.32 },
    silver: { color: 0xF8FAFC, metalness: 0.88, roughness: 0.20 }
  },
  silkscreen: {
    white: 0xFFFFFF,
    yellow: 0xFEF08A,
    black: 0x0F172A,
    roughness: 0.60
  },
  components: {
    icEpoxy: 0x27272A,
    icPin: 0xD1D5DB,
    ceramicTan: 0xBA9875,
    ceramicBrown: 0x8D5B4C,
    tantalumOrange: 0xEA580C,
    electrolyticCan: 0x334155,
    electrolyticTop: 0xE2E8F0,
    axialResistorBeige: 0xEADBB6,
    discCapOrange: 0xC86D3B,
    switchBracket: 0xD1D5DB,
    switchActuator: 0x18181B,
    crystalMetal: 0xE2E8F0,
    ledGreen: 0x22C55E,
    ledRed: 0xEF4444,
    resistorBody: 0x18181B,
    connectorGold: 0xFACC15,
    connectorBlack: 0x18181B,
    transistorBlack: 0x18181B,
    drillCavity: 0x020617,
    ratsnest: 0x15803D,
    highlight: 0x00F0FF,
    selectHighlight: 0xFACC15
  }
};

export class MaterialCache {
  private static cache = new Map<string, THREE.Material>();

  static getSolderMaskMaterial(colorKey: SolderMaskColor = 'green'): THREE.MeshStandardMaterial {
    const key = `mask_${colorKey}`;
    if (this.cache.has(key)) return this.cache.get(key) as THREE.MeshStandardMaterial;

    const conf = PALETTE_3D.solderMask[colorKey] || PALETTE_3D.solderMask.green;
    const mat = new THREE.MeshStandardMaterial({
      color: conf.color,
      roughness: conf.roughness,
      metalness: conf.metalness,
      side: THREE.DoubleSide
    });
    this.cache.set(key, mat);
    return mat;
  }

  static getTraceMaterial(solderMaskColor: SolderMaskColor = 'green'): THREE.MeshStandardMaterial {
    const key = `trace_${solderMaskColor}`;
    if (this.cache.has(key)) return this.cache.get(key) as THREE.MeshStandardMaterial;

    const traceColors: Record<SolderMaskColor, { color: number; roughness: number; metalness: number }> = {
      green: { color: 0x34A86A, roughness: 0.22, metalness: 0.55 },
      white: { color: 0xE8E4DC, roughness: 0.25, metalness: 0.40 },
      black: { color: 0x38383D, roughness: 0.35, metalness: 0.35 },
      blue: { color: 0x3B82F6, roughness: 0.22, metalness: 0.50 },
      red: { color: 0xEF4444, roughness: 0.22, metalness: 0.50 },
      purple: { color: 0x8B5CF6, roughness: 0.22, metalness: 0.50 },
      yellow: { color: 0xF59E0B, roughness: 0.22, metalness: 0.50 }
    };

    const conf = traceColors[solderMaskColor] || traceColors.green;
    const mat = new THREE.MeshStandardMaterial({
      color: conf.color,
      roughness: conf.roughness,
      metalness: conf.metalness,
      side: THREE.DoubleSide
    });
    this.cache.set(key, mat);
    return mat;
  }

  static getFR4Material(): THREE.MeshStandardMaterial {
    const key = 'fr4_edge';
    if (this.cache.has(key)) return this.cache.get(key) as THREE.MeshStandardMaterial;

    const mat = new THREE.MeshStandardMaterial({
      color: PALETTE_3D.fr4.edge,
      roughness: PALETTE_3D.fr4.roughness,
      metalness: 0.05,
      side: THREE.DoubleSide
    });
    this.cache.set(key, mat);
    return mat;
  }

  static getFinishMaterial(finishKey: SurfaceFinish = 'enig'): THREE.MeshStandardMaterial {
    const key = `finish_${finishKey}`;
    if (this.cache.has(key)) return this.cache.get(key) as THREE.MeshStandardMaterial;

    const conf = PALETTE_3D.finishes[finishKey] || PALETTE_3D.finishes.enig;
    const mat = new THREE.MeshStandardMaterial({
      color: conf.color,
      roughness: conf.roughness,
      metalness: conf.metalness,
      side: THREE.DoubleSide
    });
    this.cache.set(key, mat);
    return mat;
  }

  static getSilkscreenMaterial(colorKey: 'white' | 'yellow' | 'black' = 'white'): THREE.MeshBasicMaterial {
    const key = `silk_${colorKey}`;
    if (this.cache.has(key)) return this.cache.get(key) as THREE.MeshBasicMaterial;

    const mat = new THREE.MeshBasicMaterial({
      color: PALETTE_3D.silkscreen[colorKey] || 0xFFFFFF,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95
    });
    this.cache.set(key, mat);
    return mat;
  }

  static getDrillMaterial(): THREE.MeshBasicMaterial {
    const key = 'drill_cavity';
    if (this.cache.has(key)) return this.cache.get(key) as THREE.MeshBasicMaterial;

    const mat = new THREE.MeshBasicMaterial({
      color: PALETTE_3D.components.drillCavity,
      side: THREE.DoubleSide
    });
    this.cache.set(key, mat);
    return mat;
  }

  static getComponentMaterial(
    color: number,
    roughness = 0.4,
    metalness = 0.1
  ): THREE.MeshStandardMaterial {
    const key = `comp_${color}_${roughness}_${metalness}`;
    if (this.cache.has(key)) return this.cache.get(key) as THREE.MeshStandardMaterial;

    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      side: THREE.DoubleSide
    });
    this.cache.set(key, mat);
    return mat;
  }

  static getRatsnestMaterial(): THREE.LineBasicMaterial {
    const key = 'ratsnest_mat';
    if (this.cache.has(key)) return this.cache.get(key) as THREE.LineBasicMaterial;

    const mat = new THREE.LineBasicMaterial({
      color: PALETTE_3D.components.ratsnest,
      transparent: true,
      opacity: 0.75,
      linewidth: 1.5
    });
    this.cache.set(key, mat);
    return mat;
  }

  static clear(): void {
    this.cache.forEach(mat => mat.dispose());
    this.cache.clear();
  }
}
