import { Fragment, useMemo, type ReactNode } from "react";
import { Eye } from "lucide-react";
import { useInRouterContext, useNavigate } from "react-router";
import {
  buildViewableViewerTarget,
  extractViewableFileMatches,
  getKicadFileName,
  getViewableViewerName,
  type BoardViewerTargetOptions,
} from "@/lib/kicad-pcb";
import { cn } from "@/lib/utils";

export interface BoardViewerIconButtonProps {
  filePath: string;
  onOpen?: (filePath: string) => void;
  targetOptions?: BoardViewerTargetOptions;
  className?: string;
}

const BUTTON_CLASSES =
  "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 align-middle transition-colors hover:bg-emerald-500/20 hover:text-emerald-500 dark:text-emerald-400 dark:hover:text-emerald-300";

function BoardViewerButtonBase({
  filePath,
  className,
  onActivate,
}: {
  filePath: string;
  className?: string;
  onActivate: () => void;
}) {
  const fileName = getKicadFileName(filePath);
  const viewerName = getViewableViewerName(filePath);
  return (
    <button
      type="button"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onActivate();
      }}
      title={`Open ${fileName} in ${viewerName}`}
      aria-label={`Open ${fileName} in ${viewerName}`}
      className={cn(BUTTON_CLASSES, className)}
    >
      <Eye className="h-3.5 w-3.5" />
    </button>
  );
}

function RouterBoardViewerIconButton({
  filePath,
  onOpen,
  targetOptions,
  className,
}: BoardViewerIconButtonProps) {
  const navigate = useNavigate();
  return (
    <BoardViewerButtonBase
      filePath={filePath}
      className={className}
      onActivate={() => {
        if (onOpen) {
          onOpen(filePath);
          return;
        }
        const target = buildViewableViewerTarget(filePath, targetOptions);
        navigate(target.url, { state: target.state });
      }}
    />
  );
}

/**
 * Icon button placed beside a `.kicad_pcb`, `.kicad_sch`, or image path to
 * navigate to `/board-viewer`, `/schematic-viewer`, or `/image-viewer`.
 * Safely works both inside and outside React Router (e.g. static unit tests).
 */
export function BoardViewerIconButton(props: BoardViewerIconButtonProps) {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return <RouterBoardViewerIconButton {...props} />;
  }

  return (
    <BoardViewerButtonBase
      filePath={props.filePath}
      className={props.className}
      onActivate={() => {
        if (props.onOpen) {
          props.onOpen(props.filePath);
          return;
        }
        const target = buildViewableViewerTarget(props.filePath, props.targetOptions);
        window.location.assign(target.url);
      }}
    />
  );
}

/**
 * Renders plain or preformatted text with an inline viewer icon button
 * immediately beside every detected `.kicad_pcb`, `.kicad_sch`, or image path.
 */
export function KicadPcbText({
  text,
  onOpenBoardViewer,
  boardViewerContext,
  renderSegment,
}: {
  text: string;
  onOpenBoardViewer?: (filePath: string) => void;
  boardViewerContext?: BoardViewerTargetOptions;
  renderSegment?: (segment: string, key: string) => ReactNode;
}) {
  const matches = useMemo(() => extractViewableFileMatches(text), [text]);
  const renderPart = renderSegment ?? ((segment: string) => segment);

  if (matches.length === 0) {
    return <>{renderPart(text, "only")}</>;
  }

  const parts: ReactNode[] = [];
  let cursor = 0;

  matches.forEach((match, idx) => {
    if (match.start > cursor) {
      parts.push(
        <Fragment key={`pre-${idx}`}>
          {renderPart(text.slice(cursor, match.start), `pre-${idx}`)}
        </Fragment>,
      );
    }
    parts.push(
      <Fragment key={`pcb-${idx}`}>
        {renderPart(text.slice(match.start, match.end), `pcb-${idx}`)}
        <BoardViewerIconButton
          className="ml-1"
          filePath={match.path}
          onOpen={onOpenBoardViewer}
          targetOptions={boardViewerContext}
        />
      </Fragment>,
    );
    cursor = match.end;
  });

  if (cursor < text.length) {
    parts.push(
      <Fragment key="tail">
        {renderPart(text.slice(cursor), "tail")}
      </Fragment>,
    );
  }

  return <>{parts}</>;
}
