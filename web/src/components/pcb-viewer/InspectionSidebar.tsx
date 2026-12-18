// ============================================================================
// Inspection Sidebar & CAD Explorer
// Component details, Pinout tables, Searchable Netlist, Layer manager (Light & Dark)
// ============================================================================

import { useState, useMemo, type JSX } from 'react';
import {
  Layers,
  Cpu,
  Info,
  Search,
  ChevronRight,
  Eye,
  EyeOff,
  X
} from 'lucide-react';
import type {
  PCBData,
  VisibilityState,
  Footprint,
  NetInfo,
  ThemeMode
} from './types';

export interface InspectionSidebarProps {
  pcbData: PCBData;
  visibility: VisibilityState;
  selectedComponent: Footprint | null;
  selectedNet: number | null;
  theme?: ThemeMode;
  onToggleLayer: (key: keyof VisibilityState) => void;
  onSelectComponent: (fp: Footprint | null) => void;
  onSelectNet: (netId: number | null, netName?: string | null) => void;
  onFocusComponent?: (fp: Footprint) => void;
  onClose?: () => void;
}

export function InspectionSidebar({
  pcbData,
  visibility,
  selectedComponent,
  selectedNet,
  theme = 'light',
  onToggleLayer,
  onSelectComponent,
  onSelectNet,
  onFocusComponent,
  onClose
}: InspectionSidebarProps): JSX.Element {
  const [activeTab, setActiveTab] = useState<'layers' | 'component' | 'nets' | 'stats'>('layers');
  const [netSearch, setNetSearch] = useState('');
  const [compSearch, setCompSearch] = useState('');

  const isLight = theme === 'light';

  // Design Statistics
  const stats = useMemo(() => {
    const bw = (pcbData.bounds.maxX - pcbData.bounds.minX).toFixed(1);
    const bh = (pcbData.bounds.maxY - pcbData.bounds.minY).toFixed(1);
    const totalPads = pcbData.footprints.reduce((sum, f) => sum + f.pads.length, 0);

    return {
      width: bw,
      height: bh,
      thickness: pcbData.boardThickness || 1.6,
      components: pcbData.footprints.length,
      pads: totalPads,
      traces: pcbData.segments.length + pcbData.arcs.length,
      vias: pcbData.vias.length,
      zones: pcbData.zones.length,
      nets: pcbData.nets.size
    };
  }, [pcbData]);

  // Filtered Nets List
  const filteredNets = useMemo(() => {
    const list: NetInfo[] = [];
    pcbData.nets.forEach((name, id) => {
      const info = pcbData.netInfoMap?.get(id) || {
        id,
        name,
        padCount: 0,
        viaCount: 0,
        traceLength: 0
      };
      if (!netSearch || name.toLowerCase().includes(netSearch.toLowerCase()) || String(id).includes(netSearch)) {
        list.push(info);
      }
    });
    return list.sort((a, b) => b.padCount - a.padCount);
  }, [pcbData, netSearch]);

  // Filtered Components List
  const filteredComponents = useMemo(() => {
    if (!compSearch) return pcbData.footprints;
    const query = compSearch.toLowerCase();
    return pcbData.footprints.filter(
      f =>
        f.reference.toLowerCase().includes(query) ||
        f.value.toLowerCase().includes(query) ||
        f.footprintName.toLowerCase().includes(query)
    );
  }, [pcbData, compSearch]);

  return (
    <div
      className={`w-full h-full min-h-0 flex flex-col border-r select-none overflow-hidden ${
        isLight
          ? 'bg-white border-slate-200 text-slate-800'
          : 'bg-slate-900 border-slate-800 text-slate-200'
      }`}
    >
      {/* Navigation Tabs Header */}
      <div
        className={`flex items-center border-b p-1.5 shrink-0 gap-1 ${
          isLight ? 'bg-slate-50/90 border-slate-200' : 'bg-slate-950/60 border-slate-800'
        }`}
      >
        <button
          onClick={() => setActiveTab('layers')}
          className={`flex-1 py-1.5 px-2 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 ${
            activeTab === 'layers'
              ? 'bg-violet-600 text-white shadow-xs'
              : isLight
                ? 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
          }`}
          title="Layer Visibility"
        >
          <Layers size={13} />
          <span>Layers</span>
        </button>

        <button
          onClick={() => setActiveTab('component')}
          className={`flex-1 py-1.5 px-2 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 ${
            activeTab === 'component'
              ? 'bg-violet-600 text-white shadow-xs'
              : isLight
                ? 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
          }`}
          title="Component Inspector"
        >
          <Cpu size={13} />
          <span>Inspect</span>
        </button>

        <button
          onClick={() => setActiveTab('stats')}
          className={`flex-1 py-1.5 px-2 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 ${
            activeTab === 'stats'
              ? 'bg-violet-600 text-white shadow-xs'
              : isLight
                ? 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
          }`}
          title="Board Statistics"
        >
          <Info size={13} />
          <span>Stats</span>
        </button>

        {onClose && (
          <button
            onClick={onClose}
            className="md:hidden p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800/60 transition"
            title="Close Inspector"
          >
            <X size={15} />
          </button>
        )}
      </div>

      {/* TAB CONTENT: LAYERS */}
      {activeTab === 'layers' && (
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className={`text-xs font-bold uppercase tracking-wider ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                Physical Stack
              </h3>
            </div>
            <div
              className={`space-y-1 p-1.5 rounded-2xl border ${
                isLight ? 'bg-slate-50 border-slate-200/80' : 'bg-slate-950/40 border-slate-800/60'
              }`}
            >
              <LayerToggle
                label="PCB FR4 Substrate"
                color="#16A34A"
                active={visibility.board}
                isLight={isLight}
                onClick={() => onToggleLayer('board')}
              />
              <LayerToggle
                label="Top Solder Mask"
                color="#10B981"
                active={visibility.solderMask}
                isLight={isLight}
                onClick={() => onToggleLayer('solderMask')}
              />
              <LayerToggle
                label="Top Copper (F.Cu)"
                color="#D97706"
                active={visibility.topCopper}
                isLight={isLight}
                onClick={() => onToggleLayer('topCopper')}
              />
              <LayerToggle
                label="Bottom Copper (B.Cu)"
                color="#2563EB"
                active={visibility.bottomCopper}
                isLight={isLight}
                onClick={() => onToggleLayer('bottomCopper')}
              />
              {pcbData.copperLayers.length > 2 && (
                <LayerToggle
                  label={`Inner Copper (${pcbData.copperLayers.length - 2} layers)`}
                  color="#9333EA"
                  active={visibility.innerCopper}
                  isLight={isLight}
                  onClick={() => onToggleLayer('innerCopper')}
                />
              )}
            </div>
          </div>

          <div>
            <h3 className={`text-xs font-bold uppercase tracking-wider mb-2 ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
              Features & Non-Copper
            </h3>
            <div
              className={`space-y-1 p-1.5 rounded-2xl border ${
                isLight ? 'bg-slate-50 border-slate-200/80' : 'bg-slate-950/40 border-slate-800/60'
              }`}
            >
              <LayerToggle
                label={`SMD & THT Pads (${stats.pads})`}
                color="#EF4444"
                active={visibility.pads}
                isLight={isLight}
                onClick={() => onToggleLayer('pads')}
              />
              <LayerToggle
                label={`Copper Traces (${stats.traces})`}
                color="#F97316"
                active={visibility.traces}
                isLight={isLight}
                onClick={() => onToggleLayer('traces')}
              />
              <LayerToggle
                label={`Drill Vias (${stats.vias})`}
                color="#38BDF8"
                active={visibility.vias}
                isLight={isLight}
                onClick={() => onToggleLayer('vias')}
              />
              <LayerToggle
                label={`Copper Zones (${stats.zones})`}
                color="#A855F7"
                active={visibility.copperZones}
                isLight={isLight}
                onClick={() => onToggleLayer('copperZones')}
              />
              <LayerToggle
                label="Silkscreen Legend"
                color="#64748B"
                active={visibility.silkscreen}
                isLight={isLight}
                onClick={() => onToggleLayer('silkscreen')}
              />
              <LayerToggle
                label="Designator Labels (U1, R1)"
                color="#EAB308"
                active={visibility.labels}
                isLight={isLight}
                onClick={() => onToggleLayer('labels')}
              />
              <LayerToggle
                label="3D Component Bodies"
                color="#475569"
                active={visibility.components}
                isLight={isLight}
                onClick={() => onToggleLayer('components')}
              />
              <LayerToggle
                label={`Ratsnest Wires (${pcbData.ratsnest.length})`}
                color="#0284C7"
                active={visibility.ratsnest}
                isLight={isLight}
                onClick={() => onToggleLayer('ratsnest')}
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB CONTENT: COMPONENT INSPECTOR */}
      {activeTab === 'component' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {selectedComponent ? (
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
              <div className={`flex items-center justify-between border-b pb-3 ${isLight ? 'border-slate-200' : 'border-slate-800'}`}>
                <div>
                  <h2 className={`text-base font-extrabold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                    {selectedComponent.reference}
                  </h2>
                  <p className={`text-xs ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                    {selectedComponent.value || 'No value'}
                  </p>
                </div>
                <button
                  onClick={() => onSelectComponent(null)}
                  className={`px-2.5 py-1 text-xs font-bold rounded-lg border transition ${
                    isLight
                      ? 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
                      : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                  }`}
                >
                  Clear
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className={`p-2.5 rounded-xl border ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-950/60 border-slate-800'}`}>
                  <span className={`block text-[10px] uppercase font-bold ${isLight ? 'text-slate-400' : 'text-slate-500'}`}>Package</span>
                  <span className={`font-semibold truncate block ${isLight ? 'text-slate-800' : 'text-slate-200'}`} title={selectedComponent.footprintName}>
                    {selectedComponent.footprintName}
                  </span>
                </div>
                <div className={`p-2.5 rounded-xl border ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-950/60 border-slate-800'}`}>
                  <span className={`block text-[10px] uppercase font-bold ${isLight ? 'text-slate-400' : 'text-slate-500'}`}>Layer</span>
                  <span className="font-semibold text-emerald-600">{selectedComponent.layer}</span>
                </div>
                <div className={`p-2.5 rounded-xl border ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-950/60 border-slate-800'}`}>
                  <span className={`block text-[10px] uppercase font-bold ${isLight ? 'text-slate-400' : 'text-slate-500'}`}>Position</span>
                  <span className={`font-mono font-semibold ${isLight ? 'text-slate-800' : 'text-slate-200'}`}>
                    {selectedComponent.x.toFixed(2)}, {selectedComponent.y.toFixed(2)} mm
                  </span>
                </div>
                <div className={`p-2.5 rounded-xl border ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-950/60 border-slate-800'}`}>
                  <span className={`block text-[10px] uppercase font-bold ${isLight ? 'text-slate-400' : 'text-slate-500'}`}>Rotation</span>
                  <span className={`font-mono font-semibold ${isLight ? 'text-slate-800' : 'text-slate-200'}`}>
                    {selectedComponent.rotation.toFixed(0)}°
                  </span>
                </div>
              </div>

              {/* Pinout Table */}
              <div>
                <h4 className={`text-xs font-bold uppercase tracking-wider mb-2 ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                  Pinout & Connected Nets ({selectedComponent.pads.length})
                </h4>
                <div
                  className={`rounded-xl border overflow-hidden max-h-60 overflow-y-auto ${
                    isLight ? 'bg-white border-slate-200 shadow-xs' : 'bg-slate-950/60 border-slate-800'
                  }`}
                >
                  <table className="w-full text-xs text-left">
                    <thead
                      className={`border-b text-[10px] uppercase font-bold ${
                        isLight ? 'bg-slate-50 border-slate-200 text-slate-500' : 'bg-slate-900 border-slate-800 text-slate-400'
                      }`}
                    >
                      <tr>
                        <th className="py-2 px-2.5">Pin</th>
                        <th className="py-2 px-2.5">Type</th>
                        <th className="py-2 px-2.5">Net</th>
                      </tr>
                    </thead>
                    <tbody className={`divide-y ${isLight ? 'divide-slate-100' : 'divide-slate-800/60'}`}>
                      {selectedComponent.pads.map((p, idx) => (
                        <tr
                          key={idx}
                          onClick={() => {
                            if (p.net) onSelectNet(p.net, p.netName);
                          }}
                          className={`cursor-pointer transition-colors ${
                            selectedNet === p.net
                              ? isLight ? 'bg-cyan-50 text-cyan-900 font-bold' : 'bg-cyan-950/60 text-cyan-300'
                              : isLight ? 'hover:bg-violet-50/60' : 'hover:bg-slate-800/40'
                          }`}
                        >
                          <td className={`py-1.5 px-2.5 font-mono font-bold ${isLight ? 'text-slate-800' : 'text-slate-300'}`}>
                            {p.name || idx + 1}
                          </td>
                          <td className={`py-1.5 px-2.5 ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>{p.type}</td>
                          <td className="py-1.5 px-2.5 font-mono text-amber-600 font-semibold truncate max-w-[120px]">
                            {p.netName || (p.net ? `Net-${p.net}` : 'NC')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col p-4 overflow-hidden">
              <div className="relative mb-3 shrink-0">
                <Search size={14} className={`absolute left-3 top-1/2 -translate-y-1/2 ${isLight ? 'text-slate-400' : 'text-slate-500'}`} />
                <input
                  type="text"
                  placeholder="Filter components (e.g. U1, C5)..."
                  value={compSearch}
                  onChange={e => setCompSearch(e.target.value)}
                  className={`w-full pl-9 pr-3 py-2 border rounded-xl text-xs focus:outline-none focus:border-violet-500 ${
                    isLight
                      ? 'bg-white border-slate-200 text-slate-800 placeholder-slate-400 shadow-xs'
                      : 'bg-slate-950/80 border-slate-800 text-slate-200 placeholder-slate-500'
                  }`}
                />
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto space-y-1 pr-1">
                {filteredComponents.map(fp => (
                  <button
                    key={fp.reference || fp.id}
                    onClick={() => {
                      onSelectComponent(fp);
                      if (onFocusComponent) onFocusComponent(fp);
                    }}
                    className={`w-full p-2.5 rounded-xl border transition text-left flex items-center justify-between group cursor-pointer ${
                      isLight
                        ? 'bg-white hover:bg-violet-50/60 border-slate-200/80 shadow-xs'
                        : 'bg-slate-950/40 hover:bg-slate-800/60 border-slate-800/60'
                    }`}
                  >
                    <div>
                      <div className={`text-xs font-bold group-hover:text-violet-600 ${isLight ? 'text-slate-800' : 'text-slate-200'}`}>
                        {fp.reference}
                      </div>
                      <div className={`text-[11px] truncate max-w-[180px] ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                        {fp.value || fp.footprintName}
                      </div>
                    </div>
                    <ChevronRight size={14} className={isLight ? 'text-slate-400 group-hover:text-slate-700' : 'text-slate-600 group-hover:text-slate-300'} />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB CONTENT: NETLIST EXPLORER */}
      {activeTab === 'nets' && (
        <div className="flex-1 flex flex-col p-4 overflow-hidden">
          <div className="relative mb-3">
            <Search size={14} className={`absolute left-3 top-1/2 -translate-y-1/2 ${isLight ? 'text-slate-400' : 'text-slate-500'}`} />
            <input
              type="text"
              placeholder="Search nets (GND, +3V3)..."
              value={netSearch}
              onChange={e => setNetSearch(e.target.value)}
              className={`w-full pl-9 pr-3 py-2 border rounded-xl text-xs focus:outline-none focus:border-violet-500 ${
                isLight
                  ? 'bg-white border-slate-200 text-slate-800 placeholder-slate-400 shadow-xs'
                  : 'bg-slate-950/80 border-slate-800 text-slate-200 placeholder-slate-500'
              }`}
            />
          </div>

          <div className="flex-1 overflow-y-auto space-y-1 pr-1">
            {filteredNets.map(net => {
              const isSelected = selectedNet === net.id;
              return (
                <button
                  key={net.id}
                  onClick={() => onSelectNet(isSelected ? null : net.id, isSelected ? null : net.name)}
                  className={`w-full p-2.5 rounded-xl text-left border transition flex items-center justify-between ${
                    isSelected
                      ? isLight
                        ? 'bg-cyan-50 border-cyan-400 text-cyan-900 font-bold shadow-xs'
                        : 'bg-cyan-950/80 border-cyan-500/60 text-cyan-200'
                      : isLight
                        ? 'bg-white hover:bg-slate-50 border-slate-200/80 text-slate-700 shadow-xs'
                        : 'bg-slate-950/40 hover:bg-slate-800/60 border-slate-800/60 text-slate-300'
                  }`}
                >
                  <div className="truncate max-w-[160px]">
                    <div className="text-xs font-mono font-bold">{net.name}</div>
                    <div className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-slate-500'}`}>ID: {net.id}</div>
                  </div>
                  <div className="text-right text-[11px] font-mono">
                    <span className="text-amber-600 font-bold">{net.padCount}</span> pads
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB CONTENT: STATS */}
      {activeTab === 'stats' && (
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
          <h3 className={`text-xs font-bold uppercase tracking-wider mb-2 ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
            Board Dimensions
          </h3>
          <div className="grid grid-cols-3 gap-2">
            <div className={`p-3 rounded-2xl border text-center ${isLight ? 'bg-slate-50 border-slate-200 shadow-xs' : 'bg-slate-950/60 border-slate-800'}`}>
              <span className={`text-[10px] font-bold block uppercase ${isLight ? 'text-slate-400' : 'text-slate-500'}`}>Width</span>
              <span className={`text-sm font-extrabold ${isLight ? 'text-slate-900' : 'text-white'}`}>{stats.width}</span>
              <span className={`text-[10px] block ${isLight ? 'text-slate-400' : 'text-slate-500'}`}>mm</span>
            </div>
            <div className={`p-3 rounded-2xl border text-center ${isLight ? 'bg-slate-50 border-slate-200 shadow-xs' : 'bg-slate-950/60 border-slate-800'}`}>
              <span className={`text-[10px] font-bold block uppercase ${isLight ? 'text-slate-400' : 'text-slate-500'}`}>Height</span>
              <span className={`text-sm font-extrabold ${isLight ? 'text-slate-900' : 'text-white'}`}>{stats.height}</span>
              <span className={`text-[10px] block ${isLight ? 'text-slate-400' : 'text-slate-500'}`}>mm</span>
            </div>
            <div className={`p-3 rounded-2xl border text-center ${isLight ? 'bg-slate-50 border-slate-200 shadow-xs' : 'bg-slate-950/60 border-slate-800'}`}>
              <span className={`text-[10px] font-bold block uppercase ${isLight ? 'text-slate-400' : 'text-slate-500'}`}>Thick</span>
              <span className="text-sm font-extrabold text-emerald-600">{stats.thickness}</span>
              <span className={`text-[10px] block ${isLight ? 'text-slate-400' : 'text-slate-500'}`}>mm</span>
            </div>
          </div>

          <h3 className={`text-xs font-bold uppercase tracking-wider pt-2 mb-2 ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
            Complexity Metrics
          </h3>
          <div className="grid grid-cols-2 gap-2">
            <StatCard label="Components" value={stats.components} isLight={isLight} />
            <StatCard label="Total Pads" value={stats.pads} isLight={isLight} />
            <StatCard label="Traces" value={stats.traces} isLight={isLight} />
            <StatCard label="Vias" value={stats.vias} isLight={isLight} />
            <StatCard label="Copper Zones" value={stats.zones} isLight={isLight} />
            <StatCard label="Electrical Nets" value={stats.nets} isLight={isLight} />
          </div>
        </div>
      )}
    </div>
  );
}

function LayerToggle({
  label,
  color,
  active,
  isLight,
  onClick
}: {
  label: string;
  color: string;
  active: boolean;
  isLight: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`w-full py-2 px-3 rounded-xl flex items-center justify-between transition-colors ${
        active
          ? isLight ? 'hover:bg-slate-100' : 'hover:bg-slate-800/80'
          : 'opacity-40 hover:opacity-70'
      }`}
    >
      <div className="flex items-center gap-2.5">
        <div className="w-3 h-3 rounded-full shadow-xs shrink-0" style={{ backgroundColor: color }} />
        <span className={`text-xs font-semibold ${isLight ? 'text-slate-700' : 'text-slate-200'}`}>{label}</span>
      </div>
      {active ? (
        <Eye size={14} className={isLight ? 'text-slate-500' : 'text-slate-400'} />
      ) : (
        <EyeOff size={14} className={isLight ? 'text-slate-400' : 'text-slate-600'} />
      )}
    </button>
  );
}

function StatCard({ label, value, isLight }: { label: string; value: number | string; isLight: boolean }) {
  return (
    <div className={`p-3 rounded-2xl border ${isLight ? 'bg-slate-50 border-slate-200 shadow-xs' : 'bg-slate-950/60 border-slate-800'}`}>
      <div className={`text-lg font-extrabold ${isLight ? 'text-slate-900' : 'text-white'}`}>{value}</div>
      <div className={`text-[11px] font-medium ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>{label}</div>
    </div>
  );
}
