import type { Plan } from "@/features/hackathon/data";

export type FileKind = "PDF" | "DOCX" | "TXT" | "MD" | "CSV" | "ZIP";
export interface ProblemPart { id: string; name: string; kind: FileKind; size_bytes: number; state: "WAITING" | "READING" | "READY" | "FAILED"; problem: string | null; notes: string[]; text: string | null }
export interface ProblemFile extends ProblemPart { parts: ProblemPart[]; skipped: { path: string; reason: string }[]; skipped_total: number; code: string[]; code_total: number }
export interface OriginalFile { id: string; name: string; kind: FileKind; size_bytes: number; notes: string[] }
export interface ProblemCheck { tokens: number; limit: number; plan: Plan | null }
/** Viewers get only the first four fields. */
export interface Problem {
  version: number; text: string; saved_at: string; files: OriginalFile[];
  tokens?: number | null; limit?: number;
  versions?: { version: number; saved_by: string; saved_at: string; reason: string | null; used: boolean; is_current: boolean; text: string; files: OriginalFile[] }[];
}
export interface Starter { file_name: string | null; state: "NONE" | "PROCESSING" | "READY" | "FAILED"; problem: string | null; text: string | null }

/** What the editor hands to the form around it. */
export interface ProblemValue { text: string; files: string[]; starterFrom: string | null; confirmed: boolean }
export const EMPTY_PROBLEM: ProblemValue = { text: "", files: [], starterFrom: null, confirmed: false };

export const ACCEPT = ".pdf,.docx,.txt,.md,.markdown,.csv,.zip";
export const isAccepted = (name: string) => /\.(pdf|docx|txt|md|markdown|csv|zip)$/i.test(name);
export const baseName = (path: string) => path.split("/").at(-1)!;

/** Each text under the name of its file. */
export const compose = (parts: ProblemPart[]) => parts.map((p) => `# ${baseName(p.name)}\n\n${p.text ?? ""}`).join("\n\n");
export const joinTexts = (old: string, added: string) => (old.trim() ? `${old.trimEnd()}\n\n${added}` : added);

/** Why the text cannot be saved now. Empty when it can. */
export function problemWith(value: ProblemValue, check?: ProblemCheck): string {
  if (!value.text.trim()) return "Type the problem statement, or add a file and put its text into the box.";
  if (check && check.tokens > check.limit) return `The text is too long: ${check.tokens.toLocaleString("en")} of ${check.limit.toLocaleString("en")} tokens. Shorten it.`;
  if (!value.confirmed) return "Read the text and confirm it.";
  return "";
}
