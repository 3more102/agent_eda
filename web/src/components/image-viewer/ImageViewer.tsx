import React, { useCallback, useEffect, useRef, useState, type JSX } from "react";
import {
  Download,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useLocation, useSearchParams } from "react-router";
import {
  loadImageFile,
  type KicadViewerLocationState,
} from "@/lib/kicad-file-loader";
import { getImageExtension, getImageMimeType, getKicadFileName } from "@/lib/kicad-pcb";

type SurfaceBackdrop = "checker" | "dark" | "light";

const ACCEPTED_IMAGE_EXTENSIONS = ".svg,.png,.jpg,.jpeg,.webp,.gif,.bmp,image/svg+xml,image/png,image/jpeg,image/webp,image/gif,image/bmp";

function formatFileSize(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatFormatLabel(fileName: string, mimeType: string): string {
  const ext = getImageExtension(fileName);
  if (ext) return ext.slice(1).toUpperCase();
  if (mimeType === "image/svg+xml") return "SVG";
  if (mimeType.startsWith("image/")) return mimeType.slice("image/".length).toUpperCase();
  return "IMAGE";
}

export interface ImageViewerEmbedProps {
  src: string;
  fileName?: string;
  mimeType?: string;
  fileSize?: number | null;
  onOpenFileClick?: () => void;
  onDownload?: () => void;
  className?: string;
}

export function ImageViewerEmbed({
  src,
  fileName = "image",
  mimeType = "",
  fileSize = null,
  onOpenFileClick,
  onDownload,
  className,
}: ImageViewerEmbedProps): JSX.Element {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [rotation, setRotation] = useState(0);
  const [backdrop, setBackdrop] = useState<SurfaceBackdrop>("checker");
  const [imgError, setImgError] = useState<string | null>(null);
  const dragStateRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  const computeFitZoom = useCallback(
    (natW: number, natH: number, rotDeg: number): number => {
      const box = viewportRef.current?.getBoundingClientRect();
      if (!box || box.width <= 0 || box.height <= 0 || natW <= 0 || natH <= 0) return 1;
      const rotated = rotDeg % 180 !== 0;
      const w = rotated ? natH : natW;
      const h = rotated ? natW : natH;
      const pad = 48;
      const scale = Math.min((box.width - pad) / w, (box.height - pad) / h);
      return Math.max(0.05, Math.min(8, scale));
    },
    [],
  );

  const fitView = useCallback(
    (size = naturalSize, rotDeg = rotation) => {
      if (!size) {
        setZoom(1);
        setPan({ x: 0, y: 0 });
        return;
      }
      setZoom(computeFitZoom(size.width, size.height, rotDeg));
      setPan({ x: 0, y: 0 });
    },
    [computeFitZoom, naturalSize, rotation],
  );

  const handleImageLoad = useCallback(
    (event: React.SyntheticEvent<HTMLImageElement>) => {
      const img = event.currentTarget;
      const natW = img.naturalWidth || img.width || 0;
      const natH = img.naturalHeight || img.height || 0;
      const nextSize = natW > 0 && natH > 0 ? { width: natW, height: natH } : null;
      setNaturalSize(nextSize);
      setImgError(null);
      setRotation(0);
      setPan({ x: 0, y: 0 });
      if (nextSize) {
        setZoom(computeFitZoom(nextSize.width, nextSize.height, 0));
      } else {
        setZoom(1);
      }
    },
    [computeFitZoom],
  );

  const handleWheel = useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.14 : 1 / 1.14;
    setZoom((prev) => Math.max(0.05, Math.min(16, prev * factor)));
  }, []);

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      dragStateRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        origX: pan.x,
        origY: pan.y,
      };
    },
    [pan.x, pan.y],
  );

  const handlePointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    setPan({
      x: drag.origX + (event.clientX - drag.startX),
      y: drag.origY + (event.clientY - drag.startY),
    });
  }, []);

  const handlePointerUp = useCallback(() => {
    dragStateRef.current = null;
  }, []);

  const backdropStyle: React.CSSProperties =
    backdrop === "checker"
      ? {
          backgroundColor: "#141821",
          backgroundImage:
            "linear-gradient(45deg, #1d2330 25%, transparent 25%), linear-gradient(-45deg, #1d2330 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1d2330 75%), linear-gradient(-45deg, transparent 75%, #1d2330 75%)",
          backgroundSize: "20px 20px",
          backgroundPosition: "0 0, 0 10px, 10px -10px, -10px 0",
        }
      : backdrop === "light"
        ? { backgroundColor: "#f8fafc" }
        : { backgroundColor: "#0b0f17" };

  const formatLabel = formatFormatLabel(fileName, mimeType);
  const sizeLabel = formatFileSize(fileSize);

  return (
    <div className={`flex h-full w-full flex-col bg-slate-950 text-slate-100 ${className || ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-3 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <ImageIcon className="h-4 w-4 shrink-0 text-violet-400" />
          <span className="truncate font-mono font-semibold text-slate-100" title={fileName}>
            {fileName}
          </span>
          <span className="rounded bg-violet-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-violet-300">
            {formatLabel}
          </span>
          {naturalSize && (
            <span className="font-mono text-[11px] text-slate-400">
              {naturalSize.width} × {naturalSize.height} px
            </span>
          )}
          {sizeLabel && (
            <span className="font-mono text-[11px] text-slate-500">{sizeLabel}</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center rounded-md border border-slate-700 bg-slate-950/70 p-0.5">
            {(["checker", "dark", "light"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setBackdrop(mode)}
                className={`rounded px-2 py-0.5 text-[11px] capitalize transition ${
                  backdrop === mode
                    ? "bg-violet-600 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.05, z / 1.25))}
            title="Zoom out"
            aria-label="Zoom out"
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[3.2rem] text-center font-mono text-[11px] text-slate-300">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(16, z * 1.25))}
            title="Zoom in"
            aria-label="Zoom in"
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            title="Actual size (100%)"
            className="rounded border border-slate-700 bg-slate-800/80 px-2 py-1 font-mono text-[11px] text-slate-200 hover:bg-slate-700"
          >
            1:1
          </button>
          <button
            type="button"
            onClick={() => fitView()}
            title="Fit to screen"
            aria-label="Fit to screen"
            className="inline-flex h-7 items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-2 text-[11px] text-slate-200 hover:bg-slate-700"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            Fit
          </button>
          <button
            type="button"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            title="Rotate 90°"
            aria-label="Rotate 90 degrees"
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700"
          >
            <RotateCw className="h-3.5 w-3.5" />
          </button>
          {onOpenFileClick && (
            <button
              type="button"
              onClick={onOpenFileClick}
              className="inline-flex h-7 items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-2 text-[11px] text-slate-200 hover:bg-slate-700"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Open
            </button>
          )}
          {onDownload && (
            <button
              type="button"
              onClick={onDownload}
              aria-label={`Download ${fileName}`}
              className="inline-flex h-7 items-center gap-1 rounded border border-violet-500/40 bg-violet-600/20 px-2 text-[11px] text-violet-200 hover:bg-violet-600/35"
            >
              <Download className="h-3.5 w-3.5" />
              Download
            </button>
          )}
        </div>
      </div>

      <div
        ref={viewportRef}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        style={backdropStyle}
        className="relative flex flex-1 cursor-grab items-center justify-center overflow-hidden select-none active:cursor-grabbing"
      >
        {imgError ? (
          <div className="rounded-lg border border-rose-500/40 bg-slate-900/90 px-4 py-3 text-xs text-rose-300">
            {imgError}
          </div>
        ) : (
          <img
            src={src}
            alt={fileName}
            draggable={false}
            onLoad={handleImageLoad}
            onError={() => setImgError(`Could not decode image: ${fileName}`)}
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
              transformOrigin: "center center",
              maxWidth: "none",
              maxHeight: "none",
              imageRendering: zoom >= 4 ? "pixelated" : "auto",
            }}
          />
        )}
      </div>
    </div>
  );
}

export default function ImageViewer(): JSX.Element {
  const [imageState, setImageState] = useState<{
    objectUrl: string;
    blob: Blob;
    fileName: string;
    mimeType: string;
    size: number;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const routeState = (location.state as KicadViewerLocationState | null) ?? null;

  const queryPath =
    searchParams.get("file_path") ||
    searchParams.get("path") ||
    searchParams.get("file") ||
    routeState?.filePath ||
    "";
  const requestedProfile = searchParams.get("profile") || null;
  const requestedSessionId = searchParams.get("session_id") || null;
  const routeFileName = routeState?.fileName ?? null;
  const workspaceCwd = routeState?.workspaceCwd ?? null;

  const replaceImage = useCallback(
    (next: { blob: Blob; fileName: string; mimeType: string; size: number } | null) => {
      if (activeObjectUrlRef.current) {
        URL.revokeObjectURL(activeObjectUrlRef.current);
        activeObjectUrlRef.current = null;
      }
      if (!next) {
        setImageState(null);
        return;
      }
      const objectUrl = URL.createObjectURL(next.blob);
      activeObjectUrlRef.current = objectUrl;
      setImageState({ objectUrl, ...next });
    },
    [],
  );

  useEffect(() => {
    return () => {
      if (activeObjectUrlRef.current) {
        URL.revokeObjectURL(activeObjectUrlRef.current);
        activeObjectUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!queryPath) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    replaceImage(null);

    void loadImageFile({
      rawPath: queryPath,
      profile: requestedProfile,
      sessionId: requestedSessionId,
      workspaceCwd,
      routeFileName,
    })
      .then((loaded) => {
        if (cancelled) return;
        replaceImage(loaded);
        setError("");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to load image file");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [queryPath, replaceImage, requestedProfile, requestedSessionId, routeFileName, workspaceCwd]);

  const loadLocalFile = useCallback(
    (file: File | undefined) => {
      if (!file) return;
      const mime = file.type || getImageMimeType(file.name) || "";
      if (!mime.startsWith("image/") && !getImageExtension(file.name)) {
        setError("Unsupported file type. Select an .svg, .png, .jpg, .jpeg, .webp, .gif, or .bmp file.");
        return;
      }
      setError("");
      replaceImage({
        blob: file,
        fileName: file.name,
        mimeType: mime,
        size: file.size,
      });
    },
    [replaceImage],
  );

  const handleDownload = useCallback(() => {
    if (!imageState) return;
    const anchor = document.createElement("a");
    anchor.href = imageState.objectUrl;
    anchor.download = imageState.fileName || getKicadFileName(queryPath || "image.png", "image.png");
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  }, [imageState, queryPath]);

  const fileInput = (
    <input
      ref={fileInputRef}
      type="file"
      accept={ACCEPTED_IMAGE_EXTENSIONS}
      style={{ display: "none" }}
      onChange={(e) => {
        loadLocalFile(e.target.files?.[0]);
        e.target.value = "";
      }}
    />
  );

  if (loading) {
    return (
      <div className="flex h-[calc(100dvh-5.5rem)] min-h-[36rem] items-center justify-center rounded-xl border border-slate-800 bg-slate-950 text-slate-200">
        {fileInput}
        <div className="text-center">
          <Loader2 className="mx-auto mb-4 h-12 w-12 animate-spin text-violet-400" />
          <p className="text-lg font-semibold text-slate-100">Loading Image...</p>
        </div>
      </div>
    );
  }

  if (imageState) {
    return (
      <div className="h-[calc(100dvh-5.5rem)] min-h-[36rem] w-full overflow-hidden rounded-xl border border-slate-800">
        {fileInput}
        <ImageViewerEmbed
          src={imageState.objectUrl}
          fileName={imageState.fileName}
          mimeType={imageState.mimeType}
          fileSize={imageState.size}
          onOpenFileClick={() => fileInputRef.current?.click()}
          onDownload={handleDownload}
        />
      </div>
    );
  }

  return (
    <div
      className="flex h-[calc(100dvh-5.5rem)] min-h-[36rem] w-full flex-col items-center justify-center rounded-xl border border-slate-800 bg-slate-950 text-slate-200"
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        loadLocalFile(e.dataTransfer.files[0]);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
    >
      {fileInput}
      <div
        className={`max-w-md rounded-xl border-2 border-dashed p-10 text-center transition ${
          dragging ? "border-violet-400 bg-violet-950/20" : "border-slate-700 bg-slate-900/50"
        }`}
      >
        <ImageIcon className="mx-auto mb-3 h-10 w-10 text-violet-400" />
        <div className="mb-2 text-base font-semibold text-slate-100">
          Drop an SVG, PNG, or JPG image here
        </div>
        <p className="mb-4 text-xs text-slate-400">
          Supports .svg, .png, .jpg, .jpeg, .webp, .gif, and .bmp
        </p>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="rounded-md border border-slate-700 bg-slate-800 px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
        >
          Select Image File
        </button>
        {error && <div className="mt-4 text-xs text-rose-400">{error}</div>}
      </div>
    </div>
  );
}
