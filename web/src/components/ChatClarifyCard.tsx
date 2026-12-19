import { Button } from "@nous-research/ui/ui/components/button";
import { Check, HelpCircle, LoaderCircle, Sparkles, X } from "lucide-react";
import { useMemo, useState } from "react";

import {
  type ClarifyQuestionItem,
  type ClarifyResponseEntry,
  EMPTY_QUESTION_DRAFT,
  formatClarifyDisplayAnswer,
  hydrateStagedAnswers,
  type PendingClarifyRequest,
  type QuestionDraft,
  serializeQuestionAnswer,
  splitRecommendedChoice,
} from "@/lib/chat-clarify";

export function ChatClarifyCard({
  onSkip,
  onSubmit,
  request,
  submitting,
}: {
  onSkip: () => void;
  onSubmit: (answers: Record<string, string | null>) => void;
  request: PendingClarifyRequest;
  submitting: boolean;
}) {
  const [staged, setStaged] = useState<Record<string, QuestionDraft>>(() =>
    hydrateStagedAnswers(request.questions, request.lockedAnswers),
  );

  const serializedByQid = useMemo(() => {
    const map: Record<string, string | null> = {};
    for (const q of request.questions) {
      map[q.qid] = serializeQuestionAnswer(q, staged[q.qid] ?? EMPTY_QUESTION_DRAFT);
    }
    return map;
  }, [request.questions, staged]);

  const answeredCount = request.questions.filter((q) => serializedByQid[q.qid] !== null).length;
  const hasRecommended = request.questions.some((q) =>
    Boolean(q.choices?.some((choice) => splitRecommendedChoice(choice).recommended)),
  );

  const toggleChoice = (question: ClarifyQuestionItem, choice: string) => {
    setStaged((current) => {
      const prev = current[question.qid] ?? EMPTY_QUESTION_DRAFT;
      const nextChoices = question.multiSelect
        ? prev.choices.includes(choice)
          ? prev.choices.filter((c) => c !== choice)
          : [...prev.choices, choice]
        : [choice];
      return {
        ...current,
        [question.qid]: {
          choices: nextChoices,
          draft: question.multiSelect ? prev.draft : "",
        },
      };
    });
  };

  const updateDraft = (question: ClarifyQuestionItem, draft: string) => {
    setStaged((current) => {
      const prev = current[question.qid] ?? EMPTY_QUESTION_DRAFT;
      return {
        ...current,
        [question.qid]: {
          choices: question.multiSelect ? prev.choices : [],
          draft,
        },
      };
    });
  };

  const applyRecommendedDefaults = () => {
    setStaged((current) => {
      const next = { ...current };
      for (const question of request.questions) {
        const rec = question.choices?.find((choice) => splitRecommendedChoice(choice).recommended);
        if (!rec) continue;
        next[question.qid] = { choices: [rec], draft: "" };
      }
      return next;
    });
  };

  return (
    <form
      aria-label="Clarifying questions"
      className="rounded-2xl border border-primary/30 bg-background-base/95 p-4 shadow-sm"
      data-clarify-card={request.requestId}
      onSubmit={(event) => {
        event.preventDefault();
        if (!submitting && answeredCount > 0) {
          onSubmit(serializedByQid);
        }
      }}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border/50 pb-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
          <HelpCircle aria-hidden="true" className="size-4 text-primary" />
          <span>Quick specs check</span>
          <span className="rounded-full bg-secondary/70 px-2 py-0.5 text-[11px] font-medium text-text-secondary">
            {answeredCount}/{request.questions.length} answered
          </span>
        </div>
        {hasRecommended && (
          <Button
            disabled={submitting}
            onClick={applyRecommendedDefaults}
            outlined
            prefix={<Sparkles className="size-3.5 text-primary" />}
            size="sm"
            type="button"
          >
            Use recommended
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-4">
        {request.questions.map((question, qIndex) => {
          const state = staged[question.qid] ?? EMPTY_QUESTION_DRAFT;
          const choices = question.choices ?? [];

          return (
            <div
              className="flex flex-col gap-2"
              data-clarify-question={question.qid}
              key={question.qid}
            >
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-medium leading-5 text-foreground">
                  {request.questions.length > 1 ? `${qIndex + 1}. ` : ""}
                  {question.question}
                </p>
                {choices.length > 0 && (
                  <span className="shrink-0 rounded-md bg-secondary/60 px-1.5 py-0.5 text-[10px] font-medium text-text-tertiary">
                    {question.multiSelect ? "Multi-select" : "Pick one"}
                  </span>
                )}
              </div>

              {choices.length > 0 && (
                <div className="grid gap-1.5 sm:grid-cols-2" role="group">
                  {choices.map((choice) => {
                    const { bare, recommended } = splitRecommendedChoice(choice);
                    const selected = state.choices.includes(choice);
                    return (
                      <button
                        aria-pressed={selected}
                        className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-left text-xs leading-4 transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                          selected
                            ? "border-primary bg-primary/10 text-foreground"
                            : "border-border/70 bg-background-base text-text-secondary hover:border-primary/40 hover:bg-primary/5 hover:text-foreground"
                        }`}
                        disabled={submitting}
                        key={choice}
                        onClick={() => toggleChoice(question, choice)}
                        type="button"
                      >
                        <span
                          aria-hidden="true"
                          className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded ${
                            question.multiSelect ? "rounded-sm" : "rounded-full"
                          } border ${
                            selected
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border text-transparent"
                          }`}
                        >
                          <Check className="size-2.5" />
                        </span>
                        <span className="min-w-0 flex-1 break-words">
                          <span>{bare}</span>
                          {recommended && (
                            <span className="ml-1.5 inline-flex items-center rounded-full bg-primary/15 px-1.5 py-px text-[10px] font-semibold text-primary">
                              Recommended
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              <input
                aria-label={choices.length > 0 ? `${question.question} (Other)` : question.question}
                className="w-full rounded-xl border border-border/70 bg-background-base px-3 py-1.5 text-xs text-foreground outline-none placeholder:text-text-tertiary focus:border-primary/50 focus:ring-2 focus:ring-primary/10 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={submitting}
                onChange={(event) => updateDraft(question, event.target.value)}
                placeholder={
                  choices.length > 0 ? "Other (type a custom answer)…" : "Type your answer…"
                }
                type="text"
                value={state.draft}
              />
            </div>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-border/50 pt-3">
        <Button
          disabled={submitting}
          ghost
          onClick={onSkip}
          prefix={<X className="size-3.5" />}
          size="sm"
          type="button"
        >
          Skip
        </Button>
        <Button
          disabled={submitting || answeredCount === 0}
          prefix={submitting ? <LoaderCircle className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
          size="sm"
          type="submit"
        >
          {submitting ? "Sending…" : "Confirm & continue"}
        </Button>
      </div>
    </form>
  );
}

export function ChatClarifySettledCard({
  entries,
  outcome,
}: {
  entries: ClarifyResponseEntry[];
  outcome: "skipped" | "submitted";
}) {
  return (
    <div className="max-w-[92%] rounded-2xl border border-border/70 bg-secondary/40 px-4 py-3 text-xs text-foreground sm:max-w-[85%]">
      <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-text-secondary">
        <HelpCircle aria-hidden="true" className="size-3.5 text-primary" />
        <span>{outcome === "skipped" ? "Questions skipped" : "Selected specs"}</span>
      </div>
      <dl className="flex flex-col gap-1">
        {entries.map((entry, idx) => (
          <div className="flex flex-wrap gap-x-1.5" key={`${idx}-${entry.question}`}>
            <dt className="font-medium text-text-secondary">{entry.question}:</dt>
            <dd className={entry.answer ? "text-foreground" : "italic text-text-tertiary"}>
              {formatClarifyDisplayAnswer(entry)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
