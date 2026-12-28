import { z } from "@/lib/zod";
import type { Judge } from "@/components/ui/badge";
import type { Criterion, ShownRound } from "@/features/review/types";
import { sumMarks, toTenths } from "@/lib/marks";

export type Start = "A" | "B" | "EMPTY";
export interface ReviewValues {
  start: Start;
  items: Record<string, { mark: string; reason: string }>;
  justification: string;
}
export const MIN_JUSTIFICATION = 30;
/** The last round. A judge that failed has no marks in it. */
type Latest = ShownRound | undefined;
const JUDGES: Judge[] = ["A", "B"];
export const judgeMark = (latest: Latest, judge: Judge, id: string) => latest?.judges[judge].criteria[id]?.score;
/** Only a judge with a mark for every criterion can be the start. */
export const possibleStarts = (criteria: Criterion[], latest: Latest): Start[] =>
  [...JUDGES.filter((j) => criteria.every(({ id }) => judgeMark(latest, j, id) !== undefined)), "EMPTY"];
const MARK = /^\d{1,3}(\.\d)?$/;

export const parseMark = (text: string) => (MARK.test(text.trim()) ? Number(text) : null);

export const startingItems = (start: Start, criteria: Criterion[], latest: Latest): ReviewValues["items"] =>
  Object.fromEntries(
    criteria.map((c) => [c.id, { mark: start === "EMPTY" ? "" : String(judgeMark(latest, start, c.id) ?? ""), reason: "" }]),
  );

/** From an empty form every mark needs a reason. Otherwise only changed marks do. */
export function needsReason(start: Start, id: string, mark: string, latest: Latest): boolean {
  if (start === "EMPTY") return true;
  const value = parseMark(mark);
  return value !== null && toTenths(value) !== toTenths(judgeMark(latest, start, id) ?? -1);
}

export function reviewTotal(items: ReviewValues["items"], criteria: Criterion[]): number | null {
  const marks = criteria.map((c) => parseMark(items[c.id]?.mark ?? ""));
  return marks.includes(null) ? null : sumMarks(marks as number[]);
}

/** Mirrors the server's rules for quick feedback. The server decides. */
export const reviewSchema = (criteria: Criterion[], latest: Latest) =>
  z
    .object({
      start: z.enum(["A", "B", "EMPTY"]),
      items: z.record(z.string(), z.object({ mark: z.string(), reason: z.string().max(2000, "Use at most 2,000 characters.") })),
      justification: z
        .string()
        .max(5000, "Use at most 5,000 characters.")
        .refine((t) => t.trim().length >= MIN_JUSTIFICATION, `Write at least ${MIN_JUSTIFICATION} characters.`),
    })
    .superRefine((values, context) => {
      for (const { id, max } of criteria) {
        const { mark, reason } = values.items[id]!;
        const value = parseMark(mark);
        if (value === null || value > max) {
          context.addIssue({ code: "custom", path: ["items", id, "mark"], message: `Enter 0 to ${max}, with at most one decimal place.` });
        }
        if (needsReason(values.start, id, mark, latest) && !reason.trim()) {
          context.addIssue({ code: "custom", path: ["items", id, "reason"], message: "Explain this mark." });
        }
      }
    });
