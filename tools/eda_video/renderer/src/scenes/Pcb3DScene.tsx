import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { easeInOutCubic, easeOutBack, easeOutCubic, lerp, rangeProgress } from "../easing";
import type { Manifest, SceneSpec } from "../types";
import {
  buildBoardCopperDetail,
  buildParametricComponent,
  buildStudioEnvironment,
  footprintToMissingSpec,
  upgradeKiCadMaterials,
} from "./pcb3dMaterials";

interface AnimPart {
  obj: THREE.Object3D;
  baseY: number;
  ref: string;
  waveIndex: number;
}

interface CalloutPos {
  ref: string;
  label: string;
  x: number;
  y: number;
  visible: boolean;
}

interface Pcb3DSceneProps {
  manifest: Manifest;
  scene: SceneSpec;
  progress: number;
  onReady?: () => void;
}

function refOrder(ref: string): number {
  const m = ref.match(/^([A-Za-z]+)/);
  const p = (m ? m[1] : ref).toUpperCase();
  if (p === "U" || p === "IC" || p === "MCU" || p === "RP") return 0;
  if (p === "L" || p === "Y" || p === "X" || p === "CRYSTAL") return 1;
  if (p === "D" || p === "Q" || p === "LED") return 2;
  if (p === "J" || p === "P" || p === "USB" || p === "SWD" || p === "LOADCELL") return 3;
  if (p === "C") return 4;
  return 5;
}

export const Pcb3DScene: React.FC<Pcb3DSceneProps> = ({ manifest, scene, progress, onReady }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<{
    renderer: THREE.WebGLRenderer;
    composer: EffectComposer;
    threeScene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    boardPivot: THREE.Group;
    animParts: AnimPart[];
    particles: THREE.Points;
    boardRadius: number;
    calloutTargets: { ref: string; label: string; worldPos: THREE.Vector3 }[];
    renderFrame: (p: number) => CalloutPos[];
  } | null>(null);

  const [callouts, setCallouts] = useState<CalloutPos[]>([]);
  const [heroCrossfade, setHeroCrossfade] = useState(0);

  // Initialize Three.js WebGL2 Studio Stage once when manifest changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !manifest.pcb) return;
    let disposed = false;

    const width = 1920;
    const height = 1080;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: true,
    });
    renderer.setSize(width, height, false);
    renderer.setPixelRatio(1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const threeScene = new THREE.Scene();
    // Rich cobalt/blueprint studio gradient backdrop painted as a crisp canvas texture
    const bgCanvas = document.createElement("canvas");
    bgCanvas.width = 1920;
    bgCanvas.height = 1080;
    const bgCtx = bgCanvas.getContext("2d")!;
    const lin = bgCtx.createLinearGradient(0, 0, 1920, 1080);
    lin.addColorStop(0, "#071a42");
    lin.addColorStop(0.5, "#0d2c6b");
    lin.addColorStop(1, "#06163a");
    bgCtx.fillStyle = lin;
    bgCtx.fillRect(0, 0, 1920, 1080);
    const radGlow = bgCtx.createRadialGradient(960, 560, 40, 960, 560, 880);
    radGlow.addColorStop(0, "rgba(56, 154, 255, 0.44)");
    radGlow.addColorStop(0.52, "rgba(24, 86, 192, 0.18)");
    radGlow.addColorStop(1, "rgba(4, 14, 36, 0.0)");
    bgCtx.fillStyle = radGlow;
    bgCtx.fillRect(0, 0, 1920, 1080);
    // Faint architectural blueprint grid on the studio backdrop
    bgCtx.strokeStyle = "rgba(115, 195, 255, 0.065)";
    bgCtx.lineWidth = 1;
    for (let x = 0; x <= 1920; x += 96) {
      bgCtx.beginPath();
      bgCtx.moveTo(x, 0);
      bgCtx.lineTo(x, 1080);
      bgCtx.stroke();
    }
    for (let y = 0; y <= 1080; y += 96) {
      bgCtx.beginPath();
      bgCtx.moveTo(0, y);
      bgCtx.lineTo(1920, y);
      bgCtx.stroke();
    }
    const bgTex = new THREE.CanvasTexture(bgCanvas);
    bgTex.colorSpace = THREE.SRGBColorSpace;
    threeScene.background = bgTex;

    const envTex = buildStudioEnvironment(renderer);
    threeScene.environment = envTex;

    const camera = new THREE.PerspectiveCamera(32, width / height, 0.5, 2000);

    // Rich Studio 3-Point Lighting + Soft Contact Shadow Light
    const keyLight = new THREE.DirectionalLight(0xfffaf0, 2.75);
    keyLight.position.set(-55, 95, 65);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.radius = 4;
    threeScene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x74d1ff, 2.0);
    rimLight.position.set(70, 48, -65);
    threeScene.add(rimLight);

    const fillLight = new THREE.DirectionalLight(0xd9ecff, 1.15);
    fillLight.position.set(45, 55, 70);
    threeScene.add(fillLight);

    const hemi = new THREE.HemisphereLight(0xd8ecff, 0x0c2458, 0.85);
    threeScene.add(hemi);

    // Subtle royal-blue studio floor disc + soft contact shadow beneath PCB
    const floorDisc = new THREE.Mesh(
      new THREE.CircleGeometry(260, 64),
      new THREE.MeshStandardMaterial({
        color: 0x0a2356,
        roughness: 0.42,
        metalness: 0.18,
        transparent: true,
        opacity: 0.65,
      })
    );
    floorDisc.rotation.x = -Math.PI / 2;
    floorDisc.position.y = -0.5;
    floorDisc.receiveShadow = true;
    threeScene.add(floorDisc);

    // Subtle blueprint technical ring under the board on the studio floor
    const ringGeo = new THREE.RingGeometry(48, 48.35, 96);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x5cc8ff,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
    });
    const studioRing = new THREE.Mesh(ringGeo, ringMat);
    studioRing.rotation.x = -Math.PI / 2;
    studioRing.position.y = -0.42;
    threeScene.add(studioRing);

    // Subtle floating ambient studio particles (royal blue/cyan bokeh specks)
    const pCount = 140;
    const pPos = new Float32Array(pCount * 3);
    for (let i = 0; i < pCount; i++) {
      const ang = (i * 2.39996) % (Math.PI * 2);
      const rad = 28 + ((i * 19.7) % 110);
      pPos[i * 3] = Math.cos(ang) * rad;
      pPos[i * 3 + 1] = 2 + ((i * 7.3) % 44);
      pPos[i * 3 + 2] = Math.sin(ang) * rad;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
    const pMat = new THREE.PointsMaterial({
      color: 0x7fd8ff,
      size: 0.55,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const particles = new THREE.Points(pGeo, pMat);
    threeScene.add(particles);

    const boardPivot = new THREE.Group();
    threeScene.add(boardPivot);

    // Post-processing: crisp render + restrained specular bloom strictly on metallic highlights
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(threeScene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(width, height), 0.10, 0.35, 0.98);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());

    const pcb = manifest.pcb;
    const [bMinX, bMinY, bMaxX, bMaxY] = pcb.board_bbox;
    const centerX = (bMinX + bMaxX) / 2;
    const centerY = (bMinY + bMaxY) / 2;
    const boardW = Math.max(10, bMaxX - bMinX);
    const boardH = Math.max(10, bMaxY - bMinY);
    const boardRadius = Math.hypot(boardW, boardH) * 0.52;
    const topY = pcb.thickness_mm || 1.6;
    const ringScale = (boardRadius * 1.24) / 48;
    studioRing.scale.set(ringScale, ringScale, 1);

    // Fit shadow camera tightly to board bounds for ultra-crisp contact shadows
    const sExt = boardRadius * 1.6;
    keyLight.shadow.camera.left = -sExt;
    keyLight.shadow.camera.right = sExt;
    keyLight.shadow.camera.top = sExt;
    keyLight.shadow.camera.bottom = -sExt;
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 350;
    keyLight.shadow.camera.updateProjectionMatrix();

    const finishSetup = (animParts: AnimPart[]) => {
      if (disposed) return;

      // Sort parts into clean staggered assembly waves
      animParts.sort((a, b) => refOrder(a.ref) - refOrder(b.ref) || a.ref.localeCompare(b.ref));
      animParts.forEach((p, idx) => {
        p.waveIndex = idx;
      });

      // Pick up to 4 notable components for subtle 3D callout labels during hero orbit
      const calloutTargets: { ref: string; label: string; worldPos: THREE.Vector3 }[] = [];
      const notable = pcb.footprints
        .filter((fp) => fp.package_hint !== "hole" && fp.package_hint !== "resistor" && fp.package_hint !== "mlcc")
        .slice(0, 4);
      for (const fp of notable) {
        calloutTargets.push({
          ref: fp.ref,
          label: fp.value ? `${fp.ref} · ${fp.value.slice(0, 16)}` : fp.ref,
          worldPos: new THREE.Vector3(fp.cx - centerX, topY + 2.8, fp.cy - centerY),
        });
      }

      const renderFrame = (p: number): CalloutPos[] => {
        // Phase 1 (0.00 -> 0.36): 3D components descend into pads in staggered waves
        const assemblyP = rangeProgress(p, 0.04, 0.36);
        const totalParts = Math.max(1, animParts.length);
        const dropHeight = Math.max(18, boardRadius * 0.72);

        for (const part of animParts) {
          const t0 = (part.waveIndex / totalParts) * 0.68;
          const t1 = Math.min(1, t0 + 0.32);
          const local = rangeProgress(assemblyP, t0, t1);
          if (local <= 0.001) {
            part.obj.visible = false;
          } else {
            part.obj.visible = true;
            const eased = easeOutBack(local, 0.55);
            part.obj.position.y = part.baseY + (1 - Math.min(1.06, eased)) * dropHeight;
          }
        }

        // Camera choreography:
        // 0.00 -> 0.36: High overview easing down into iconic 32° hero studio isometric view
        // 0.36 -> 0.82: Smooth sweeping macro orbit around front corners (matching reference hero composition!)
        // 0.82 -> 1.00: Gentle pull-back & hero settle
        const distBase = boardRadius * 2.55;
        let azimuth: number;
        let elevation: number;
        let dist: number;
        let lookY = topY * 0.6;

        if (p < 0.36) {
          const t = easeInOutCubic(p / 0.36);
          azimuth = lerp(-0.52, -0.68, t);
          elevation = lerp(1.02, 0.50, t);
          dist = lerp(distBase * 1.15, distBase * 0.96, t);
        } else if (p < 0.82) {
          const t = easeInOutCubic((p - 0.36) / 0.46);
          azimuth = lerp(-0.68, 0.78, t);
          elevation = lerp(0.50, 0.40, Math.sin(t * Math.PI) * 0.6 + t * 0.25);
          dist = lerp(distBase * 0.96, distBase * 0.84, Math.sin(t * Math.PI));
        } else {
          const t = easeOutCubic((p - 0.82) / 0.18);
          azimuth = lerp(0.78, 0.58, t);
          elevation = lerp(0.47, 0.54, t);
          dist = lerp(distBase * 0.96, distBase * 1.04, t);
        }

        camera.position.set(
          Math.sin(azimuth) * Math.cos(elevation) * dist,
          Math.sin(elevation) * dist + lookY,
          Math.cos(azimuth) * Math.cos(elevation) * dist
        );
        camera.lookAt(0, lookY, 0);

        particles.rotation.y = p * 0.45;
        composer.render();

        // Project 3D callout points to 1920x1080 screen coordinates during orbit phase
        const showCallouts = p > 0.40 && p < 0.86;
        if (!showCallouts) return [];
        const projected: CalloutPos[] = [];
        for (const ct of calloutTargets) {
          const v = ct.worldPos.clone().project(camera);
          const sx = (v.x * 0.5 + 0.5) * width;
          const sy = (-v.y * 0.5 + 0.5) * height;
          projected.push({
            ref: ct.ref,
            label: ct.label,
            x: sx,
            y: sy,
            visible: v.z < 1 && sx > 160 && sx < width - 220 && sy > 200 && sy < height - 180,
          });
        }
        return projected;
      };

      engineRef.current = {
        renderer,
        composer,
        threeScene,
        camera,
        boardPivot,
        animParts,
        particles,
        boardRadius,
        calloutTargets,
        renderFrame,
      };
      setCallouts(renderFrame(progress));
      onReady?.();
    };

    const addSynthesizedFallbacks = (existingRefs: Set<string>, animParts: AnimPart[]) => {
      for (const fp of pcb.footprints || []) {
        if (fp.package_hint === "hole" || existingRefs.has(fp.ref)) continue;
        const spec = footprintToMissingSpec(fp);
        const model = buildParametricComponent(spec, topY, centerX, centerY);
        boardPivot.add(model);
        animParts.push({ obj: model, baseY: model.position.y, ref: fp.ref, waveIndex: 0 });
      }
    };

    // Always add raised 3D copper traces, vias, and gleaming ENIG gold pads on top of the board
    const copperDetail = buildBoardCopperDetail(pcb, topY, centerX, centerY);
    boardPivot.add(copperDetail);

    const glbUrl = manifest.assets.glb_url;
    if (glbUrl) {
      const loader = new GLTFLoader();
      loader.load(
        glbUrl,
        (gltf) => {
          if (disposed) return;
          const root = gltf.scene;
          upgradeKiCadMaterials(root);

          // KiCad GLB is in meters; scale to mm and center horizontally on (0, 0, 0)
          const glbGroup = new THREE.Group();
          root.scale.setScalar(1000);
          root.position.set(-centerX, 0, -centerY);
          glbGroup.add(root);
          boardPivot.add(glbGroup);

          const fpRefSet = new Set(pcb.footprints.map((f) => f.ref));
          const foundRefs = new Set<string>();
          const animParts: AnimPart[] = [];

          // KiCad places each footprint 3D model as a named node under the scene root
          root.traverse((node) => {
            if (node.name && fpRefSet.has(node.name) && !foundRefs.has(node.name)) {
              foundRefs.add(node.name);
              animParts.push({
                obj: node,
                baseY: node.position.y,
                ref: node.name,
                waveIndex: 0,
              });
            }
          });

          // Note: GLB nodes live inside `root` (scale 1000), so wrap dropHeight scaling cleanly!
          // Actually, normalize `animParts` inside GLB vs outside GLB by dividing GLB baseY drop:
          // Easier & cleaner: re-parent nothing; instead store scale factor on userData!
          for (const part of animParts) {
            part.obj.userData.__isGlbMeters = true;
          }

          addSynthesizedFallbacks(foundRefs, animParts);

          // Patch dropHeight scaling for GLB meter-space nodes
          const origFinish = () => {
            // Re-run with meter-aware drop inside finishSetup
            animParts.sort((a, b) => refOrder(a.ref) - refOrder(b.ref) || a.ref.localeCompare(b.ref));
            animParts.forEach((p, idx) => {
              p.waveIndex = idx;
            });
            const calloutTargets = pcb.footprints
              .filter((fp) => fp.package_hint !== "hole" && fp.package_hint !== "resistor" && fp.package_hint !== "mlcc")
              .slice(0, 4)
              .map((fp) => ({
                ref: fp.ref,
                label: fp.value ? `${fp.ref} · ${fp.value.slice(0, 16)}` : fp.ref,
                worldPos: new THREE.Vector3(fp.cx - centerX, topY + 2.8, fp.cy - centerY),
              }));

            const renderFrame = (p: number): CalloutPos[] => {
              const assemblyP = rangeProgress(p, 0.04, 0.36);
              const totalParts = Math.max(1, animParts.length);
              const dropMm = Math.max(18, boardRadius * 0.72);

              for (const part of animParts) {
                const t0 = (part.waveIndex / totalParts) * 0.68;
                const t1 = Math.min(1, t0 + 0.32);
                const local = rangeProgress(assemblyP, t0, t1);
                if (local <= 0.001) {
                  part.obj.visible = false;
                } else {
                  part.obj.visible = true;
                  const eased = easeOutBack(local, 0.55);
                  const factor = part.obj.userData.__isGlbMeters ? 0.001 : 1.0;
                  part.obj.position.y = part.baseY + (1 - Math.min(1.06, eased)) * dropMm * factor;
                }
              }

              const distBase = boardRadius * 2.48;
              let azimuth: number;
              let elevation: number;
              let dist: number;
              const lookY = topY * 0.65;

              if (p < 0.36) {
                const t = easeInOutCubic(p / 0.36);
                azimuth = lerp(-0.52, -0.68, t);
                elevation = lerp(1.00, 0.48, t);
                dist = lerp(distBase * 1.14, distBase * 0.94, t);
              } else if (p < 0.82) {
                const t = easeInOutCubic((p - 0.36) / 0.46);
                azimuth = lerp(-0.68, 0.78, t);
                elevation = lerp(0.48, 0.38, Math.sin(t * Math.PI) * 0.65 + t * 0.22);
                dist = lerp(distBase * 0.94, distBase * 0.82, Math.sin(t * Math.PI));
              } else {
                const t = easeOutCubic((p - 0.82) / 0.18);
                azimuth = lerp(0.78, 0.58, t);
                elevation = lerp(0.45, 0.52, t);
                dist = lerp(distBase * 0.94, distBase * 1.02, t);
              }

              camera.position.set(
                Math.sin(azimuth) * Math.cos(elevation) * dist,
                Math.sin(elevation) * dist + lookY,
                Math.cos(azimuth) * Math.cos(elevation) * dist
              );
              camera.lookAt(0, lookY, 0);
              particles.rotation.y = p * 0.45;
              composer.render();

              const showCallouts = p > 0.42 && p < 0.86;
              if (!showCallouts) return [];
              const rawProjected = calloutTargets
                .map((ct) => {
                  const v = ct.worldPos.clone().project(camera);
                  const sx = (v.x * 0.5 + 0.5) * width;
                  const sy = (-v.y * 0.5 + 0.5) * height;
                  return {
                    ref: ct.ref,
                    label: ct.label,
                    x: sx,
                    y: sy,
                    visible: v.z < 1 && sx > 220 && sx < width - 240 && sy > 230 && sy < height - 180,
                  };
                })
                .filter((c) => c.visible)
                .sort((a, b) => a.y - b.y);
              // Prevent overlapping callout pills
              for (let i = 1; i < rawProjected.length; i++) {
                const prev = rawProjected[i - 1];
                const cur = rawProjected[i];
                if (Math.abs(cur.x - prev.x) < 220 && cur.y - prev.y < 44) {
                  cur.y = prev.y + 44;
                }
              }
              return rawProjected;
            };

            engineRef.current = {
              renderer,
              composer,
              threeScene,
              camera,
              boardPivot,
              animParts,
              particles,
              boardRadius,
              calloutTargets,
              renderFrame,
            };
            setCallouts(renderFrame(progress));
            onReady?.();
          };
          origFinish();
        },
        undefined,
        () => {
          // Pure parametric fallback if GLB failed to load
          const boardMesh = new THREE.Mesh(
            new THREE.BoxGeometry(boardW, topY, boardH),
            new THREE.MeshPhysicalMaterial({
              color: 0x0d5c2e,
              roughness: 0.22,
              metalness: 0.06,
              clearcoat: 1.0,
              clearcoatRoughness: 0.07,
              envMapIntensity: 1.6,
            })
          );
          boardMesh.position.y = topY / 2;
          boardMesh.castShadow = true;
          boardMesh.receiveShadow = true;
          boardPivot.add(boardMesh);
          const animParts: AnimPart[] = [];
          addSynthesizedFallbacks(new Set(), animParts);
          finishSetup(animParts);
        }
      );
    } else {
      // No GLB provided: synthesize full board + components
      const boardMesh = new THREE.Mesh(
        new THREE.BoxGeometry(boardW, topY, boardH),
        new THREE.MeshPhysicalMaterial({
          color: 0x0d5c2e,
          roughness: 0.22,
          metalness: 0.06,
          clearcoat: 1.0,
          clearcoatRoughness: 0.07,
          envMapIntensity: 1.6,
        })
      );
      boardMesh.position.y = topY / 2;
      boardMesh.castShadow = true;
      boardMesh.receiveShadow = true;
      boardPivot.add(boardMesh);
      const animParts: AnimPart[] = [];
      addSynthesizedFallbacks(new Set(), animParts);
      finishSetup(animParts);
    }

    return () => {
      disposed = true;
      bgTex.dispose();
      envTex.dispose();
      composer.dispose();
      renderer.dispose();
      engineRef.current = null;
    };
  }, [manifest]);

  // Deterministic per-frame seek
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    setCallouts(eng.renderFrame(progress));

    // Only cross-dissolve to KiCad ray-traced hero render if there are NO missing 3D models
    // (otherwise our Three.js studio render with synthesized 3D packages is more complete!)
    const canHero =
      Boolean(scene.use_hero_raytrace) &&
      Boolean(manifest.assets.hero_render_url) &&
      (manifest.pcb?.missing_3d_models?.length ?? 0) === 0;
    setHeroCrossfade(canHero ? easeInOutCubic(rangeProgress(progress, 0.82, 0.92)) : 0);
  }, [progress, scene.use_hero_raytrace, manifest.assets.hero_render_url, manifest.pcb]);

  const heroScale = 1.0 + 0.05 * rangeProgress(progress, 0.82, 1.0);

  return (
    <div style={{ position: "absolute", inset: 0 }}>
      {/* Soft radial studio spotlight behind 3D PCB */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background:
            "radial-gradient(960px 620px at 50% 54%, rgba(72, 158, 255, 0.34) 0%, rgba(18, 62, 148, 0.16) 52%, transparent 80%)",
          pointerEvents: "none",
        }}
      />

      {/* WebGL2 Studio PBR Canvas */}
      <canvas
        ref={canvasRef}
        width={1920}
        height={1080}
        style={{
          position: "absolute",
          inset: 0,
          width: 1920,
          height: 1080,
          opacity: 1 - heroCrossfade,
        }}
      />

      {/* Optional KiCad High-Quality Ray-Traced Hero Cross-Dissolve */}
      {heroCrossfade > 0.01 && manifest.assets.hero_render_url && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            opacity: heroCrossfade,
            pointerEvents: "none",
          }}
        >
          <img
            src={manifest.assets.hero_render_url}
            alt="Ray-traced 3D PCB Hero"
            style={{
              width: "86%",
              height: "86%",
              objectFit: "contain",
              transform: `scale(${heroScale.toFixed(4)})`,
              filter: "drop-shadow(0 28px 46px rgba(2, 10, 28, 0.65))",
            }}
          />
        </div>
      )}

      {/* 3D Projected Component Callout Badges */}
      {heroCrossfade < 0.3 &&
        callouts
          .filter((c) => c.visible)
          .map((c) => (
            <div
              key={c.ref}
              className="mono"
              style={{
                position: "absolute",
                left: c.x,
                top: c.y,
                transform: "translate(-50%, -135%)",
                padding: "5px 11px",
                borderRadius: 8,
                background: "rgba(5, 19, 49, 0.84)",
                border: "1px solid rgba(111, 227, 255, 0.55)",
                color: "#eaf7ff",
                fontSize: 13,
                fontWeight: 700,
                whiteSpace: "nowrap",
                boxShadow: "0 8px 20px rgba(0, 8, 26, 0.55)",
                pointerEvents: "none",
              }}
            >
              {c.label}
            </div>
          ))}
    </div>
  );
};

export function getPcb3DTelemetry(progress: number): { label: string; sub?: string } {
  if (progress < 0.36) {
    return { label: "3D Component Assembly", sub: "Populating board packages onto pads" };
  }
  if (progress < 0.82) {
    return { label: "3D Studio Inspection", sub: "Soldermask · ENIG Pads · Copper Traces" };
  }
  return { label: "Production PCB Ready", sub: "BoltzPCB · Agent-EDA" };
}
