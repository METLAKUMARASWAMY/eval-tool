import type { Plan } from "@/features/hackathon/data";

export type FileKind = "PDF" | "DOCX" | "TXT" | "MD" | "CSV" | "ZIP";
export interface ProblemPart { id: string; name: string; kind: FileKind; size_bytes: number; state: "WAITING" | "READING" | "READY" | "FAILED"; problem: string | null; notes: string[]; text: string | null; /** Only for a CSV: its text with 0, 5 or 20 rows. */ rows?: Record<string, string> | null; row_count?: number | null }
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
export interface ProblemValue { text: string; files: string[]; starterFrom: string | null; confirmed: boolean; /** Files are still being uploaded or read. */ reading?: boolean }
export const EMPTY_PROBLEM: ProblemValue = { text: "", files: [], starterFrom: null, confirmed: false };

export const ACCEPT = ".pdf,.docx,.txt,.md,.markdown,.csv,.zip";
export const isAccepted = (name: string) => /\.(pdf|docx|txt|md|markdown|csv|zip)$/i.test(name);
export const baseName = (path: string) => path.split("/").at(-1)!;

export const ROW_CHOICES = ["0", "5", "20"] as const;
export const DEFAULT_ROWS = "5";
/** The text of one document. For a CSV with as many rows as the Admin chose. */
export const textOf = (p: ProblemPart, rows: Record<string, string> = {}) => p.rows?.[rows[p.id] ?? DEFAULT_ROWS] ?? p.text ?? "";
/** Each text under the name of its file. */
export const compose = (parts: ProblemPart[], rows?: Record<string, string>) => parts.map((p) => `# ${baseName(p.name)}\n\n${textOf(p, rows)}`).join("\n\n");
export const joinTexts = (old: string, added: string) => (old.trim() ? `${old.trimEnd()}\n\n${added}` : added);

/** Why the text cannot be saved now. Empty when it can. */
export function problemWith(value: ProblemValue, check?: ProblemCheck): string {
  if (value.reading) return "Wait until the files are read.";
  if (!value.text.trim()) return "Type the problem statement, or add a file.";
  if (check && check.tokens > check.limit) return `The text is too long: ${check.tokens.toLocaleString("en")} of ${check.limit.toLocaleString("en")} tokens. Shorten it.`;
  if (!value.confirmed) return "Read the text and confirm it.";
  return "";
}
