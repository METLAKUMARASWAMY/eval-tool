import { z } from "zod";
import type { Criterion, Round } from "@/features/review/types";
import { sumMarks, toTenths } from "@/lib/marks";

export type Start = "A" | "B" | "EMPTY";
export interface ReviewValues {
  start: Start;
  items: Record<string, { mark: string; reason: string }>;
  justification: string;
}
export const MIN_JUSTIFICATION = 30;
const MARK = /^\d{1,3}(\.\d)?$/;

export const parseMark = (text: string) => (MARK.test(text.trim()) ? Number(text) : null);

export const startingItems = (start: Start, criteria: Criterion[], round: Round): ReviewValues["items"] =>
  Object.fromEntries(
    criteria.map((c) => [c.id, { mark: start === "EMPTY" ? "" : String(round.judges[start].criteria[c.id]!.score), reason: "" }]),
  );

/** From an empty form every mark needs a reason. Otherwise only changed marks do. */
export function needsReason(start: Start, id: string, mark: string, round: Round): boolean {
  if (start === "EMPTY") return true;
  const value = parseMark(mark);
  return value !== null && toTenths(value) !== toTenths(round.judges[start].criteria[id]!.score);
}

export function reviewTotal(items: ReviewValues["items"], criteria: Criterion[]): number | null {
  const marks = criteria.map((c) => parseMark(items[c.id]?.mark ?? ""));
  return marks.includes(null) ? null : sumMarks(marks as number[]);
}

/** Mirrors the server's rules for quick feedback. The server decides. */
export const reviewSchema = (criteria: Criterion[], round: Round) =>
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
        if (needsReason(values.start, id, mark, round) && !reason.trim()) {
          context.addIssue({ code: "custom", path: ["items", id, "reason"], message: "Explain this mark." });
        }
      }
    });
