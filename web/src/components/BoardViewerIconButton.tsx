import { Fragment, useMemo, type ReactNode } from "react";
import { Eye } from "lucide-react";
import { useInRouterContext, useNavigate } from "react-router";
import {
  buildBoardViewerTarget,
  extractKicadPcbMatches,
  getKicadPcbFileName,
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
  const fileName = getKicadPcbFileName(filePath);
  return (
    <button
      type="button"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onActivate();
      }}
      title={`Open ${fileName} in Board Viewer`}
      aria-label={`Open ${fileName} in Board Viewer`}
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
        const target = buildBoardViewerTarget(filePath, targetOptions);
        navigate(target.url, { state: target.state });
      }}
    />
  );
}

/**
 * Icon button placed beside a `.kicad_pcb` path to navigate to `/board-viewer`.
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
        const target = buildBoardViewerTarget(props.filePath, props.targetOptions);
        window.location.assign(target.url);
      }}
    />
  );
}

/**
 * Renders plain or preformatted text with an inline Board Viewer icon button
 * immediately beside every detected `.kicad_pcb` file path.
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
  const matches = useMemo(() => extractKicadPcbMatches(text), [text]);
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
