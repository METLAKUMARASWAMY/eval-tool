import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Judge, Status } from "@/components/ui/badge";
import type { ReasonCode } from "@/features/review/types";
import { api } from "@/lib/api";
import type { Role } from "@/lib/session";

export type HackathonStatus = "DRAFT" | "OPEN" | "CLOSED" | "PUBLISHED";
export interface Hackathon { id: string; name: string; status: HackathonStatus; created_at: string }
export interface HackathonDetail extends Hackathon { is_calibration: boolean }
export interface Setup extends HackathonDetail {
  closed_at: string | null;
  similarity_threshold: number;
  starter_file_name: string | null;
  starter_state: "NONE" | "PROCESSING" | "READY" | "FAILED";
  starter_problem: string | null;
  checked: boolean;
}
export interface Member { id: string; name: string; email: string; role: Role; is_active: boolean }

export interface Criterion { id: string; name: string; description: string; max_marks: number; low: string; medium: string; high: string }
export interface Rubric { id: string; version: number; status: "DRAFT" | "ACTIVE" | "ARCHIVED"; created_at: string; updated_at: string; used: boolean; total: number; problems: string[]; criteria: Criterion[] }

export type JobState = "QUEUED" | "RUNNING" | "DONE" | "FAILED";
/** Viewers get only the first four fields. The server leaves the others out. */
export interface Project {
  id: string;
  team_name: string;
  status: Status;
  uploaded_at: string;
  version?: number;
  is_kept?: boolean | null;
  file_name?: string;
  size_bytes?: number;
  is_late?: boolean;
  flags?: string[];
  problem?: string | null;
  job_state?: JobState | null;
  job_error?: string | null;
  /** The final score, from the judges or from a person. Viewers get it only after publishing. */
  score?: number | null;
}
export type FullProject = Required<Project>;
export interface Decision { decision: "CLEAR" | "DISQUALIFY"; reason: string; decided_by: string; decided_at: string }
export interface ProjectDetail extends FullProject {
  zip_sha256: string;
  tokens: number | null;
  token_limit: number;
  details: null | {
    files: { path: string; kind: string; lines: number; core: boolean }[];
    removed: { path: string; reason: string }[];
    removed_total: number;
    secrets: { path: string; line: number; type: string }[];
    injection: { path: string; line: number }[];
    summary: { stack: string[]; packages: string[]; entry_points: string[] };
  };
  versions: FullProject[];
  decisions: Decision[];
  /** The ZIP and the code are deleted 90 days after publishing. */
  files_deleted_at: string | null;
}
export interface Page<T> { items: T[]; total: number; page: number; page_size: number }

export interface MatchSide { id: string; team_name: string; version: number; is_kept: boolean | null; file_name: string; status: Status; uploaded_at: string; open_match_ids: string[]; decisions: Decision[] }
export interface Match { id: string; reason: "DUPLICATE" | "PLAGIARISM"; similarity: number; created_at: string; a: MatchSide; b: MatchSide }
export interface Plagiarism { last_check: null | { finished_at: string; threshold: number; projects: number; pairs: number; new_matches: number }; matches: Match[]; /** Below the limit. For information only. */ similar: SimilarPair[]; similar_from: number }
export interface SimilarPair { id: string; similarity: number; a: SimilarSide; b: SimilarSide }
export type SimilarSide = Pick<MatchSide, "id" | "team_name" | "status">;
export interface MatchCode { regions: { file_a: string; file_b: string; shared: number; lines_a: number[][]; lines_b: number[][] }[]; code_a: string[]; code_b: string[]; files_deleted_at: string | null }

export interface Job { id: number; kind: "PACK" | "CHECK" | "STARTER" | "EVALUATE" | "VERIFY"; round: number | null; state: JobState; attempts: number; error: string | null; team_name: string | null; submission_id: string | null; created_at: string; started_at: string | null; finished_at: string | null }
export interface Queue { paused: boolean; worker_online: boolean; waiting: number; running: number; failed: number; done: number; projects: Partial<Record<Status, number>>; undecided_teams: number; blockers: string[]; jobs: Job[] }

export interface Plan { projects: number; tokens: number; cost: number; tokens_two_rounds: number; cost_two_rounds: number }
export interface Evaluation {
  started_at: string | null;
  paused: "BUDGET" | "JUDGE_SETUP" | "JUDGES_CHANGED" | null;
  paused_detail: string | null;
  mode: "fake" | "test" | "live";
  judges: { judge: Judge; model: string }[];
  reevaluation_round: boolean;
  /** For the projects that still wait. */
  plan: Plan;
  /** For all clean projects, after a rubric change. */
  plan_again: Plan;
  spent_tokens: number;
  spent_usd: number;
  max_budget_usd: number | null;
  /** 80% or more of the budget is used. */
  budget_warning: boolean;
  limits: { judge: Judge; window: "minute" | "day"; used: number; limit: number }[];
}
type RawEvidence = { type: "found"; file: string; lines: string; quote: string; valid: boolean } | { type: "missing"; looked_in: string[]; valid: boolean };
export interface JudgeRun {
  model: string;
  status: "OK" | "MODEL_FAILED" | "INVALID_OUTPUT";
  problem: string | null;
  total: number | null;
  overall_feedback: string | null;
  evidence_valid: number;
  evidence_total: number;
  scores: { criterion_id: string; score: number; strengths: { reason: string; evidence: RawEvidence }[]; deductions: { marks_lost: number; reason: string; cause: string; evidence: RawEvidence; how_to_improve: string }[] }[];
}
export interface Result {
  test_mode: boolean;
  rubric_version: number | null;
  criteria: { id: string; name: string; description: string; max_marks: number }[];
  rounds: { round: 1 | 2; gap: number | null; outcome: "FINAL" | "ROUND_2" | "REVIEW"; reasons: ReasonCode[]; final_score: number | null; judges: Record<Judge, JudgeRun> }[];
  superseded: { rubric_version: number; round: number; total_a: number | null; total_b: number | null; outcome: string; final_score: number | null; superseded_at: string }[];
}

export interface Review {
  version: number;
  reviewer: string;
  rubric_version: number;
  started_from: "A" | "B" | "EMPTY";
  final_score: number;
  justification: string;
  created_at: string;
  superseded_at: string | null;
  superseded_why: "CHANGED" | "WITHDRAWN" | null;
  items: { criterion_id: string; mark: number; start_mark: number | null; reason: string | null }[];
}
/** `blocked` says why the project cannot be reviewed now. */
export interface Reviews { blocked: string | null; reasons: ReasonCode[]; rubric_version: number | null; criteria: Result["criteria"]; reviews: Review[] }
export interface ReviewQueueItem { id: string; team_name: string; status: Status; reasons: ReasonCode[]; total_a: number | null; total_b: number | null; final_score: number | null; reviewer: string | null; reviewed_at: string | null }
export interface PublishState { published_at: string | null; keep_files_days: number; files_deleted_at: string | null; blockers: string[]; projects: number; disqualified: number; test_mode: boolean }

export type ReportBlock =
  | { type: "heading"; text: string }
  | { type: "text"; text: string; strong: boolean }
  | { type: "facts"; rows: [string, string][] }
  | { type: "table"; columns: string[]; text_last: boolean; rows: string[][]; total: string[] | null }
  | { type: "items"; title: string; items: { title: string; lines: string[] }[] };
export interface Report { title: string; blocks: ReportBlock[] }

export const HACKATHON_STATUS: Record<HackathonStatus, string> = { DRAFT: "Draft", OPEN: "Open for uploads", CLOSED: "Submissions closed", PUBLISHED: "Published" };

/** Everything about one hackathon has a key that starts with ["h", id], so one change can refresh it all. */
export const useHackathonData = <T,>(id: string, path: string, { keepPrevious, ...options }: { refetchInterval?: number; enabled?: boolean; /** Show the old rows until the new ones are there. */ keepPrevious?: boolean } = {}) =>
  useQuery({ queryKey: ["h", id, path], queryFn: () => api<T>("GET", `/hackathons/${id}${path}`), ...options, ...(keepPrevious && { placeholderData: keepPreviousData }) });

export const useHackathons = () =>
  useQuery({ queryKey: ["hackathons"], queryFn: () => api<Page<Hackathon>>("GET", "/hackathons?page_size=100") });

/** Sends a change, then loads everything about this hackathon again. */
export function useChange<Input = void, Output = unknown>(id: string, send: (input: Input) => Promise<Output>, onSuccess?: (output: Output, input: Input) => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: async (output, input) => {
      onSuccess?.(output, input);
      await Promise.all([client.invalidateQueries({ queryKey: ["h", id] }), client.invalidateQueries({ queryKey: ["hackathons"] })]);
    },
  });
}
