/** Marker appended by `tools/clarify_tool.py::mark_recommended` to the first choice. */
export const CLARIFY_RECOMMENDED_LABEL = "(Recommended)";

export interface ClarifyQuestionItem {
  choices: string[] | null;
  multiSelect: boolean;
  qid: string;
  question: string;
}

export interface PendingClarifyRequest {
  lockedAnswers?: Record<string, string | null>;
  promptCard?: {
    executionGeneration: number;
    promptId: string;
  };
  questions: ClarifyQuestionItem[];
  requestId: string;
  respond?: (result: Record<string, unknown>) => void;
  sessionId: string;
}

export interface ClarifyResponseEntry {
  answer: string | null;
  multiSelect: boolean;
  question: string;
}

export interface QuestionDraft {
  choices: string[];
  draft: string;
}

export const EMPTY_QUESTION_DRAFT: QuestionDraft = { choices: [], draft: "" };

/** Strip the trailing `(Recommended)` presentation label without touching other option text. */
export function stripRecommendedChoice(choice: string): string {
  const trimmed = choice.trim();
  if (trimmed.toLowerCase().endsWith(CLARIFY_RECOMMENDED_LABEL.toLowerCase())) {
    return trimmed.slice(0, -CLARIFY_RECOMMENDED_LABEL.length).trim();
  }
  return trimmed;
}

/** Split an option string into its bare answer label and whether it is marked recommended. */
export function splitRecommendedChoice(choice: string): { bare: string; recommended: boolean } {
  const bare = stripRecommendedChoice(choice);
  return { bare, recommended: bare !== choice.trim() };
}

/** Normalize incoming `clarify` server-request questions into validated UI entries. */
export function normalizeClarifyQuestions(raw: unknown): ClarifyQuestionItem[] {
  if (!Array.isArray(raw)) return [];

  const result: ClarifyQuestionItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const qid = typeof record.qid === "string" ? record.qid.trim() : "";
    const question = typeof record.question === "string" ? record.question.trim() : "";
    if (!qid || !question) continue;

    const rawChoices = Array.isArray(record.choices)
      ? record.choices.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
      : [];
    const choices = rawChoices.length > 0 ? rawChoices : null;

    result.push({
      choices,
      multiSelect: record.multi_select === true && choices !== null,
      qid,
      question,
    });
  }
  return result;
}

/** Parse reconnect-replayed locked answers into staged choice selections + free-text drafts. */
export function hydrateStagedAnswers(
  questions: ClarifyQuestionItem[],
  lockedAnswers: Record<string, string | null> | undefined,
): Record<string, QuestionDraft> {
  if (!lockedAnswers) return {};
  const next: Record<string, QuestionDraft> = {};
  for (const question of questions) {
    const raw = lockedAnswers[question.qid];
    if (!raw) continue;
    let items = [raw];
    if (question.multiSelect) {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          items = parsed.map((entry) => String(entry));
        }
      } catch {
        // Leave non-JSON replayed text as a single custom value.
      }
    }
    const choices = question.choices ?? [];
    const matched = choices.filter((c) => items.includes(stripRecommendedChoice(c)));
    const unmatched = items.filter((v) => !choices.some((c) => stripRecommendedChoice(c) === v));
    next[question.qid] = { choices: matched, draft: unmatched.join(", ") };
  }
  return next;
}

export function serializeQuestionAnswer(question: ClarifyQuestionItem, state: QuestionDraft): string | null {
  const custom = state.draft.trim();
  if (question.multiSelect) {
    const values = [...state.choices.map(stripRecommendedChoice), ...(custom ? [custom] : [])];
    return values.length > 0 ? JSON.stringify(values) : null;
  }
  if (state.choices.length > 0) {
    return stripRecommendedChoice(state.choices[0]);
  }
  return custom || null;
}

/** Format a submitted/settled clarify answer for compact display in the chat transcript. */
export function formatClarifyDisplayAnswer(entry: ClarifyResponseEntry): string {
  if (!entry.answer) return "Skipped";
  if (entry.multiSelect) {
    try {
      const parsed: unknown = JSON.parse(entry.answer);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((v) => String(v)).join(", ");
      }
    } catch {
      // Fall through to raw string.
    }
  }
  return entry.answer;
}
