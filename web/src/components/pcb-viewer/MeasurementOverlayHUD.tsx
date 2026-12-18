import React, { useState } from 'react';
import { Copy, Check, X, Compass, ArrowRight, Ruler } from 'lucide-react';
import type { MeasurementResult } from './types';

interface MeasurementOverlayHUDProps {
  result: MeasurementResult;
  onClear: () => void;
  isLight?: boolean;
  viewMode?: '2D' | '3D';
}

export const MeasurementOverlayHUD: React.FC<MeasurementOverlayHUDProps> = ({
  result,
  onClear,
  isLight = false,
  viewMode = '3D'
}) => {
  const [unit, setUnit] = useState<'mm' | 'mils' | 'in'>('mm');
  const [copied, setCopied] = useState(false);

  const formatDistance = (mm: number, mils: number, inches: number) => {
    switch (unit) {
      case 'mils':
        return `${mils.toFixed(1)} mils`;
      case 'in':
        return `${inches.toFixed(4)} in`;
      case 'mm':
      default:
        return `${mm.toFixed(3)} mm`;
    }
  };

  const handleCopy = () => {
    const text = `${formatDistance(result.distanceMm, result.distanceMils, result.distanceIn || result.distanceMm / 25.4)} (ΔX: ${result.dxMm.toFixed(3)}mm, ΔY: ${result.dyMm.toFixed(3)}mm${result.dzMm ? `, ΔZ: ${result.dzMm.toFixed(3)}mm` : ''})`;
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const p1Label = result.p1?.snapLabel || result.start?.snapLabel;
  const p2Label = result.p2?.snapLabel || result.end?.snapLabel;

  return (
    <div
      className={`absolute top-3 left-3 sm:top-4 sm:left-4 p-3 sm:p-3.5 rounded-2xl border shadow-2xl z-30 flex flex-col gap-2.5 backdrop-blur-xl transition-all duration-200 select-none animate-in fade-in zoom-in-95 ${
        isLight
          ? 'bg-white/95 border-rose-200 text-slate-800 shadow-rose-500/10'
          : 'bg-slate-900/95 border-rose-500/40 text-slate-100 shadow-rose-950/40'
      }`}
      style={{ minWidth: 'min(280px, calc(100vw - 24px))', maxWidth: 'min(360px, calc(100vw - 24px))' }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 dark:border-slate-800/80 pb-2">
        <div className="flex items-center gap-1.5 font-bold text-rose-500 text-xs tracking-wide uppercase">
          <Ruler size={14} className="stroke-[2.5]" />
          <span>{viewMode} CAD Caliper</span>
        </div>

        <div className="flex items-center gap-1">
          {/* Unit Toggle Pill */}
          <div
            className={`flex items-center p-0.5 rounded-lg border text-[10px] font-mono font-bold ${
              isLight ? 'bg-slate-100 border-slate-200 text-slate-600' : 'bg-slate-800 border-slate-700 text-slate-300'
            }`}
          >
            {(['mm', 'mils', 'in'] as const).map((u) => (
              <button
                key={u}
                onClick={() => setUnit(u)}
                className={`px-1.5 py-0.5 rounded-md transition ${
                  unit === u
                    ? 'bg-rose-500 text-white shadow-xs'
                    : isLight
                      ? 'hover:text-slate-900 hover:bg-slate-200/60'
                      : 'hover:text-white hover:bg-slate-700/60'
                }`}
              >
                {u}
              </button>
            ))}
          </div>

          <button
            onClick={onClear}
            className={`p-1 rounded-lg transition ${
              isLight ? 'text-slate-400 hover:text-slate-700 hover:bg-slate-100' : 'text-slate-400 hover:text-white hover:bg-slate-800'
            }`}
            title="Clear measurement (ESC)"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Primary Distance Readout */}
      <div className="flex items-baseline justify-between gap-2 pt-0.5">
        <div>
          <div className="text-[11px] font-medium text-slate-400 dark:text-slate-500 uppercase tracking-wider">
            Direct Distance
          </div>
          <div className="text-xl font-black font-mono tracking-tight text-rose-600 dark:text-rose-400">
            {formatDistance(result.distanceMm, result.distanceMils, result.distanceIn || result.distanceMm / 25.4)}
          </div>
        </div>

        <button
          onClick={handleCopy}
          className={`flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold border transition ${
            copied
              ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
              : isLight
                ? 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
                : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
          }`}
          title="Copy measurement text"
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          <span className="text-[10px]">{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>

      {/* Snap Points Origin -> Destination */}
      {(p1Label || p2Label) && (
        <div
          className={`p-2 rounded-xl border text-[11px] flex flex-col gap-1 ${
            isLight ? 'bg-slate-50 border-slate-200/80 text-slate-700' : 'bg-slate-950/60 border-slate-800 text-slate-300'
          }`}
        >
          <div className="flex items-center gap-1.5 text-slate-400 dark:text-slate-500 text-[10px] font-bold uppercase">
            <span>Points</span>
          </div>
          <div className="flex items-center gap-1.5 font-mono text-[11px] truncate">
            <span className="text-amber-500 font-semibold truncate">{p1Label || 'Free Point 1'}</span>
            <ArrowRight size={12} className="shrink-0 text-slate-400" />
            <span className="text-cyan-400 font-semibold truncate">{p2Label || 'Free Point 2'}</span>
          </div>
        </div>
      )}

      {/* Delta Coordinates Grid */}
      <div
        className={`grid grid-cols-2 gap-2 p-2 rounded-xl border font-mono text-xs ${
          isLight ? 'bg-slate-50 border-slate-200/80' : 'bg-slate-950/60 border-slate-800'
        }`}
      >
        <div className="flex flex-col">
          <span className="text-[10px] text-slate-400 uppercase">ΔX (Width)</span>
          <span className="font-bold text-slate-800 dark:text-slate-200">
            {unit === 'mils' ? `${result.dxMils.toFixed(1)} mil` : `${result.dxMm.toFixed(3)} mm`}
          </span>
        </div>
        <div className="flex flex-col">
          <span className="text-[10px] text-slate-400 uppercase">ΔY (Height)</span>
          <span className="font-bold text-slate-800 dark:text-slate-200">
            {unit === 'mils' ? `${result.dyMils.toFixed(1)} mil` : `${result.dyMm.toFixed(3)} mm`}
          </span>
        </div>
        {result.dzMm !== undefined && result.dzMm > 0.001 && (
          <div className="flex flex-col">
            <span className="text-[10px] text-slate-400 uppercase">ΔZ (Depth)</span>
            <span className="font-bold text-slate-800 dark:text-slate-200">
              {unit === 'mils' ? `${(result.dzMils || 0).toFixed(1)} mil` : `${result.dzMm.toFixed(3)} mm`}
            </span>
          </div>
        )}
        {result.angleDeg !== undefined && (
          <div className="flex flex-col">
            <span className="text-[10px] text-slate-400 uppercase flex items-center gap-1">
              <Compass size={10} /> Angle (θ)
            </span>
            <span className="font-bold text-slate-800 dark:text-slate-200">
              {result.angleDeg.toFixed(1)}°
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
