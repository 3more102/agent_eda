import { useMemo } from "react";
import { KicadPcbText } from "@/components/BoardViewerIconButton";
import { Markdown } from "@/components/Markdown";
import type { BoardViewerTargetOptions } from "@/lib/kicad-pcb";
import {
  parseReasoningMarkup,
  type ReasoningMarkupSegment,
} from "@/lib/reasoning-markup";

export function StructuredReasoning({
  content,
  highlightTerms,
  onOpenBoardViewer,
  boardViewerContext,
}: {
  content: string;
  highlightTerms?: string[];
  onOpenBoardViewer?: (filePath: string) => void;
  boardViewerContext?: BoardViewerTargetOptions;
}) {
  const segments = useMemo(() => parseReasoningMarkup(content), [content]);

  return (
    <div className="space-y-2">
      {segments.map((segment, index) => (
        <ReasoningSegment
          key={index}
          segment={segment}
          highlightTerms={highlightTerms}
          onOpenBoardViewer={onOpenBoardViewer}
          boardViewerContext={boardViewerContext}
        />
      ))}
    </div>
  );
}

function ReasoningSegment({
  segment,
  highlightTerms,
  onOpenBoardViewer,
  boardViewerContext,
}: {
  segment: ReasoningMarkupSegment;
  highlightTerms?: string[];
  onOpenBoardViewer?: (filePath: string) => void;
  boardViewerContext?: BoardViewerTargetOptions;
}) {
  if (segment.type === "prose") {
    return (
      <Markdown
        content={segment.content.trim()}
        highlightTerms={highlightTerms}
        onOpenBoardViewer={onOpenBoardViewer}
        boardViewerContext={boardViewerContext}
      />
    );
  }

  const label = segment.type === "action" ? "Action" : "Result";

  return (
    <div className="border border-border bg-secondary/40">
      <div className="border-b border-border px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-text-tertiary">
        {label}
      </div>
      <pre className="px-3 py-2.5 text-xs font-mono leading-relaxed overflow-x-auto whitespace-pre-wrap text-foreground">
        <code>
          <KicadPcbText
            text={segment.content}
            onOpenBoardViewer={onOpenBoardViewer}
            boardViewerContext={boardViewerContext}
          />
        </code>
      </pre>
    </div>
  );
}
