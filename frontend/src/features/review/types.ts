import type { Judge } from "@/components/ui/badge";

export type Evidence =
  | { type: "found"; file: string; from: number; to: number; quote: string; valid: boolean }
  | { type: "missing"; lookedIn: string[]; valid: boolean };

export interface Strength { reason: string; evidence: Evidence }
export interface Deduction { marksLost: number; reason: string; cause: string; evidence: Evidence; howToImprove: string }
export interface CriterionResult { score: number; strengths: Strength[]; deductions: Deduction[] }
export interface Criterion { id: string; name: string; max: number; description: string }
export interface Round { round: 1 | 2; judges: Record<Judge, { total: number; criteria: Record<string, CriterionResult> }> }

/** Like Round, but a judge may have no usable answer. */
export interface ShownRound { round: 1 | 2; judges: Record<Judge, { total: number | null; problem?: string; criteria: Record<string, CriterionResult> }> }

export const REASON_TEXT = {
  SCORE_GAP: "The judges were still more than 5 marks apart in the last round.",
  MODEL_FAILED: "One of the judges could not complete its evaluation.",
  INVALID_OUTPUT: "One of the judges returned an answer that did not follow the rules.",
  WEAK_EVIDENCE: "Too much of the cited evidence could not be found in the project.",
  DUPLICATE: "The same files were submitted by another team.",
  PLAGIARISM: "The code is very similar to another project.",
  INJECTION_SUSPECTED: "The project contains text that may try to influence the judges.",
  TRIMMED_CORE: "The project was too large, so some main source code was left out.",
  UNSUPPORTED_SUBMISSION: "The ZIP was unsafe or contained no source code.",
};
export type ReasonCode = keyof typeof REASON_TEXT;

export interface ReviewData {
  submissionId: string;
  team: string;
  rubricVersion: number;
  reasons: ReasonCode[];
  criteria: Criterion[];
  /** Empty when the judges were never called. */
  rounds: ShownRound[];
}

export interface CodeTarget { file: string; from?: number; to?: number }
