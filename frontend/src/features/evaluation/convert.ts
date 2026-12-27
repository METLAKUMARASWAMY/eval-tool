import type { Judge } from "@/components/ui/badge";
import type { JudgeRun, Result } from "@/features/hackathon/data";
import type { CriterionResult, Evidence, ShownRound } from "@/features/review/types";

type Raw = JudgeRun["scores"][number]["deductions"][number]["evidence"];

function evidence(raw: Raw): Evidence {
  if (raw.type === "missing") return { type: "missing", lookedIn: raw.looked_in, valid: raw.valid };
  // The judge wrote the line numbers. Wrong ones are shown as line 1 and marked as not confirmed.
  const [from = 1, to = from] = (raw.lines.match(/\d+/g) ?? []).map(Number);
  return { type: "found", file: raw.file, from, to, quote: raw.quote, valid: raw.valid };
}

function judge(run: JudgeRun): ShownRound["judges"][Judge] {
  const criteria: Record<string, CriterionResult> = {};
  for (const s of run.scores) {
    criteria[s.criterion_id] = {
      score: s.score,
      strengths: s.strengths.map((x) => ({ reason: x.reason, evidence: evidence(x.evidence) })),
      deductions: s.deductions.map((x) => ({ marksLost: x.marks_lost, reason: x.reason, cause: x.cause, evidence: evidence(x.evidence), howToImprove: x.how_to_improve })),
    };
  }
  return { total: run.total, problem: run.problem ?? undefined, criteria };
}

export const toRounds = (result: Result): ShownRound[] => result.rounds.map((r) => ({ round: r.round, judges: { A: judge(r.judges.A), B: judge(r.judges.B) } }));

/** Splits the packed project into its files. Line numbers stay as they are in the real file. */
export function packedFiles(text: string): Record<string, string[]> {
  const files: Record<string, string[]> = {};
  let lines: string[] | undefined;
  for (const row of text.split("\n")) {
    // Lines of a file always start with their number, so a file cannot fake this heading.
    const heading = /^=== FILE: (.+) \([a-z_]+, \d+ lines\) ===$/.exec(row);
    if (heading) { lines = files[heading[1]!] = []; continue; }
    const line = /^ *(\d+) \| ?(.*)$/.exec(row);
    if (line && lines) {
      const index = Number(line[1]) - 1;
      while (lines.length < index) lines.push("");
      lines[index] = line[2]!;
    }
  }
  return files;
}
