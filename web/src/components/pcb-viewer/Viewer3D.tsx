import React, { useRef, useEffect, useCallback, useState, type JSX } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RotateCcw } from 'lucide-react';
import type {
  PCBData,
  VisibilityState,
  Footprint,
  SolderMaskColor,
  SurfaceFinish,
  CameraPreset,
  ActiveTool,
  ThemeMode,
  MeasurementPoint,
  MeasurementResult
} from './types';
import { buildPCB3DScene, type BuiltPCBScene } from './geometryBuilders';
import { findSnapTarget, calculateMeasurement, createMeasurementLabelTexture } from './measurementUtils';
import { MeasurementOverlayHUD } from './MeasurementOverlayHUD';

export interface Viewer3DProps {
  pcbData: PCBData;
  visibility: VisibilityState;
  solderMaskColor: SolderMaskColor;
  surfaceFinish: SurfaceFinish;
  theme?: ThemeMode;
  cameraPreset?: CameraPreset;
  resetKey?: number;
  activeTool: ActiveTool;
  hoveredNet: number | null;
  selectedNet: number | null;
  selectedComponent: Footprint | null;
  onHoverNet: (netId: number | null, netName?: string | null) => void;
  onSelectNet: (netId: number | null, netName?: string | null) => void;
  onSelectComponent: (fp: Footprint | null) => void;
  onMeasureComplete?: (result: MeasurementResult | null) => void;
}

export function Viewer3D({
  pcbData,
  visibility,
  solderMaskColor,
  surfaceFinish,
  theme = 'dark',
  cameraPreset = 'iso',
  resetKey,
  activeTool,
  selectedComponent,
  onSelectNet,
  onSelectComponent,
  onMeasureComplete
}: Viewer3DProps): JSX.Element {
  const isLight = theme === 'light';
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const builtSceneRef = useRef<BuiltPCBScene | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const raycasterRef = useRef(new THREE.Raycaster());
  const mouseRef = useRef(new THREE.Vector2(-1000, -1000));

  const [measureStart, setMeasureStart] = useState<MeasurementPoint | null>(null);
  const [measureCurrent, setMeasureCurrent] = useState<MeasurementPoint | null>(null);
  const [measureResult, setMeasureResult] = useState<MeasurementResult | null>(null);
  const [hoveredSnap, setHoveredSnap] = useState<string | null>(null);
  const measureGroupRef = useRef<THREE.Group | null>(null);

  const focusOnTarget = useCallback((targetX: number, targetY: number, targetZ = 0, distance = 35) => {
    if (!cameraRef.current || !controlsRef.current || !pcbData) return;
    const controls = controlsRef.current;
    const camera = cameraRef.current;

    const { bounds } = pcbData;
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cy = (bounds.minY + bounds.maxY) / 2;

    const endTarget = new THREE.Vector3(targetX - cx, -(targetY - cy), targetZ);
    const endPos = new THREE.Vector3(endTarget.x, endTarget.y - distance * 0.8, endTarget.z + distance);
    const startPos = camera.position.clone();
    const startTarget = controls.target.clone();

    let t = 0;
    const duration = 25;

    const anim = () => {
      t++;
      const progress = Math.min(1, t / duration);
      const ease = progress < 0.5 ? 4 * progress * progress * progress : 1 - Math.pow(-2 * progress + 2, 3) / 2;

      camera.position.lerpVectors(startPos, endPos, ease);
      controls.target.lerpVectors(startTarget, endTarget, ease);
      controls.update();

      if (progress < 1) {
        requestAnimationFrame(anim);
      }
    };
    anim();
  }, [pcbData]);

  const resetCamera = useCallback(() => {
    if (!cameraRef.current || !controlsRef.current || !pcbData) return;
    const { bounds, boardThickness } = pcbData;
    const bt = boardThickness || 1.6;
    const diag = Math.hypot(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY);
    const dist = Math.max(diag * 1.35, 35);

    const camera = cameraRef.current;
    const controls = controlsRef.current;

    const startPos = camera.position.clone();
    const startTarget = controls.target.clone();

    const endTarget = new THREE.Vector3(0, 0, -bt / 2);
    const endPos = new THREE.Vector3(dist * 0.6, -dist * 0.65, dist * 0.7);

    let t = 0;
    const duration = 22;

    const anim = () => {
      t++;
      const progress = Math.min(1, t / duration);
      const ease = progress < 0.5 ? 4 * progress * progress * progress : 1 - Math.pow(-2 * progress + 2, 3) / 2;

      camera.position.lerpVectors(startPos, endPos, ease);
      controls.target.lerpVectors(startTarget, endTarget, ease);
      controls.update();

      if (progress < 1) {
        requestAnimationFrame(anim);
      }
    };
    anim();
  }, [pcbData]);

  useEffect(() => {
    if (resetKey !== undefined && resetKey > 0) {
      resetCamera();
    }
  }, [resetKey, resetCamera]);

  const zoomByFactor = useCallback((factor: number) => {
    if (!cameraRef.current || !controlsRef.current) return;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    const offset = camera.position.clone().sub(controls.target);
    offset.multiplyScalar(factor);
    camera.position.copy(controls.target).add(offset);
    controls.update();
  }, []);

  const applyCameraPreset = useCallback(
    (preset: CameraPreset) => {
      if (!cameraRef.current || !controlsRef.current || !pcbData) return;
      const { bounds, boardThickness } = pcbData;
      const bt = boardThickness || 1.6;
      const diag = Math.hypot(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY);
      const dist = Math.max(diag * 1.35, 35);

      const camera = cameraRef.current;
      const controls = controlsRef.current;
      controls.target.set(0, 0, -bt / 2);

      switch (preset) {
        case 'top':
          camera.position.set(0, 0, dist);
          camera.up.set(0, 1, 0);
          break;
        case 'bottom':
          camera.position.set(0, 0, -dist);
          camera.up.set(0, -1, 0);
          break;
        case 'iso':
          camera.position.set(dist * 0.6, -dist * 0.65, dist * 0.7);
          camera.up.set(0, 0, 1);
          break;
        case 'front':
          camera.position.set(0, -dist, 0);
          camera.up.set(0, 0, 1);
          break;
        case 'right':
          camera.position.set(dist, 0, 0);
          camera.up.set(0, 0, 1);
          break;
      }
      controls.update();
    },
    [pcbData]
  );

  useEffect(() => {
    if (selectedComponent) {
      focusOnTarget(selectedComponent.x, selectedComponent.y, 0, 25);
    }
  }, [selectedComponent, focusOnTarget]);

  useEffect(() => {
    applyCameraPreset(cameraPreset);
  }, [cameraPreset, applyCameraPreset]);

  useEffect(() => {
    if (!builtSceneRef.current) return;
    const { layers } = builtSceneRef.current;
    layers.board.visible = visibility.board;
    layers.components.visible = visibility.components;
    layers.pads.visible = visibility.pads;
    layers.topCopper.visible = visibility.topCopper && visibility.traces;
    layers.bottomCopper.visible = visibility.bottomCopper && visibility.traces;
    layers.innerCopper.visible = visibility.innerCopper && visibility.traces;
    layers.vias.visible = visibility.vias;
    layers.silkscreen.visible = visibility.silkscreen;
    layers.copperZones.visible = visibility.copperZones;
    layers.ratsnest.visible = visibility.ratsnest;
    layers.labels.visible = visibility.labels;
  }, [visibility]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !pcbData) return;

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 600;
    const { bounds, boardThickness } = pcbData;
    const bt = boardThickness || 1.6;
    const isLight = theme === 'light';

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const bgCanvas = document.createElement('canvas');
    bgCanvas.width = 512;
    bgCanvas.height = 512;
    const bgCtx = bgCanvas.getContext('2d')!;
    const bgGrad = bgCtx.createLinearGradient(0, 0, 0, 512);

    if (isLight) {
      bgGrad.addColorStop(0, '#9BA1B7');
      bgGrad.addColorStop(1, '#666C82');
    } else {
      bgGrad.addColorStop(0, '#1E293B');
      bgGrad.addColorStop(1, '#090D16');
    }

    bgCtx.fillStyle = bgGrad;
    bgCtx.fillRect(0, 0, 512, 512);
    const bgTexture = new THREE.CanvasTexture(bgCanvas);
    scene.background = bgTexture;

    const gridSize = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) * 2.8;
    const gridDivisions = Math.max(10, Math.floor(gridSize / 5));
    const gridColor1 = isLight ? 0xCBD5E1 : 0x334155;
    const gridColor2 = isLight ? 0xE2E8F0 : 0x1E293B;
    const gridHelper = new THREE.GridHelper(gridSize, gridDivisions, gridColor1, gridColor2);
    gridHelper.rotation.x = Math.PI / 2;
    gridHelper.position.set(0, 0, -bt - 0.2);
    scene.add(gridHelper);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 2000);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
      logarithmicDepthBuffer: true
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = isLight ? 1.15 : 1.08;
    renderer.shadowMap.enabled = false;

    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.outline = 'none';
    renderer.domElement.style.touchAction = 'none';

    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.screenSpacePanning = true;
    controls.zoomSpeed = 1.15;
    controls.rotateSpeed = 0.8;
    controls.minDistance = 0.5;
    controls.maxDistance = 1500;
    controls.target.set(0, 0, -bt / 2);
    controlsRef.current = controls;

    const ambientLight = new THREE.AmbientLight(0xFFFFFF, isLight ? 0.85 : 0.72);
    scene.add(ambientLight);

    const hemiLight = new THREE.HemisphereLight(
      isLight ? 0xFFFFFF : 0xE0F2FE,
      isLight ? 0x94A3B8 : 0x1E293B,
      isLight ? 0.65 : 0.50
    );
    hemiLight.position.set(0, 0, 120);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xFFFFFF, isLight ? 1.05 : 0.90);
    keyLight.position.set(80, -80, 130);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xF8FAFC, isLight ? 0.70 : 0.55);
    fillLight.position.set(-80, 80, 70);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xFFFFFF, isLight ? 0.60 : 0.45);
    rimLight.position.set(0, 120, 80);
    scene.add(rimLight);

    const bottomLight = new THREE.DirectionalLight(0xFFFFFF, isLight ? 0.75 : 0.60);
    bottomLight.position.set(0, 0, -120);
    scene.add(bottomLight);

    // 6. Build Batched 3D PCB Geometry
    const builtScene = buildPCB3DScene(pcbData, {
      solderMaskColor,
      surfaceFinish
    });
    builtSceneRef.current = builtScene;
    scene.add(builtScene.rootGroup);

    // Initial layer visibility
    builtScene.layers.board.visible = visibility.board;
    builtScene.layers.components.visible = visibility.components;
    builtScene.layers.pads.visible = visibility.pads;
    builtScene.layers.topCopper.visible = visibility.topCopper && visibility.traces;
    builtScene.layers.bottomCopper.visible = visibility.bottomCopper && visibility.traces;
    builtScene.layers.innerCopper.visible = visibility.innerCopper && visibility.traces;
    builtScene.layers.vias.visible = visibility.vias;
    builtScene.layers.silkscreen.visible = visibility.silkscreen;
    builtScene.layers.copperZones.visible = visibility.copperZones;
    builtScene.layers.ratsnest.visible = visibility.ratsnest;
    builtScene.layers.labels.visible = visibility.labels;

    applyCameraPreset(cameraPreset);

    let active = true;
    const animate = () => {
      if (!active) return;
      controls.update();
      renderer.render(scene, camera);
      animationFrameRef.current = requestAnimationFrame(animate);
    };
    animationFrameRef.current = requestAnimationFrame(animate);

    const resizeObserver = new ResizeObserver((entries) => {
      if (!entries[0] || !containerRef.current) return;
      const w = containerRef.current.clientWidth;
      const h = containerRef.current.clientHeight;
      if (w <= 0 || h <= 0) return;

      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      renderer.setPixelRatio(window.devicePixelRatio || 1);
    });
    resizeObserver.observe(container);

    return () => {
      active = false;
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      resizeObserver.disconnect();

      if (builtSceneRef.current) {
        builtSceneRef.current.dispose();
        builtSceneRef.current = null;
      }

      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          if (obj.geometry) obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else if (obj.material) {
            obj.material.dispose();
          }
        }
      });

      renderer.dispose();
      renderer.forceContextLoss();

      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [pcbData, solderMaskColor, surfaceFinish, theme, applyCameraPreset]);

  useEffect(() => {
    const builtScene = builtSceneRef.current;
    if (!builtScene) return;

    if (builtScene.layers.board) builtScene.layers.board.visible = Boolean(visibility.board);
    if (builtScene.layers.components) builtScene.layers.components.visible = Boolean(visibility.components);
    if (builtScene.layers.pads) builtScene.layers.pads.visible = Boolean(visibility.pads);
    if (builtScene.layers.topCopper) builtScene.layers.topCopper.visible = Boolean(visibility.topCopper && visibility.traces);
    if (builtScene.layers.bottomCopper) builtScene.layers.bottomCopper.visible = Boolean(visibility.bottomCopper && visibility.traces);
    if (builtScene.layers.innerCopper) builtScene.layers.innerCopper.visible = Boolean(visibility.innerCopper && visibility.traces);
    if (builtScene.layers.vias) builtScene.layers.vias.visible = Boolean(visibility.vias);
    if (builtScene.layers.silkscreen) builtScene.layers.silkscreen.visible = Boolean(visibility.silkscreen);
    if (builtScene.layers.copperZones) builtScene.layers.copperZones.visible = Boolean(visibility.copperZones);
    if (builtScene.layers.ratsnest) builtScene.layers.ratsnest.visible = Boolean(visibility.ratsnest);
    if (builtScene.layers.labels) builtScene.layers.labels.visible = Boolean(visibility.labels);
  }, [visibility]);

  // 3D Measurement Visuals in Scene
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    if (!measureGroupRef.current) {
      const group = new THREE.Group();
      group.name = 'MEASURE_OVERLAY';
      scene.add(group);
      measureGroupRef.current = group;
    }

    const mGroup = measureGroupRef.current;
    while (mGroup.children.length > 0) {
      const child = mGroup.children[0];
      mGroup.remove(child);
      if (child instanceof THREE.Mesh || child instanceof THREE.Line || child instanceof THREE.Sprite) {
        if (child.geometry) child.geometry.dispose();
        if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
        else if (child.material) child.material.dispose();
      }
    }

    const p1 = measureStart || measureResult?.p1 || measureResult?.start;
    const p2 = measureCurrent || measureResult?.p2 || measureResult?.end;

    if (p1 && p2) {
      const v1 = new THREE.Vector3(p1.x, p1.y, p1.z ?? 0.05);
      const v2 = new THREE.Vector3(p2.x, p2.y, p2.z ?? 0.05);
      const dist = v1.distanceTo(v2);

      const sphereMat = new THREE.MeshBasicMaterial({ color: 0xF43F5E });
      const sphereGeom = new THREE.SphereGeometry(0.35, 16, 16);

      const s1 = new THREE.Mesh(sphereGeom, sphereMat);
      s1.position.copy(v1);
      mGroup.add(s1);

      const s2 = new THREE.Mesh(sphereGeom, sphereMat);
      s2.position.copy(v2);
      mGroup.add(s2);

      const lineMat = new THREE.LineBasicMaterial({
        color: 0xF43F5E,
        linewidth: 3,
        transparent: true,
        opacity: 0.95
      });
      const lineGeom = new THREE.BufferGeometry().setFromPoints([v1, v2]);
      const line = new THREE.Line(lineGeom, lineMat);
      mGroup.add(line);

      // Orthogonal Guide Rails (ΔX & ΔY)
      const corner = new THREE.Vector3(v2.x, v1.y, (v1.z + v2.z) / 2);
      const guideMat = new THREE.LineDashedMaterial({
        color: 0x38BDF8,
        dashSize: 0.4,
        gapSize: 0.2,
        linewidth: 1.5,
        transparent: true,
        opacity: 0.75
      });
      const guideGeom = new THREE.BufferGeometry().setFromPoints([v1, corner, v2]);
      const guideLine = new THREE.Line(guideGeom, guideMat);
      guideLine.computeLineDistances();
      mGroup.add(guideLine);

      // Floating 3D Badge
      if (dist > 0.1) {
        const mid = new THREE.Vector3().addVectors(v1, v2).multiplyScalar(0.5);
        mid.z += 0.8;
        const texture = createMeasurementLabelTexture(dist, dist / 0.0254, isLight);
        const spriteMat = new THREE.SpriteMaterial({
          map: texture,
          transparent: true,
          depthTest: false
        });
        const sprite = new THREE.Sprite(spriteMat);
        sprite.position.copy(mid);
        sprite.scale.set(4.2, 1.3, 1);
        mGroup.add(sprite);
      }
    }
  }, [measureStart, measureCurrent, measureResult, isLight]);

  // Keyboard shortcut listener (ESC to clear measurement, M to toggle)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMeasureStart(null);
        setMeasureCurrent(null);
        setMeasureResult(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const getSnappedPoint = (rawX: number, rawY: number, rawZ: number): MeasurementPoint => {
    const { bounds } = pcbData;
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cy = (bounds.minY + bounds.maxY) / 2;

    const boardX = rawX + cx;
    const boardY = -rawY + cy;

    const snap = findSnapTarget(pcbData, boardX, boardY, 1.6);
    if (snap.snapType !== 'free') {
      const snap3dX = snap.x - cx;
      const snap3dY = -(snap.y - cy);
      return {
        x: snap3dX,
        y: snap3dY,
        z: rawZ > 0 ? 0.05 : rawZ,
        worldX: snap.x,
        worldY: snap.y,
        snapLabel: snap.snapLabel,
        snapType: snap.snapType
      };
    }

    return {
      x: rawX,
      y: rawY,
      z: rawZ,
      worldX: boardX,
      worldY: boardY,
      snapType: 'free'
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const container = containerRef.current;
    if (!container || !cameraRef.current || !builtSceneRef.current) return;
    const rect = container.getBoundingClientRect();
    mouseRef.current.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    mouseRef.current.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    raycasterRef.current.setFromCamera(mouseRef.current, cameraRef.current);
    const intersects = raycasterRef.current.intersectObjects(
      [...builtSceneRef.current.interactableMeshes, ...builtSceneRef.current.layers.board.children],
      true
    );

    if (intersects.length > 0) {
      const hit = intersects[0];
      const pt = getSnappedPoint(hit.point.x, hit.point.y, hit.point.z);

      if (pt.snapLabel) {
        setHoveredSnap(pt.snapLabel);
      } else {
        setHoveredSnap(null);
      }

      if (activeTool === 'measure' && measureStart) {
        setMeasureCurrent(pt);
      }
    } else {
      setHoveredSnap(null);
    }
  };

  const handleClick = (e: React.MouseEvent) => {
    const container = containerRef.current;
    if (!container || !cameraRef.current || !builtSceneRef.current) return;
    const rect = container.getBoundingClientRect();
    mouseRef.current.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    mouseRef.current.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    raycasterRef.current.setFromCamera(mouseRef.current, cameraRef.current);
    const intersects = raycasterRef.current.intersectObjects(
      [...builtSceneRef.current.interactableMeshes, ...builtSceneRef.current.layers.board.children],
      true
    );

    if (activeTool === 'measure') {
      if (intersects.length > 0) {
        const hit = intersects[0];
        const pt = getSnappedPoint(hit.point.x, hit.point.y, hit.point.z);

        if (!measureStart) {
          setMeasureStart(pt);
          setMeasureCurrent(pt);
          setMeasureResult(null);
        } else {
          const res = calculateMeasurement(measureStart, pt);
          setMeasureResult(res);
          setMeasureStart(null);
          setMeasureCurrent(null);
          if (onMeasureComplete) onMeasureComplete(res);
        }
      }
      return;
    }

    if (intersects.length > 0) {
      const userData = intersects[0].object.userData;
      if (userData?.footprint) {
        onSelectComponent(userData.footprint as Footprint);
      }
    } else {
      onSelectComponent(null);
    }
  };

  return (
    <div
      ref={containerRef}
      className={`w-full h-full relative overflow-hidden ${isLight ? 'bg-slate-100' : 'bg-slate-950'}`}
      onPointerMove={handlePointerMove}
      onClick={handleClick}
    >
      {/* 3D Measurement Overlay HUD */}
      {measureResult && (
        <MeasurementOverlayHUD
          result={measureResult}
          onClear={() => setMeasureResult(null)}
          isLight={isLight}
          viewMode="3D"
        />
      )}

      {/* Snap Target Floating Indicator Badge */}
      {activeTool === 'measure' && hoveredSnap && !measureResult && (
        <div
          className={`absolute bottom-4 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-full border shadow-xl z-20 flex items-center gap-1.5 text-xs font-mono font-bold backdrop-blur-md transition-all ${
            isLight
              ? 'bg-white/95 border-rose-300 text-rose-600'
              : 'bg-slate-900/95 border-rose-500/50 text-rose-400'
          }`}
        >
          <span>🎯 Snapped:</span>
          <span className="text-slate-800 dark:text-slate-100">{hoveredSnap}</span>
        </div>
      )}

      {/* Floating View Controls (Mobile Zoom + Reset View) */}
      <div className="absolute bottom-4 right-4 z-20 flex items-center gap-1.5 sm:gap-2">
        <div className={`flex sm:hidden items-center gap-0.5 p-0.5 rounded-xl border shadow-md backdrop-blur-md ${
          isLight ? 'bg-white/95 border-slate-200 shadow-slate-200' : 'bg-slate-900/90 border-slate-800 shadow-black/40'
        }`}>
          <button
            onClick={(e) => {
              e.stopPropagation();
              zoomByFactor(0.8);
            }}
            className={`w-7 h-7 flex items-center justify-center rounded-lg text-sm font-bold active:scale-95 transition ${
              isLight ? 'text-slate-700 hover:bg-slate-100' : 'text-slate-200 hover:bg-slate-800'
            }`}
            title="Zoom In"
          >
            +
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              zoomByFactor(1.25);
            }}
            className={`w-7 h-7 flex items-center justify-center rounded-lg text-sm font-bold active:scale-95 transition ${
              isLight ? 'text-slate-700 hover:bg-slate-100' : 'text-slate-200 hover:bg-slate-800'
            }`}
            title="Zoom Out"
          >
            −
          </button>
        </div>

        <button
          onClick={(e) => {
            e.stopPropagation();
            onSelectComponent(null);
            onSelectNet(null);
            resetCamera();
          }}
          className={`px-2.5 sm:px-3 py-1.5 rounded-xl border shadow-md flex items-center gap-1.5 text-xs font-bold transition-all cursor-pointer backdrop-blur-md select-none ${
            isLight
              ? 'bg-white/95 hover:bg-slate-100 border-slate-200 text-slate-700 hover:text-slate-900 shadow-slate-200'
              : 'bg-slate-900/90 hover:bg-slate-800 border-slate-800 text-slate-300 hover:text-white shadow-black/40'
          }`}
          title="Reset 3D view to full board overview"
        >
          <RotateCcw size={12} className="text-violet-500" />
          <span className="hidden xs:inline sm:inline">Reset</span>
        </button>
      </div>
    </div>
  );
}
