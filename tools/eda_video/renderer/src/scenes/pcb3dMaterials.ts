import * as THREE from "three";
import type { MissingModelSpec, PcbData, PcbFootprint } from "../types";

/**
 * Balanced studio softbox HDRI environment via PMREMGenerator.
 * Delivers rich specular highlights on ENIG gold pads, brushed-silver leads, and
 * glossy clearcoat green soldermask without blowing out the top surface into white.
 */
export function buildStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x0a1c3e);

  const addPanel = (
    color: number,
    intensity: number,
    w: number,
    h: number,
    pos: [number, number, number],
    lookAt: [number, number, number] = [0, 0, 0]
  ) => {
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(intensity),
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(...pos);
    mesh.lookAt(...lookAt);
    envScene.add(mesh);
  };

  // Angled studio softboxes (side/rim placement prevents blinding top-down white glare)
  addPanel(0xf5f9ff, 2.2, 16, 7, [-14, 9, 12]);
  addPanel(0xfff6e8, 2.0, 12, 6, [14, 8, 12]);
  addPanel(0x6ecbff, 2.4, 16, 6, [12, 6, -13]);
  addPanel(0xb8dcff, 1.4, 14, 6, [-10, 11, -12]);
  addPanel(0x163973, 0.9, 22, 22, [0, -9, 0]);

  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  return rt.texture;
}

/**
 * Upgrade flat KiCad GLB materials into photorealistic studio PBR materials:
 * - Deep emerald glossy clearcoat soldermask (#084a25)
 * - Raised luminous emerald copper traces under soldermask
 * - Warm ENIG gold pads & vias (#e8bc4f)
 * - Brushed metallic silver leads & crystal cans
 * - Matte charcoal IC epoxy packages
 * - Subtle olive-green FR-4 edge instead of chalky beige
 */
export function upgradeKiCadMaterials(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const convert = (orig: THREE.Material): THREE.Material => {
      const std = orig as THREE.MeshStandardMaterial;
      const col = std.color ? std.color.clone() : new THREE.Color(0x888888);
      const hsl = { h: 0, s: 0, l: 0 };
      col.getHSL(hsl);
      const origMetal = typeof std.metalness === "number" ? std.metalness : 0;

      // 1. Crisp white silkscreen
      if (hsl.l > 0.84 && hsl.s < 0.14 && origMetal < 0.3) {
        return new THREE.MeshStandardMaterial({
          color: new THREE.Color(0xf4f8fc),
          roughness: 0.78,
          metalness: 0.0,
          envMapIntensity: 0.7,
          side: std.side,
        });
      }

      // 2. Green soldermask & raised copper-under-mask
      if (hsl.h >= 0.24 && hsl.h <= 0.48 && hsl.s > 0.18 && hsl.l < 0.68) {
        const isBrightTrace = hsl.l > 0.26;
        return new THREE.MeshPhysicalMaterial({
          color: isBrightTrace ? new THREE.Color(0x219b4d) : new THREE.Color(0x084a25),
          roughness: isBrightTrace ? 0.18 : 0.22,
          metalness: isBrightTrace ? 0.42 : 0.06,
          clearcoat: 1.0,
          clearcoatRoughness: 0.09,
          reflectivity: 0.9,
          envMapIntensity: 1.45,
          side: std.side,
        });
      }

      // 3. FR-4 beige/tan substrate edge -> refined dark olive fiberglass edge
      if (hsl.h >= 0.10 && hsl.h <= 0.22 && hsl.s >= 0.12 && hsl.s <= 0.42 && hsl.l >= 0.45 && origMetal < 0.2) {
        return new THREE.MeshStandardMaterial({
          color: new THREE.Color(0x3a5233),
          roughness: 0.62,
          metalness: 0.04,
          envMapIntensity: 0.85,
          side: std.side,
        });
      }

      // 4. Gold / ENIG pads & copper
      if (
        (origMetal > 0.5 && hsl.h >= 0.08 && hsl.h <= 0.18 && hsl.s > 0.3) ||
        (hsl.h >= 0.08 && hsl.h <= 0.16 && hsl.s > 0.5 && hsl.l > 0.22 && hsl.l < 0.72)
      ) {
        return new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(0xe8bc4f),
          metalness: 0.96,
          roughness: 0.17,
          clearcoat: 0.2,
          clearcoatRoughness: 0.15,
          envMapIntensity: 1.85,
          side: std.side,
        });
      }

      // 5. Brushed silver / tin leads / solder / crystal cans
      if (origMetal > 0.45 || (hsl.s < 0.16 && hsl.l >= 0.46 && hsl.l <= 0.84)) {
        return new THREE.MeshStandardMaterial({
          color: col.lerp(new THREE.Color(0xdce3ec), 0.32),
          metalness: 0.92,
          roughness: 0.21,
          envMapIntensity: 1.65,
          side: std.side,
        });
      }

      // 6. Matte charcoal IC epoxy & molded inductors
      if (hsl.l < 0.18 && hsl.s < 0.25) {
        return new THREE.MeshStandardMaterial({
          color: new THREE.Color(0x1b1e23),
          roughness: 0.55,
          metalness: 0.08,
          envMapIntensity: 1.05,
          side: std.side,
        });
      }

      // 7. Ceramic brown/tan MLCCs, yellow tantalum, connectors
      return new THREE.MeshPhysicalMaterial({
        color: col,
        roughness: Math.min(0.62, Math.max(0.24, std.roughness ?? 0.42)),
        metalness: origMetal,
        clearcoat: hsl.s > 0.25 ? 0.3 : 0.08,
        clearcoatRoughness: 0.24,
        envMapIntensity: 1.2,
        side: std.side,
      });
    };

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(convert);
    } else if (mesh.material) {
      mesh.material = convert(mesh.material);
    }
  });
}

/**
 * Overlay raised 3D copper traces (F.Cu), gleaming ENIG gold pads, plated via rings,
 * and gold mounting-hole collars directly onto the top surface of the board so the
 * circuit routing visibly catches light through the clearcoat soldermask just like a
 * real studio macro PCB photograph.
 */
export function buildBoardCopperDetail(pcb: PcbData, topY: number, centerX: number, centerY: number): THREE.Group {
  const group = new THREE.Group();
  group.name = "__pcb_copper_detail";

  const copperMaskMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0x27b85a),
    roughness: 0.16,
    metalness: 0.46,
    clearcoat: 1.0,
    clearcoatRoughness: 0.07,
    envMapIntensity: 1.75,
  });

  const enigGoldMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0xeac052),
    metalness: 0.96,
    roughness: 0.16,
    clearcoat: 0.22,
    clearcoatRoughness: 0.12,
    envMapIntensity: 2.0,
  });

  const holeDarkMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x051026),
    roughness: 0.9,
    metalness: 0.0,
  });

  // 1. Raised F.Cu copper traces (instanced boxes for crisp, fast GPU rendering)
  const topTracks = pcb.tracks.filter((t) => t.layer === "F.Cu" && t.length > 0.05);
  if (topTracks.length > 0) {
    const unitBox = new THREE.BoxGeometry(1, 0.045, 1);
    const inst = new THREE.InstancedMesh(unitBox, copperMaskMat, topTracks.length);
    const dummy = new THREE.Object3D();
    topTracks.forEach((tr, i) => {
      const mx = (tr.x0 + tr.x1) / 2 - centerX;
      const mz = (tr.y0 + tr.y1) / 2 - centerY;
      const dx = tr.x1 - tr.x0;
      const dz = tr.y1 - tr.y0;
      const len = Math.hypot(dx, dz) + tr.width * 0.4;
      const ang = -Math.atan2(dz, dx);
      dummy.position.set(mx, topY + 0.025, mz);
      dummy.rotation.set(0, ang, 0);
      dummy.scale.set(len, 1, Math.max(0.16, tr.width));
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    inst.receiveShadow = true;
    group.add(inst);
  }

  // 2. Plated ENIG gold via rings + dark drill centers
  if (pcb.vias.length > 0) {
    const viaGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.055, 14);
    const viaInst = new THREE.InstancedMesh(viaGeo, enigGoldMat, pcb.vias.length);
    const drillGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.065, 12);
    const drillInst = new THREE.InstancedMesh(drillGeo, holeDarkMat, pcb.vias.length);
    const dummy = new THREE.Object3D();
    pcb.vias.forEach((v, i) => {
      dummy.position.set(v.x - centerX, topY + 0.03, v.y - centerY);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(v.size, 1, v.size);
      dummy.updateMatrix();
      viaInst.setMatrixAt(i, dummy.matrix);

      dummy.scale.set(Math.max(0.15, v.drill), 1, Math.max(0.15, v.drill));
      dummy.updateMatrix();
      drillInst.setMatrixAt(i, dummy.matrix);
    });
    viaInst.instanceMatrix.needsUpdate = true;
    drillInst.instanceMatrix.needsUpdate = true;
    group.add(viaInst, drillInst);
  }

  // 3. Gleaming ENIG gold pads & plated mounting-hole collars on F.Cu / THT
  const rectPads: { x: number; z: number; w: number; h: number; ang: number }[] = [];
  const circPads: { x: number; z: number; r: number; drill: number }[] = [];
  for (const fp of pcb.footprints) {
    if (fp.layer === "B.Cu") continue;
    for (const pad of fp.pads) {
      if (pad.type === "np_thru_hole") {
        // Add decorative gold annular mounting collar for mounting holes if big
        if (pad.drill >= 2.0) {
          circPads.push({ x: pad.x - centerX, z: pad.y - centerY, r: pad.drill * 0.74, drill: pad.drill * 0.5 });
        }
        continue;
      }
      if (pad.shape === "circle" || pad.type === "thru_hole") {
        circPads.push({
          x: pad.x - centerX,
          z: pad.y - centerY,
          r: Math.max(pad.w, pad.h) * 0.5,
          drill: pad.drill * 0.5,
        });
      } else {
        rectPads.push({
          x: pad.x - centerX,
          z: pad.y - centerY,
          w: pad.w,
          h: pad.h,
          ang: (pad.angle * Math.PI) / 180,
        });
      }
    }
  }

  if (rectPads.length > 0) {
    const padBox = new THREE.BoxGeometry(1, 0.055, 1);
    const padInst = new THREE.InstancedMesh(padBox, enigGoldMat, rectPads.length);
    const dummy = new THREE.Object3D();
    rectPads.forEach((p, i) => {
      dummy.position.set(p.x, topY + 0.032, p.z);
      dummy.rotation.set(0, p.ang, 0);
      dummy.scale.set(p.w, 1, p.h);
      dummy.updateMatrix();
      padInst.setMatrixAt(i, dummy.matrix);
    });
    padInst.instanceMatrix.needsUpdate = true;
    padInst.receiveShadow = true;
    group.add(padInst);
  }

  if (circPads.length > 0) {
    const ringGeo = new THREE.CylinderGeometry(1, 1, 0.06, 20);
    const ringInst = new THREE.InstancedMesh(ringGeo, enigGoldMat, circPads.length);
    const holeGeo = new THREE.CylinderGeometry(1, 1, 0.072, 18);
    const holeInst = new THREE.InstancedMesh(holeGeo, holeDarkMat, circPads.length);
    const dummy = new THREE.Object3D();
    circPads.forEach((p, i) => {
      dummy.position.set(p.x, topY + 0.034, p.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(p.r, 1, p.r);
      dummy.updateMatrix();
      ringInst.setMatrixAt(i, dummy.matrix);

      const dr = Math.max(0.01, p.drill);
      dummy.scale.set(dr, 1, dr);
      dummy.updateMatrix();
      holeInst.setMatrixAt(i, dummy.matrix);
    });
    ringInst.instanceMatrix.needsUpdate = true;
    holeInst.instanceMatrix.needsUpdate = true;
    group.add(ringInst, holeInst);
  }

  return group;
}

function makeTopMarkingTexture(title: string, sub: string, bgHex = "#1a1d22", textHex = "#cfd6df"): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 256, 256);

  ctx.fillStyle = "rgba(255,255,255,0.03)";
  for (let i = 0; i < 420; i++) {
    ctx.fillRect((i * 73) % 256, (i * 137) % 256, 2, 2);
  }

  // Pin-1 recessed dimple
  ctx.beginPath();
  ctx.arc(34, 34, 11, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(215, 224, 236, 0.38)";
  ctx.fill();

  ctx.fillStyle = textHex;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "bold 36px monospace";
  ctx.fillText(title.slice(0, 10), 128, 112);
  if (sub) {
    ctx.font = "500 22px monospace";
    ctx.fillStyle = "rgba(205, 215, 228, 0.72)";
    ctx.fillText(sub.slice(0, 14), 128, 156);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function footprintToMissingSpec(fp: PcbFootprint): MissingModelSpec {
  return {
    ref: fp.ref,
    value: fp.value,
    footprint: fp.footprint,
    package_hint: fp.package_hint,
    x: fp.cx,
    y: fp.cy,
    angle: fp.angle,
    layer: fp.layer,
    width: fp.width,
    height: fp.height,
    pad_count: fp.pads.length,
    pads: fp.pads,
  };
}

/**
 * Synthesize a photorealistic 3D component package directly from KiCad footprint pads
 * whenever a `.step`/`.wrl` 3D model is unavailable in the GLB.
 */
export function buildParametricComponent(
  spec: MissingModelSpec,
  boardTopY: number,
  centerX: number,
  centerY: number
): THREE.Group {
  const g = new THREE.Group();
  g.name = spec.ref;

  const epoxyMat = new THREE.MeshStandardMaterial({
    color: 0x1a1d22,
    roughness: 0.56,
    metalness: 0.08,
    envMapIntensity: 1.05,
  });
  const darkHousingMat = new THREE.MeshStandardMaterial({
    color: 0x20242b,
    roughness: 0.45,
    metalness: 0.05,
    envMapIntensity: 1.0,
  });
  const silverMat = new THREE.MeshStandardMaterial({
    color: 0xdbe2eb,
    metalness: 0.94,
    roughness: 0.18,
    envMapIntensity: 1.8,
  });
  const goldMat = new THREE.MeshPhysicalMaterial({
    color: 0xe8bc52,
    metalness: 0.96,
    roughness: 0.15,
    envMapIntensity: 2.0,
  });
  const ivoryMat = new THREE.MeshPhysicalMaterial({
    color: 0xe6e2d8,
    roughness: 0.36,
    metalness: 0.02,
    clearcoat: 0.18,
    envMapIntensity: 1.05,
  });
  const ceramicMat = new THREE.MeshPhysicalMaterial({
    color: 0x8f5b34,
    roughness: 0.3,
    metalness: 0.05,
    clearcoat: 0.38,
    envMapIntensity: 1.3,
  });

  const hint = spec.package_hint;
  const fullName = `${spec.ref} ${spec.value} ${spec.footprint}`.toLowerCase();
  const w = Math.max(0.8, spec.width * 0.78);
  const d = Math.max(0.8, spec.height * 0.78);
  const isBottom = spec.layer === "B.Cu";
  const bodyGroup = new THREE.Group();
  bodyGroup.rotation.y = (spec.angle * Math.PI) / 180;
  g.add(bodyGroup);

  const isButton = /boot|btn|button|sw\d|tact|push|pts645|ts04/.test(fullName);
  const isLed = /\bled\d*\b|ws2812|sk6812/.test(fullName);

  if (isButton) {
    // Tactile pushbutton: dark base + brushed steel bezel + black cylindrical actuator
    const bh = 1.4;
    const base = new THREE.Mesh(new THREE.BoxGeometry(w * 0.85, bh * 0.7, d * 0.85), epoxyMat);
    base.position.y = bh * 0.35 + 0.05;
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(w * 0.82, bh * 0.32, d * 0.82), silverMat);
    bezel.position.y = bh * 0.85;
    const plungerR = Math.min(w, d) * 0.24;
    const plunger = new THREE.Mesh(new THREE.CylinderGeometry(plungerR, plungerR, 1.1, 20), darkHousingMat);
    plunger.position.y = bh + 0.52;
    base.castShadow = true;
    bezel.castShadow = true;
    plunger.castShadow = true;
    bodyGroup.add(base, bezel, plunger);
  } else if (isLed) {
    // SMD RGB / PLCC LED package: white ceramic body + glossy translucent lens dome
    const lh = 1.3;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w * 0.85, lh, d * 0.85), ivoryMat);
    body.position.y = lh / 2 + 0.05;
    const lens = new THREE.Mesh(
      new THREE.CylinderGeometry(Math.min(w, d) * 0.32, Math.min(w, d) * 0.32, 0.25, 24),
      new THREE.MeshPhysicalMaterial({ color: 0xeff8ff, roughness: 0.1, transmission: 0.4, clearcoat: 1.0 })
    );
    lens.position.y = lh + 0.08;
    body.castShadow = true;
    bodyGroup.add(body, lens);
  } else if (hint === "crystal") {
    const h = Math.max(0.9, Math.min(2.2, Math.min(w, d) * 0.42));
    const base = new THREE.Mesh(new THREE.BoxGeometry(w * 0.9, h * 0.38, d * 0.9), epoxyMat);
    base.position.y = h * 0.2;
    const can = new THREE.Mesh(new THREE.BoxGeometry(w * 0.82, h * 0.68, d * 0.82), silverMat);
    can.position.y = h * 0.64;
    base.castShadow = true;
    can.castShadow = true;
    bodyGroup.add(base, can);
  } else if (hint === "cap_elec") {
    const r = Math.max(1.8, Math.min(w, d) * 0.46);
    const h = Math.max(4.5, r * 2.1);
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 28), epoxyMat);
    sleeve.position.y = h / 2 + 0.12;
    const capTop = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.88, r * 0.88, 0.24, 28), silverMat);
    capTop.position.y = h + 0.14;
    sleeve.castShadow = true;
    capTop.castShadow = true;
    bodyGroup.add(sleeve, capTop);
  } else if (hint === "inductor") {
    const h = Math.max(1.8, Math.min(5.0, Math.min(w, d) * 0.55));
    const tex = makeTopMarkingTexture(spec.value || spec.ref, "", "#23262c", "#d5dce6");
    const mats = [epoxyMat, epoxyMat, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.1 }), epoxyMat, epoxyMat, epoxyMat];
    const body = new THREE.Mesh(new THREE.BoxGeometry(w * 0.9, h, d * 0.9), mats);
    body.position.y = h / 2 + 0.06;
    body.castShadow = true;
    body.receiveShadow = true;
    bodyGroup.add(body);
  } else if (hint === "connector") {
    const isUsb = fullName.includes("usb");
    if (isUsb) {
      // Realistic brushed steel USB-C / Micro-USB receptacle shell + recessed dark tongue
      const h = 3.15;
      const shell = new THREE.Mesh(new THREE.BoxGeometry(w * 0.88, h, d * 0.84), silverMat);
      shell.position.y = h / 2 + 0.08;
      const cavity = new THREE.Mesh(new THREE.BoxGeometry(w * 0.68, h * 0.45, d * 0.22), darkHousingMat);
      cavity.position.set(0, h * 0.5, -d * 0.35);
      shell.castShadow = true;
      shell.receiveShadow = true;
      bodyGroup.add(shell, cavity);
    } else {
      // Realistic shrouded JST / PicoBlade / PinHeader housing: floor + 3 U-walls + gold pins inside!
      const h = Math.max(2.6, Math.min(4.6, Math.min(w, d) * 0.65));
      const wallT = Math.max(0.45, Math.min(w, d) * 0.12);
      const housingMat = fullName.includes("black") || fullName.includes("header") ? darkHousingMat : ivoryMat;

      const base = new THREE.Mesh(new THREE.BoxGeometry(w * 0.88, 0.75, d * 0.86), housingMat);
      base.position.y = 0.42;
      const backWall = new THREE.Mesh(new THREE.BoxGeometry(w * 0.88, h, wallT), housingMat);
      backWall.position.set(0, h / 2 + 0.05, -d * 0.43 + wallT / 2);
      const leftWall = new THREE.Mesh(new THREE.BoxGeometry(wallT, h, d * 0.86), housingMat);
      leftWall.position.set(-w * 0.44 + wallT / 2, h / 2 + 0.05, 0);
      const rightWall = new THREE.Mesh(new THREE.BoxGeometry(wallT, h, d * 0.86), housingMat);
      rightWall.position.set(w * 0.44 - wallT / 2, h / 2 + 0.05, 0);
      const frontLip = new THREE.Mesh(new THREE.BoxGeometry(w * 0.88, h * 0.35, wallT * 0.8), housingMat);
      frontLip.position.set(0, h * 0.2, d * 0.43 - wallT * 0.4);
      [base, backWall, leftWall, rightWall, frontLip].forEach((m) => {
        m.castShadow = true;
        m.receiveShadow = true;
      });
      bodyGroup.add(base, backWall, leftWall, rightWall, frontLip);

      // Gleaming gold contact pins inside the shroud
      const signalPads = spec.pads.filter((p) => p.type !== "np_thru_hole").slice(0, 20);
      signalPads.forEach((pad) => {
        const dx = pad.x - spec.x;
        const dz = pad.y - spec.y;
        const pin = new THREE.Mesh(new THREE.BoxGeometry(0.38, h * 0.72, 0.38), goldMat);
        pin.position.set(dx * 0.82, h * 0.44, dz * 0.65);
        pin.castShadow = true;
        g.add(pin);
      });
    }
  } else if (hint === "mlcc" || hint === "resistor" || hint === "chip") {
    const h = Math.max(0.42, Math.min(1.2, Math.min(w, d) * 0.5));
    const body = new THREE.Mesh(new THREE.BoxGeometry(w * 0.56, h, d * 0.76), hint === "mlcc" ? ceramicMat : epoxyMat);
    body.position.y = h / 2 + 0.05;
    body.castShadow = true;
    const capW = w * 0.2;
    const leftCap = new THREE.Mesh(new THREE.BoxGeometry(capW, h * 1.03, d * 0.8), silverMat);
    leftCap.position.set(-w * 0.31, h / 2 + 0.05, 0);
    const rightCap = new THREE.Mesh(new THREE.BoxGeometry(capW, h * 1.03, d * 0.8), silverMat);
    rightCap.position.set(w * 0.31, h / 2 + 0.05, 0);
    bodyGroup.add(body, leftCap, rightCap);
  } else {
    // IC packages: QFP / SOIC / QFN / SOT / Diode
    const isLarge = hint === "qfp" || spec.pad_count >= 24;
    const h = isLarge ? 1.35 : hint === "qfn" ? 0.85 : 1.25;
    const bodyScale = hint === "qfn" ? 0.82 : 0.64;
    const tex = makeTopMarkingTexture(spec.ref, spec.value || hint.toUpperCase());
    const topMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.52, metalness: 0.08, envMapIntensity: 1.05 });
    const bodyMats = [epoxyMat, epoxyMat, topMat, epoxyMat, epoxyMat, epoxyMat];
    const body = new THREE.Mesh(new THREE.BoxGeometry(w * bodyScale, h, d * bodyScale), bodyMats);
    body.position.y = h / 2 + (hint === "qfn" ? 0.05 : 0.14);
    body.castShadow = true;
    body.receiveShadow = true;
    bodyGroup.add(body);

    // Individual gleaming silver metallic gull-wing / QFN leads aligned to every real pad
    spec.pads.slice(0, 128).forEach((pad) => {
      if (pad.type === "np_thru_hole") return;
      const dx = pad.x - spec.x;
      const dz = pad.y - spec.y;
      if (Math.hypot(dx, dz) < Math.min(w, d) * 0.18) return;
      const lw = Math.max(0.16, Math.min(pad.w * 0.58, 0.7));
      const ld = Math.max(0.16, Math.min(pad.h * 0.58, 0.7));
      const leadH = hint === "qfn" ? 0.24 : 0.52;
      const lead = new THREE.Mesh(new THREE.BoxGeometry(lw, leadH, ld), silverMat);
      lead.position.set(dx, leadH / 2 + 0.03, dz);
      lead.castShadow = true;
      g.add(lead);
    });
  }

  g.position.set(spec.x - centerX, isBottom ? -0.05 : boardTopY, spec.y - centerY);
  if (isBottom) {
    g.rotation.z = Math.PI;
  }
  return g;
}
