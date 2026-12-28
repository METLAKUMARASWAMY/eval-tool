import type { Status } from "@/components/ui/badge";
import type { Job } from "@/features/hackathon/data";

export interface ScoredProject { team_name: string; judge_a: number; judge_b: number; gap: number }
export interface QueueTask { team_name: string | null; kind: Job["kind"]; round: number | null; started_at: string | null }
export interface JudgeUsage { judge: "A" | "B"; model: string; mode: string; calls: number; failed: number; input_tokens: number; output_tokens: number; cost: number; milliseconds: number }
export interface Spending { spent_usd: number; max_budget_usd: number | null; warning: boolean; paused: string | null; judges: JudgeUsage[] }

/** What everybody gets. The server sends scores to Viewers only after publishing. */
export interface DashboardData {
  total: number;
  statuses: { status: Status; count: number }[];
  provisional: boolean;
  published_at: string | null;
  rubric_version: number | null;
  scores: number[];
  /** The rest is never sent to Viewers. */
  test_mode?: boolean;
  points?: ScoredProject[];
  criteria?: { name: string; max_marks: number; a: number; b: number }[];
  queue?: { waiting: number; paused: boolean; current: QueueTask | null; next: QueueTask[]; finishes_at: string | null };
  next_review?: string | null;
  /** Null for Reviewers. */
  usage?: Spending | null;
}
