import type { Status } from "@/components/ui/badge";

export interface ScoredProject { team: string; a: number; b: number; gap: number; final: number | null }

export interface DashboardData {
  projects: { status: Status; count: number }[];
  total: number;
  /** Null when the role may not see it. The server leaves it out of the reply. */
  onHold: number | null;
  scored: ScoredProject[];
  criteria: { name: string; max: number; a: number; b: number }[];
  queue: {
    current: { team: string; stage: string; round: 1 | 2; elapsed: string } | null;
    next: { team: string; stage: string }[];
    waiting: number;
    finishesAt: string;
  };
  usage: { spent: number; budget: number; judges: { judge: "A" | "B"; model: string; calls: number; tokens: number; cost: number }[] } | null;
}
