import { z } from "@/lib/zod";
import type { Criterion } from "@/features/hackathon/data";
import { formatMark, toTenths } from "@/lib/marks";

const text = (max: number) => z.string().trim().max(max, `Use at most ${max.toLocaleString("en")} characters.`);
const isMark = (value: string) => /^\d{1,3}(\.\d)?$/.test(value.trim()) && Number(value) > 0 && Number(value) <= 100;

export const rubricSchema = z.object({
  criteria: z.array(z.object({
    name: text(120),
    description: text(2000),
    max_marks: z.string().refine(isMark, "Enter marks from 0.1 to 100, with at most one decimal."),
    low: text(2000),
    medium: text(2000),
    high: text(2000),
  })),
});
export type RubricValues = z.infer<typeof rubricSchema>;
export type CriterionValues = RubricValues["criteria"][number];
export const EMPTY: CriterionValues = { name: "", description: "", max_marks: "", low: "", medium: "", high: "" };

export const toValues = (criteria: Criterion[]): RubricValues => ({
  criteria: criteria.map(({ name, description, max_marks, low, medium, high }) => ({ name, description, max_marks: String(max_marks), low, medium, high })),
});

export const totalOf = (criteria: CriterionValues[]) => criteria.reduce((sum, c) => sum + (isMark(c.max_marks) ? toTenths(Number(c.max_marks)) : 0), 0) / 10;
export const shortMark = (mark: number) => formatMark(mark).replace(/\.0$/, "");

const GUIDES = [["name", "a name"], ["description", "a description"], ["low", "a guide for low marks"], ["medium", "a guide for medium marks"], ["high", "a guide for high marks"]] as const;

/** The same rules as the server, to show the reasons while typing. The server decides. */
export function problemsOf(criteria: CriterionValues[]): string[] {
  if (!criteria.length) return ["Add at least one criterion."];
  const found: string[] = [];
  const total = totalOf(criteria);
  if (total !== 100) found.push(`The marks add up to ${shortMark(total)}. They must total 100.`);
  const names = new Set<string>();
  criteria.forEach((c, index) => {
    const name = c.name.trim();
    const missing: string[] = GUIDES.filter(([field]) => !c[field].trim()).map(([, label]) => label);
    if (!isMark(c.max_marks)) missing.push("valid marks");
    if (missing.length) found.push(`${name || `Criterion ${index + 1}`} needs ${missing.join(", ")}.`);
    if (name && names.has(name.toLowerCase())) found.push(`Two criteria have the name ${name}.`);
    names.add(name.toLowerCase());
  });
  return found;
}
