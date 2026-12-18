// ============================================================================
// Production-Grade KiCad PCB Viewer & Inspection Shell (Light & Dark Studio Modes)
// 2D Canvas + 3D Three.js PBR Engine with Web Worker S-expression parser
// ============================================================================

import React, { useEffect, useState, useCallback, useMemo, useRef, type JSX } from 'react';
import axios from 'axios';
import { useLocation, useParams, useSearchParams } from 'react-router';
import {
  Layers,
  Box,
  Download,
  Upload,
  Loader2,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
} from 'lucide-react';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { authedFetch } from '@/lib/api';
import { decodeFileUriToPath, getKicadPcbFileName, resolveWorkspaceRelativePath } from '@/lib/kicad-pcb';

import type {
  PCBData,
  VisibilityState,
  Footprint,
  ViewMode,
  ActiveTool,
  ThemeMode,
  SolderMaskColor,
  SurfaceFinish,
  CameraPreset
} from './types';
import { parseKiCadPCBAsync } from './kicadParser';
import { SpatialIndex2D } from './spatialIndex';
import { Viewer2D } from './Viewer2D';
import { Viewer3D } from './Viewer3D';
import { InspectionSidebar } from './InspectionSidebar';

export interface PCBViewerCoreProps {
  initialContent?: string | null;
  initialFileUrl?: string;
  loadError?: string | null;
  fileName?: string;
  datapaths?: string[];
  currentIndex?: number;
  onPrev?: () => void;
  onNext?: () => void;
  onDownload?: () => void;
  onLocalFileLoaded?: (fileName: string, content: string) => void;
  defaultSidebarOpen?: boolean;
}

export function PCBViewerCore({
  initialContent,
  initialFileUrl,
  loadError,
  fileName,
  datapaths = [],
  currentIndex = 0,
  onPrev,
  onNext,
  onDownload,
  onLocalFileLoaded,
  defaultSidebarOpen
}: PCBViewerCoreProps): JSX.Element {
  const [pcbData, setPcbData] = useState<PCBData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [theme] = useState<ThemeMode>('light');
  const [viewMode, setViewMode] = useState<ViewMode>('3d');
  const [activeTool, setActiveTool] = useState<ActiveTool>('select');
  const [solderMaskColor, setSolderMaskColor] = useState<SolderMaskColor>('green');
  const [surfaceFinish, setSurfaceFinish] = useState<SurfaceFinish>('enig');
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('iso');
  const [resetKey, setResetKey] = useState<number>(0);

  const [hoveredNet, setHoveredNet] = useState<number | null>(null);
  const [selectedNet, setSelectedNet] = useState<number | null>(null);
  const [selectedComponent, setSelectedComponent] = useState<Footprint | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    if (defaultSidebarOpen !== undefined) return defaultSidebarOpen;
    return typeof window !== 'undefined' ? window.innerWidth >= 1280 : false;
  });

  const [vis, setVis] = useState<VisibilityState>({
    board: true,
    components: true,
    pads: true,
    traces: true,
    vias: true,
    labels: true,
    silkscreen: true,
    copperZones: true,
    topCopper: true,
    bottomCopper: true,
    innerCopper: true,
    ratsnest: false,
    solderMask: true
  });

  // Parse PCB Content using Web Worker
  const parseBoard = useCallback(async (content: string) => {
    setLoading(true);
    setError(null);
    try {
      const parsed = await parseKiCadPCBAsync(content);
      setPcbData(parsed);
      setError(null);
    } catch (err: unknown) {
      console.error('Failed to parse PCB:', err);
      setError(err instanceof Error ? err.message : 'Failed to parse PCB data');
    } finally {
      setLoading(false);
    }
  }, []);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Load from initial content or URL or fallback to default sample board
  useEffect(() => {
    if (initialContent) {
      void parseBoard(initialContent);
    } else if (loadError) {
      setLoading(false);
    } else if (initialFileUrl) {
      fetch(initialFileUrl)
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP error ${res.status}`);
          const text = await res.text();
          if (looksLikeHtml(text)) throw new Error('Received HTML instead of a KiCad PCB file');
          return text;
        })
        .then((text) => void parseBoard(text))
        .catch((err) => {
          console.error('Error fetching PCB URL:', err);
          setError(err instanceof Error ? err.message : 'Failed to fetch PCB file');
          setLoading(false);
        });
    } else if (datapaths.length === 0) {
      // Default sample: Heartbeat Sensor STM32 only when not waiting for datapaths
      fetch('/heartbeat_sensor_stm32.kicad_pcb')
        .then(async (res) => {
          if (!res.ok) throw new Error('File not found');
          const text = await res.text();
          if (looksLikeHtml(text)) throw new Error('Sample board not available');
          return text;
        })
        .then((text) => void parseBoard(text))
        .catch((err) => {
          console.warn('Fallback heartbeat fetch failed:', err);
          setLoading(false);
        });
    } else {
      setLoading(false);
    }
  }, [initialContent, initialFileUrl, loadError, parseBoard, datapaths.length]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      if (text) {
        onLocalFileLoaded?.(file.name, text);
        void parseBoard(text);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };


  // Build 2D Spatial Index when PCBData changes
  const spatialIndex = useMemo(() => {
    if (!pcbData) return new SpatialIndex2D();
    return new SpatialIndex2D(pcbData);
  }, [pcbData]);

  const toggleLayer = useCallback((key: keyof VisibilityState) => {
    setVis(prev => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const handleHoverNet = useCallback((netId: number | null) => {
    setHoveredNet(netId);
  }, []);

  const handleSelectNet = useCallback((netId: number | null) => {
    setSelectedNet(netId);
  }, []);

  const handleSelectComponent = useCallback((fp: Footprint | null) => {
    setSelectedComponent(fp);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeTag = (document.activeElement?.tagName || '').toLowerCase();
      if (activeTag === 'input' || activeTag === 'textarea' || activeTag === 'select') return;

      if (e.key === 'm' || e.key === 'M') {
        setActiveTool((prev) => (prev === 'measure' ? 'select' : 'measure'));
      } else if (e.key === 'Escape') {
        setActiveTool('select');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const isLight = theme === 'light';

  // Loading State
  if (loading) {
    return (
      <div className={`w-full h-full flex items-center justify-center ${isLight ? 'bg-slate-50 text-slate-800' : 'bg-slate-950 text-slate-200'}`}>
        <div className={`text-center p-8 rounded-3xl border shadow-2xl backdrop-blur-md ${isLight ? 'bg-white border-slate-200' : 'bg-slate-900/80 border-slate-800'}`}>
          <Loader2 className="w-10 h-10 text-violet-600 animate-spin mx-auto mb-4" />
          <h3 className={`text-base font-bold mb-1 ${isLight ? 'text-slate-900' : 'text-white'}`}>Parsing KiCad Board Geometry</h3>
          <p className={`text-xs ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>Extracting S-Expressions & batching GPU buffers in Web Worker...</p>
        </div>
      </div>
    );
  }

  const displayError = error || loadError;

  // Error State
  if (displayError || !pcbData) {
    return (
      <div className={`w-full h-full flex items-center justify-center p-6 ${isLight ? 'bg-slate-50 text-slate-800' : 'bg-slate-950 text-slate-200'}`}>
        <div className={`text-center p-8 rounded-3xl border shadow-xl max-w-md ${isLight ? 'bg-white border-rose-200' : 'bg-slate-900 border-rose-900/60'}`}>
          <div className="w-12 h-12 rounded-full bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto mb-3 font-bold text-lg">
            ✕
          </div>
          <p className="text-rose-600 font-bold text-sm mb-2">{displayError || 'No PCB data available'}</p>
          <p className="text-xs text-slate-500 mb-5">Please provide a valid KiCad PCB file format (.kicad_pcb)</p>

          <input
            type="file"
            accept=".kicad_pcb"
            ref={fileInputRef}
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold rounded-xl transition flex items-center gap-2 mx-auto shadow-md cursor-pointer"
          >
            <Upload size={14} />
            <span>Select .kicad_pcb File</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`w-full h-full min-h-0 flex-1 flex flex-col overflow-hidden font-sans ${isLight ? 'bg-slate-50 text-slate-800' : 'bg-slate-950 text-slate-200'
        }`}
    >
      {/* Top Application Toolbar */}
      <header
        className={`min-h-12 py-1.5 px-2.5 sm:px-3 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 z-20 backdrop-blur-md ${isLight ? 'bg-white/95 border-slate-200 shadow-xs' : 'bg-slate-900/90 border-slate-800'
          }`}
      >
        {/* Left Section: View Mode & Tool Selector */}
        <div className="flex items-center gap-2.5">
          {/* Sidebar Toggle */}
          <button
            onClick={() => setSidebarOpen(!sidebarOpen)}
            className={`p-1.5 rounded-xl border transition ${isLight
                ? 'bg-slate-100 hover:bg-slate-200/80 border-slate-200 text-slate-700'
                : 'bg-slate-800/80 hover:bg-slate-700 border-slate-700 text-slate-300'
              }`}
            title={sidebarOpen ? "Hide Inspector" : "Show Inspector"}
          >
            {sidebarOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
          </button>

          {/* 2D / 3D Switcher */}
          <div
            className={`flex rounded-xl p-0.5 border ${isLight ? 'bg-slate-100 border-slate-200' : 'bg-slate-950 border-slate-800'
              }`}
          >
            <button
              onClick={() => setViewMode('2d')}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${viewMode === '2d'
                  ? 'bg-violet-600 text-white shadow-xs'
                  : isLight
                    ? 'text-slate-600 hover:text-slate-900'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
            >
              <Layers size={13} />
              <span>2D View</span>
            </button>
            <button
              onClick={() => setViewMode('3d')}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${viewMode === '3d'
                  ? 'bg-violet-600 text-white shadow-xs'
                  : isLight
                    ? 'text-slate-600 hover:text-slate-900'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
            >
              <Box size={13} />
              <span>3D PBR</span>
            </button>
          </div>

          {/* Tool Selector - Commented out
          <div
            className={`flex rounded-xl p-0.5 border ${isLight ? 'bg-slate-100 border-slate-200' : 'bg-slate-950 border-slate-800'
              }`}
          >
            <button
              onClick={() => setActiveTool('select')}
              className={`p-1.5 rounded-lg transition ${activeTool === 'select'
                  ? isLight
                    ? 'bg-white text-cyan-600 shadow-xs'
                    : 'bg-slate-800 text-cyan-400 shadow-xs'
                  : isLight
                    ? 'text-slate-500 hover:text-slate-900'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              title="Selection & Net Inspector"
            >
              <MousePointer size={14} />
            </button>
            <button
              onClick={() => setActiveTool(prev => prev === 'measure' ? 'select' : 'measure')}
              className={`p-1.5 rounded-lg transition ${activeTool === 'measure'
                  ? isLight
                    ? 'bg-white text-rose-600 shadow-xs'
                    : 'bg-slate-800 text-rose-400 shadow-xs'
                  : isLight
                    ? 'text-slate-500 hover:text-slate-900'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              title="Point-to-Point CAD Caliper (Press 'M' to toggle)"
            >
              <Ruler size={14} />
            </button>
          </div>
          */}

          {/* 3D Camera Preset Angles & Reset View */}
          {viewMode === '3d' && (
            <div
              className={`hidden sm:flex items-center gap-1 rounded-xl p-0.5 border text-xs ${isLight ? 'bg-slate-100 border-slate-200' : 'bg-slate-950 border-slate-800'
                }`}
            >
              <button
                onClick={() => setCameraPreset('iso')}
                className={`px-2 py-1 rounded-lg font-bold transition ${cameraPreset === 'iso'
                    ? isLight ? 'bg-white text-slate-900 shadow-xs' : 'bg-slate-800 text-white'
                    : isLight ? 'text-slate-600 hover:text-slate-900' : 'text-slate-400 hover:text-slate-200'
                  }`}
              >
                Iso
              </button>
              <button
                onClick={() => setCameraPreset('top')}
                className={`px-2 py-1 rounded-lg font-bold transition ${cameraPreset === 'top'
                    ? isLight ? 'bg-white text-slate-900 shadow-xs' : 'bg-slate-800 text-white'
                    : isLight ? 'text-slate-600 hover:text-slate-900' : 'text-slate-400 hover:text-slate-200'
                  }`}
              >
                Top
              </button>
              <button
                onClick={() => setCameraPreset('bottom')}
                className={`px-2 py-1 rounded-lg font-bold transition ${cameraPreset === 'bottom'
                    ? isLight ? 'bg-white text-slate-900 shadow-xs' : 'bg-slate-800 text-white'
                    : isLight ? 'text-slate-600 hover:text-slate-900' : 'text-slate-400 hover:text-slate-200'
                  }`}
              >
                Bot
              </button>
              <button
                onClick={() => setCameraPreset('front')}
                className={`px-2 py-1 rounded-lg font-bold transition ${cameraPreset === 'front'
                    ? isLight ? 'bg-white text-slate-900 shadow-xs' : 'bg-slate-800 text-white'
                    : isLight ? 'text-slate-600 hover:text-slate-900' : 'text-slate-400 hover:text-slate-200'
                  }`}
              >
                Edge
              </button>

              <div className="w-[1px] h-3.5 bg-slate-300 dark:bg-slate-700 mx-0.5" />
              <button
                onClick={() => {
                  setSelectedComponent(null);
                  setSelectedNet(null);
                  setCameraPreset('iso');
                  setResetKey(k => k + 1);
                }}
                className={`px-2 py-1 rounded-lg font-bold transition flex items-center gap-1 text-[11px] ${
                  isLight
                    ? 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                }`}
                title="Reset 3D view to full board overview"
              >
                <RotateCcw size={11} className="text-violet-500" />
                <span>Reset View</span>
              </button>
            </div>
          )}
        </div>

        {/* Center / File Navigation Info */}
        <div className="flex items-center gap-3">
          {fileName && (
            <span
              className={`hidden md:inline-block px-3 py-1 rounded-xl border text-xs font-bold truncate max-w-[200px] ${isLight ? 'bg-slate-100 border-slate-200 text-slate-700' : 'bg-slate-950 border-slate-800 text-slate-300'
                }`}
            >
              {fileName}
            </span>
          )}

          {datapaths.length > 0 && onPrev && onNext && (
            <div className="flex items-center gap-1">
              <button
                onClick={onPrev}
                disabled={currentIndex === 0}
                className={`p-1 rounded-lg disabled:opacity-30 transition border ${isLight
                    ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                  }`}
              >
                <ChevronLeft size={14} />
              </button>
              <span
                className={`text-xs font-bold px-2 py-0.5 rounded-lg border font-mono ${isLight
                    ? 'bg-slate-100 border-slate-200 text-slate-800'
                    : 'bg-slate-950 border-slate-800 text-slate-300'
                  }`}
              >
                {currentIndex + 1} / {datapaths.length}
              </span>
              <button
                onClick={onNext}
                disabled={currentIndex === datapaths.length - 1}
                className={`p-1 rounded-lg disabled:opacity-30 transition border ${isLight
                    ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                  }`}
              >
                <ChevronRight size={14} />
              </button>
            </div>
          )}
        </div>

        {/* Right Section: Solder Mask, Surface Finish, Theme Toggle, Download */}
        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
          {viewMode === '3d' && (
            <>
              {/* Solder Mask Color Dropdown */}
              <div className="relative inline-flex items-center">
                <select
                  value={solderMaskColor}
                  onChange={e => setSolderMaskColor(e.target.value as SolderMaskColor)}
                  className={`appearance-none text-[11px] sm:text-xs font-bold border rounded-xl pl-2 sm:pl-3 pr-6 sm:pr-7 py-1 text-left focus:outline-none focus:border-violet-500 cursor-pointer shadow-xs max-w-[125px] sm:max-w-none ${isLight
                      ? 'bg-white text-slate-700 border-slate-200'
                      : 'bg-slate-950 text-slate-300 border-slate-800'
                    }`}
                  title="Solder Mask Color"
                >
                  <option value="green">Mask: Green</option>
                  <option value="black">Mask: Black</option>
                  <option value="blue">Mask: Blue</option>
                  <option value="red">Mask: Red</option>
                  <option value="white">Mask: White</option>
                  <option value="purple">Mask: Purple</option>
                </select>
                <ChevronDown className={`absolute right-1.5 sm:right-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 pointer-events-none ${isLight ? 'text-slate-500' : 'text-slate-400'
                  }`} />
              </div>

              {/* Surface Finish Dropdown */}
              <div className="relative inline-flex items-center">
                <select
                  value={surfaceFinish}
                  onChange={e => setSurfaceFinish(e.target.value as SurfaceFinish)}
                  className={`appearance-none text-[11px] sm:text-xs font-bold border rounded-xl pl-2 sm:pl-3 pr-6 sm:pr-7 py-1 text-left focus:outline-none focus:border-violet-500 cursor-pointer shadow-xs max-w-[125px] sm:max-w-none ${isLight
                      ? 'bg-white text-slate-700 border-slate-200'
                      : 'bg-slate-950 text-slate-300 border-slate-800'
                    }`}
                  title="Surface Metal Finish"
                >
                  <option value="enig">ENIG (Gold)</option>
                  <option value="hasl">HASL (Silver)</option>
                  <option value="bare">Bare Copper</option>
                </select>
                <ChevronDown className={`absolute right-1.5 sm:right-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 pointer-events-none ${isLight ? 'text-slate-500' : 'text-slate-400'
                  }`} />
              </div>
            </>
          )}

          {/* Theme Mode Toggle Button */}
          {/* <button
            onClick={() => setTheme(isLight ? 'dark' : 'light')}
            className={`p-1.5 rounded-xl border transition shadow-xs ${
              isLight
                ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700'
                : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-amber-400'
            }`}
            title={isLight ? "Switch to Dark Mode" : "Switch to Light Mode"}
          >
            {isLight ? <Moon size={15} /> : <Sun size={15} />}
          </button> */}

          {/* Open Local File Input */}
          <input
            type="file"
            ref={fileInputRef}
            accept=".kicad_pcb,.brd"
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className={`px-3 py-1 rounded-xl text-xs font-bold transition flex items-center gap-1.5 border shadow-xs ${
              isLight
                ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700'
                : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
            }`}
            title="Open Local KiCad Board File (.kicad_pcb)"
          >
            <Upload size={13} />
            <span className="hidden sm:inline">Open PCB</span>
          </button>

          {onDownload && (
            <button
              onClick={onDownload}
              className="px-3 py-1 bg-violet-600 hover:bg-violet-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs"
              title="Download Board File"
            >
              <Download size={13} />
              <span className="hidden sm:inline">Download</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Workspace Body */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        {/* Mobile Backdrop for Inspection Sidebar */}
        {sidebarOpen && (
          <div
            onClick={() => setSidebarOpen(false)}
            className="md:hidden absolute inset-0 z-20 bg-slate-900/50 backdrop-blur-xs"
          />
        )}

        {/* Inspection & CAD Explorer Sidebar */}
        <aside
          className={`h-full transition-all duration-300 ease-in-out shrink-0 overflow-hidden ${
            sidebarOpen
              ? 'absolute md:relative inset-y-0 left-0 z-30 w-72 sm:w-80 max-w-[85vw] shadow-2xl md:shadow-none'
              : 'w-0'
          }`}
        >
          <InspectionSidebar
            pcbData={pcbData}
            visibility={vis}
            theme={theme}
            selectedComponent={selectedComponent}
            selectedNet={selectedNet}
            onToggleLayer={toggleLayer}
            onSelectComponent={handleSelectComponent}
            onSelectNet={handleSelectNet}
            onClose={() => setSidebarOpen(false)}
          />
        </aside>

        {/* Viewport Canvas / WebGL */}
        <main className={`flex-1 h-full relative overflow-hidden ${isLight ? 'bg-slate-100' : 'bg-slate-950'}`}>
          {viewMode === '2d' ? (
            <Viewer2D
              pcbData={pcbData}
              visibility={vis}
              spatialIndex={spatialIndex}
              theme={theme}
              hoveredNet={hoveredNet}
              selectedNet={selectedNet}
              selectedComponent={selectedComponent}
              activeTool={activeTool}
              onHoverNet={handleHoverNet}
              onSelectNet={handleSelectNet}
              onSelectComponent={handleSelectComponent}
            />
          ) : (
            <Viewer3D
              pcbData={pcbData}
              visibility={vis}
              solderMaskColor={solderMaskColor}
              surfaceFinish={surfaceFinish}
              theme={theme}
              cameraPreset={cameraPreset}
              resetKey={resetKey}
              activeTool={activeTool}
              hoveredNet={hoveredNet}
              selectedNet={selectedNet}
              selectedComponent={selectedComponent}
              onHoverNet={handleHoverNet}
              onSelectNet={handleSelectNet}
              onSelectComponent={handleSelectComponent}
            />
          )}

          {/* Active Net Highlight Banner */}
          {(hoveredNet !== null || selectedNet !== null) && (
            <div
              className={`absolute top-4 right-4 px-3.5 py-2 rounded-2xl border shadow-xl flex items-center gap-2.5 z-20 pointer-events-none backdrop-blur-md ${isLight
                  ? 'bg-white/95 border-cyan-400 text-cyan-900'
                  : 'bg-slate-900/90 border-cyan-500/50 text-cyan-200'
                }`}
            >
              <div className="w-2.5 h-2.5 rounded-full bg-cyan-500 animate-pulse shadow-sm shadow-cyan-400" />
              <span className="text-xs font-mono font-bold">
                Net: {pcbData.nets.get(hoveredNet ?? selectedNet!) || `Net-${hoveredNet ?? selectedNet}`}
              </span>
            </div>
          )}

          {/* Active Measurement Tool Floating Guidance Banner */}
          {activeTool === 'measure' && (
            <div
              className={`absolute top-4 left-1/2 -translate-x-1/2 px-4 py-2 rounded-2xl border shadow-xl z-20 flex items-center gap-3 text-xs font-semibold backdrop-blur-xl animate-in fade-in slide-in-from-top-3 select-none ${isLight
                  ? 'bg-white/95 border-rose-200 text-slate-800 shadow-rose-500/10'
                  : 'bg-slate-900/95 border-rose-500/40 text-slate-200 shadow-rose-950/40'
                }`}
            >
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping" />
                <span className="text-rose-500 font-bold">CAD Caliper:</span>
                <span>Click any point/pad ➔ Click 2nd point to measure</span>
              </div>
              <button
                onClick={() => setActiveTool('select')}
                className={`px-2 py-0.5 rounded-lg border text-[10px] font-mono transition ${isLight
                    ? 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-600'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                  }`}
              >
                ESC to exit
              </button>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

// ============================================================================
// FULL PAGE COMPONENT WITH DOCUMENT / SI CSV TABS (BoardViewer Route)
// ============================================================================

interface BoardViewerLocationState {
  filePath?: string;
  fileName?: string;
  workspaceCwd?: string;
}

type HermesWindow = Window & {
  electronFS?: {
    readFile?: (filePath: string) => Promise<string>;
  };
};

function isRemoteUrl(filePath: string): boolean {
  return /^(?:https?|blob|data):/i.test(filePath.trim());
}

function isAbsoluteFilesystemPath(filePath: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(filePath) || filePath.startsWith('/');
}

function isHtmlResponse(res: Response): boolean {
  return (res.headers.get('content-type') || '').toLowerCase().includes('text/html');
}

function looksLikeHtml(text: string): boolean {
  return /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(text);
}

const PRIORITY_SEARCH_DIRS = new Set([
  'desktop',
  'documents',
  'downloads',
  'projects',
  'project',
  'pcb',
  'kicad',
  'output',
  'out',
  'work',
  'workspace',
  '.agent_eda',
  '.hermes',
]);

async function fetchValidBoardText(
  url: string,
  fileLabelPath: string,
): Promise<{ text: string } | { error: string; status: number }> {
  const res = await authedFetch(url);
  if (!res.ok) {
    return { error: await formatDownloadError(res, fileLabelPath), status: res.status };
  }
  if (isHtmlResponse(res)) {
    return {
      error: `Received HTML instead of KiCad PCB data for ${getKicadPcbFileName(fileLabelPath)}`,
      status: res.status,
    };
  }
  const text = await res.text();
  if (looksLikeHtml(text)) {
    return {
      error: `Received HTML instead of KiCad PCB data for ${getKicadPcbFileName(fileLabelPath)}`,
      status: res.status,
    };
  }
  return { text };
}

async function fetchFsDefaultCwd(profile: string | null): Promise<string | null> {
  try {
    const params = new URLSearchParams();
    if (profile) params.set('profile', profile);
    const suffix = params.toString() ? `?${params.toString()}` : '';
    const res = await authedFetch(`/api/fs/default-cwd${suffix}`);
    if (!res.ok || isHtmlResponse(res)) return null;
    const data = (await res.json()) as { cwd?: unknown };
    return typeof data.cwd === 'string' && data.cwd.trim() ? data.cwd.trim() : null;
  } catch {
    return null;
  }
}

async function searchRelativePcbInDirs(
  relativePath: string,
  roots: string[],
  profile: string | null,
): Promise<string | null> {
  const cleanRel = relativePath.replace(/^[.\\/]+/, '');
  const targetSuffix = cleanRel.replace(/\\/g, '/').toLowerCase();
  const targetFileName = getKicadPcbFileName(cleanRel).toLowerCase();
  const stem = targetFileName.replace(/\.kicad_pcb$/i, '');
  const stemTokens = stem.split(/[-_.\s]+/).filter((tok) => tok.length >= 2);

  const visited = new Set<string>();
  const queue: Array<{ dir: string; depth: number }> = [];
  for (const root of roots) {
    const trimmed = root.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!visited.has(key)) {
      visited.add(key);
      queue.push({ dir: trimmed, depth: 0 });
    }
  }

  let checks = 0;
  const maxChecks = 24;
  const maxDepth = 2;

  while (queue.length > 0 && checks < maxChecks) {
    const current = queue.shift()!;
    checks += 1;
    try {
      const params = new URLSearchParams({ path: current.dir });
      if (profile) params.set('profile', profile);
      const res = await authedFetch(`/api/fs/list?${params.toString()}`);
      if (!res.ok || isHtmlResponse(res)) continue;
      const data = (await res.json()) as {
        entries?: Array<{ name?: string; path?: string; isDirectory?: boolean }>;
      };
      const entries = Array.isArray(data.entries) ? data.entries : [];

      for (const entry of entries) {
        if (entry.isDirectory || !entry.path || !entry.name) continue;
        const normalizedEntry = entry.path.replace(/\\/g, '/').toLowerCase();
        if (
          normalizedEntry.endsWith(`/${targetSuffix}`) ||
          entry.name.toLowerCase() === targetFileName
        ) {
          return entry.path;
        }
      }

      if (current.depth < maxDepth) {
        const subdirs = entries.filter((entry) => entry.isDirectory && entry.path && entry.name);
        subdirs.sort((a, b) => {
          const an = (a.name || '').toLowerCase();
          const bn = (b.name || '').toLowerCase();
          const aScore =
            (stem && an.includes(stem) ? 4 : 0) +
            (stemTokens.some((t) => an.includes(t)) ? 2 : 0) +
            (PRIORITY_SEARCH_DIRS.has(an) ? 1 : 0);
          const bScore =
            (stem && bn.includes(stem) ? 4 : 0) +
            (stemTokens.some((t) => bn.includes(t)) ? 2 : 0) +
            (PRIORITY_SEARCH_DIRS.has(bn) ? 1 : 0);
          return bScore - aScore;
        });
        for (const sub of subdirs) {
          const subPath = sub.path!;
          const key = subPath.toLowerCase();
          if (!visited.has(key)) {
            visited.add(key);
            queue.push({ dir: subPath, depth: current.depth + 1 });
          }
        }
      }
    } catch {
      // Skip unreadable directories during fallback search.
    }
  }

  return null;
}

async function formatDownloadError(res: Response, filePath: string): Promise<string> {
  const fileLabel = getKicadPcbFileName(filePath);
  try {
    const bodyText = await res.text();
    if (bodyText && !looksLikeHtml(bodyText)) {
      try {
        const parsed = JSON.parse(bodyText) as { detail?: unknown; message?: unknown; error?: unknown };
        const detail = parsed.detail ?? parsed.message ?? parsed.error;
        if (typeof detail === 'string' && detail.trim()) {
          return `HTTP ${res.status} loading ${fileLabel}: ${detail.trim()}`;
        }
      } catch {
        const snippet = bodyText.trim().slice(0, 120);
        if (snippet) return `HTTP ${res.status} loading ${fileLabel}: ${snippet}`;
      }
    }
  } catch {
    // Ignore body read error and fall back to status only.
  }
  return `HTTP ${res.status} loading ${fileLabel}`;
}

export default function PCBViewer(): JSX.Element {
  const [token] = useState(localStorage.getItem('token'));
  const [datapaths, setDatapaths] = useState<string[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [currentFileContent, setCurrentFileContent] = useState<string | null>(null);
  const [activeFileName, setActiveFileName] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvRows, setCsvRows] = useState<string[][]>([]);
  const [csvLoading, setCsvLoading] = useState(false);
  const [csvError, setCsvError] = useState<string | null>(null);

  const [searchParams] = useSearchParams();
  const { id } = useParams();
  const location = useLocation();
  const routeState = (location.state as BoardViewerLocationState | null) ?? null;
  const requestedProfile = searchParams.get('profile') || null;
  const requestedSessionId = searchParams.get('session_id') || null;
  const routeFileName = routeState?.fileName;

  const loadBoardFromPath = useCallback(async (rawPath: string) => {
    setLoading(true);
    setCurrentFileContent(null);
    setError(null);

    const localPath = decodeFileUriToPath(rawPath).trim();

    try {
      let text = '';
      const win = window as HermesWindow;

      if (win.electronFS?.readFile && !isRemoteUrl(localPath)) {
        text = await win.electronFS.readFile(localPath);
      } else if (
        import.meta.env.VITE_NODE_URL &&
        !isAbsoluteFilesystemPath(localPath) &&
        !localPath.startsWith('~') &&
        !localPath.startsWith('\\\\')
      ) {
        const urlresponse = await axios.get(`${import.meta.env.VITE_NODE_URL}/downloadfile`, {
          params: { file_path: localPath },
          headers: { Authorization: `Bearer ${token}` }
        });

        if (typeof urlresponse.data === 'string' && (urlresponse.data.includes('(kicad_pcb') || urlresponse.data.includes('(kicad_board') || urlresponse.data.includes('(general'))) {
          text = urlresponse.data;
        } else if (urlresponse.data?.url) {
          const res = await fetch(urlresponse.data.url);
          if (!res.ok) throw new Error(`HTTP ${res.status}: Failed to download file from signed URL`);
          text = await res.text();
        } else if (typeof urlresponse.data?.data === 'string') {
          text = urlresponse.data.data;
        } else {
          throw new Error('Download response did not contain a valid URL or PCB file content');
        }
      } else if (!isRemoteUrl(localPath)) {
        const candidates: Array<{ path: string; includeSession: boolean }> = [
          { path: localPath, includeSession: Boolean(requestedSessionId) },
        ];
        if (requestedSessionId) {
          candidates.push({ path: localPath, includeSession: false });
        }
        if (routeState?.workspaceCwd) {
          const cwdResolved = resolveWorkspaceRelativePath(localPath, routeState.workspaceCwd);
          if (cwdResolved && cwdResolved !== localPath) {
            candidates.push({ path: cwdResolved, includeSession: false });
          }
        }

        let loadedText: string | null = null;
        let lastErrorMessage = `Failed to load ${getKicadPcbFileName(localPath)}`;

        for (const candidate of candidates) {
          const pcbParams = new URLSearchParams({ path: candidate.path });
          if (requestedProfile) pcbParams.set('profile', requestedProfile);
          if (candidate.includeSession && requestedSessionId) {
            pcbParams.set('session_id', requestedSessionId);
          }

          const result = await fetchValidBoardText(
            `/api/fs/download?${pcbParams.toString()}`,
            candidate.path,
          );
          if ('text' in result) {
            loadedText = result.text;
            break;
          }
          lastErrorMessage = result.error;
        }

        const isRelativePath =
          !isAbsoluteFilesystemPath(localPath) &&
          !localPath.startsWith('~') &&
          !localPath.startsWith('\\\\');

        if (loadedText === null && isRelativePath) {
          const managedParams = new URLSearchParams({ path: localPath });
          if (requestedProfile) managedParams.set('profile', requestedProfile);
          const managedResult = await fetchValidBoardText(
            `/api/files/download?${managedParams.toString()}`,
            localPath,
          );
          if ('text' in managedResult) {
            loadedText = managedResult.text;
          }
        }

        if (loadedText === null && isRelativePath) {
          const defaultCwd = await fetchFsDefaultCwd(requestedProfile);
          if (defaultCwd) {
            const defaultCandidate = resolveWorkspaceRelativePath(localPath, defaultCwd);
            if (defaultCandidate && defaultCandidate !== localPath) {
              const params = new URLSearchParams({ path: defaultCandidate });
              if (requestedProfile) params.set('profile', requestedProfile);
              const res = await fetchValidBoardText(
                `/api/fs/download?${params.toString()}`,
                defaultCandidate,
              );
              if ('text' in res) {
                loadedText = res.text;
              }
            }
          }

          if (loadedText === null) {
            const searchRoots = [routeState?.workspaceCwd, defaultCwd].filter(
              (v): v is string => Boolean(v && v.trim()),
            );
            const matchedPath = await searchRelativePcbInDirs(
              localPath,
              searchRoots,
              requestedProfile,
            );
            if (matchedPath) {
              const params = new URLSearchParams({ path: matchedPath });
              if (requestedProfile) params.set('profile', requestedProfile);
              const res = await fetchValidBoardText(
                `/api/fs/download?${params.toString()}`,
                matchedPath,
              );
              if ('text' in res) {
                loadedText = res.text;
              }
            }
          }
        }

        if (loadedText === null && import.meta.env.DEV) {
          for (const candidate of candidates) {
            const normalized = candidate.path.replace(/\\/g, '/');
            if (!isAbsoluteFilesystemPath(normalized)) continue;
            const fsUrl = normalized.startsWith('/') ? `/@fs${normalized}` : `/@fs/${normalized}`;
            const fsResponse = await fetch(fsUrl);
            if (fsResponse.ok && !isHtmlResponse(fsResponse)) {
              const fsBody = await fsResponse.text();
              if (!looksLikeHtml(fsBody)) {
                loadedText = fsBody;
                break;
              }
            }
          }
        }

        if (loadedText === null) {
          throw new Error(lastErrorMessage);
        }
        text = loadedText;
      } else {
        const res = await fetch(localPath);
        if (!res.ok) throw new Error(`HTTP ${res.status} loading ${getKicadPcbFileName(localPath)}`);
        text = await res.text();
        if (looksLikeHtml(text)) {
          throw new Error(`Received HTML instead of KiCad PCB data for ${getKicadPcbFileName(localPath)}`);
        }
      }

      const cleanText = text.replace(/^\uFEFF/, '');
      if (looksLikeHtml(cleanText)) {
        throw new Error(`Received HTML instead of KiCad PCB data for ${getKicadPcbFileName(localPath)}`);
      }
      if (cleanText.trim()) {
        setCurrentFileContent(cleanText);
        setActiveFileName(routeFileName || getKicadPcbFileName(localPath));
        setError(null);
      } else {
        throw new Error('Downloaded PCB file is empty');
      }
    } catch (err: unknown) {
      console.error('Error fetching PCB path:', err);
      setError(err instanceof Error ? err.message : 'Failed to fetch PCB file');
    } finally {
      setLoading(false);
    }
  }, [requestedProfile, requestedSessionId, routeFileName, routeState?.workspaceCwd, token]);

  const getOutput = async (docId: string) => {
    setLoading(true);
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const response = await axios.get(`${import.meta.env.VITE_NODE_URL}/getdoc/${docId}`, {
        params: { collection: 'cypress' },
        headers
      });
      const allPaths: string[] = response.data.data.output.data_paths || [];
      // Prioritize all files with .kicad_pcb extension
      const pcbPaths = allPaths.filter(p => p.toLowerCase().endsWith('.kicad_pcb') || p.toLowerCase().includes('.kicad_pcb'));
      const activePaths = pcbPaths.length > 0 ? pcbPaths : allPaths;
      setDatapaths(activePaths);
      if (activePaths.length > 0) {
        await loadBoardFromPath(activePaths[0]);
      } else {
        setLoading(false);
      }
    } catch (err) {
      console.error('Error getting document:', err);
      setError('Failed to load document');
      setLoading(false);
    }
  };

  const loadCsvFromPath = async (path: string) => {
    setCsvLoading(true);
    setCsvError(null);
    try {
      const urlresponse = await axios.get(`${import.meta.env.VITE_NODE_URL}/downloadfile`, {
        params: { file_path: path },
        headers: { Authorization: `Bearer ${token}` }
      });
      const downloadUrl = urlresponse.data?.url;
      if (downloadUrl) {
        const csvResponse = await fetch(downloadUrl);
        const csvText = await csvResponse.text();
        const lines = csvText.trim().split('\n');
        const rows = lines.map(line => line.split(',').map(cell => cell.trim()));
        const headers = rows[0].slice(0, 5);
        const dataRows = rows.slice(1).map(row => row.slice(0, 5));
        setCsvHeaders(headers);
        setCsvRows(dataRows);
      }
    } catch (err) {
      console.error(err);
      setCsvError('Failed to load CSV file');
    } finally {
      setCsvLoading(false);
    }
  };

  useEffect(() => {
    if (datapaths.length > 0) {
      const lastPath = datapaths[datapaths.length - 1];
      if (lastPath.endsWith('.csv')) {
        loadCsvFromPath(lastPath);
      }
    }
  }, [datapaths]);

  useEffect(() => {
    const queryPath =
      searchParams.get('file_path') ||
      searchParams.get('path') ||
      searchParams.get('file') ||
      routeState?.filePath;

    if (queryPath) {
      setDatapaths([queryPath]);
      setCurrentIndex(0);
      void loadBoardFromPath(queryPath);
    } else if (id) {
      if (id.startsWith('users/') || id.endsWith('.kicad_pcb')) {
        setDatapaths([id]);
        setCurrentIndex(0);
        void loadBoardFromPath(id);
      } else {
        void getOutput(id);
      }
    } else {
      setLoading(false);
    }
  }, [id, loadBoardFromPath, routeState?.filePath, searchParams]);

  const goPrev = async () => {
    if (currentIndex === 0) return;
    const newIndex = currentIndex - 1;
    setCurrentIndex(newIndex);
    await loadBoardFromPath(datapaths[newIndex]);
  };

  const goNext = async () => {
    if (currentIndex === datapaths.length - 1) return;
    const newIndex = currentIndex + 1;
    setCurrentIndex(newIndex);
    await loadBoardFromPath(datapaths[newIndex]);
  };

  const handleDownload = async () => {
    if (currentFileContent) {
      const blob = new Blob([currentFileContent], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = activeFileName || getKicadPcbFileName(datapaths[currentIndex] || 'board.kicad_pcb');
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      return;
    }

    if (datapaths[currentIndex] && import.meta.env.VITE_NODE_URL) {
      const urlresponse = await axios.get(`${import.meta.env.VITE_NODE_URL}/downloadfile`, {
        params: { file_path: datapaths[currentIndex] },
        headers: { Authorization: `Bearer ${token}` }
      });
      window.open(urlresponse.data.url, '_blank');
    }
  };

  if (loading) {
    return (
      <div className="h-[calc(100dvh-5.5rem)] min-h-[36rem] flex items-center justify-center bg-slate-50 text-slate-800 rounded-xl border border-slate-200">
        <div className="text-center">
          <Loader2 className="w-12 h-12 text-violet-600 animate-spin mx-auto mb-4" />
          <p className="text-lg font-bold text-slate-900">Loading PCB Design...</p>
        </div>
      </div>
    );
  }

  return (
    <Tabs defaultValue="thermal" className="w-full h-[calc(100dvh-5.5rem)] min-h-[36rem] flex flex-col bg-slate-50 overflow-hidden rounded-xl border border-slate-200">
      <TabsContent value="thermal" className="flex-1 min-h-0 h-full m-0 p-0 overflow-hidden">
        <PCBViewerCore
          initialContent={currentFileContent}
          loadError={error}
          fileName={activeFileName || (datapaths[currentIndex] ? getKicadPcbFileName(datapaths[currentIndex]) : undefined)}
          datapaths={datapaths}
          currentIndex={currentIndex}
          onPrev={goPrev}
          onNext={goNext}
          onDownload={handleDownload}
          onLocalFileLoaded={(name, content) => {
            setActiveFileName(name);
            setCurrentFileContent(content);
            setDatapaths([name]);
            setCurrentIndex(0);
            setError(null);
          }}
        />
      </TabsContent>

      <TabsContent value="si" className="flex-1 h-full m-0 p-6 overflow-auto bg-slate-50 text-slate-800">
        {csvLoading && <p className="text-slate-500 font-semibold text-sm">Loading CSV data...</p>}
        {csvError && <p className="text-rose-600 font-semibold text-sm">{csvError}</p>}
        {!csvLoading && !csvError && csvRows.length > 0 && (
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-xs">
            <table className="min-w-full text-sm text-slate-800">
              <thead className="bg-slate-50/90 border-b border-slate-200">
                <tr>
                  {csvHeaders.map((header, idx) => (
                    <th key={idx} className="px-4 py-3 text-left font-bold text-slate-700 text-xs uppercase tracking-wider">
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {csvRows.map((row, rowIdx) => (
                  <tr key={rowIdx} className="hover:bg-violet-50/40 transition-colors">
                    {row.map((cell, cellIdx) => (
                      <td key={cellIdx} className="px-4 py-2.5 text-xs text-slate-700 font-mono">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TabsContent>
    </Tabs>
  );
}

// ============================================================================
// REUSABLE PCB VIEWER EMBED COMPONENT
// ============================================================================

export interface PCBViewerEmbedProps {
  content?: string | null;
  fileName?: string;
  className?: string;
  defaultSidebarOpen?: boolean;
}

export function PCBViewerEmbed({ content, fileName, className, defaultSidebarOpen }: PCBViewerEmbedProps): JSX.Element {
  const handleDownload = () => {
    if (!content) return;
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || 'board.kicad_pcb';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className={`w-full h-full ${className || ''}`}>
      <PCBViewerCore
        initialContent={content}
        fileName={fileName}
        onDownload={handleDownload}
        defaultSidebarOpen={defaultSidebarOpen ?? false}
      />
    </div>
  );
}

export { PCBViewerEmbed as BoardViewerEmbed };
