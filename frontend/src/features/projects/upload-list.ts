export const MAX_MB = 100;
export interface Item { key: number; file: File; team: string; state: "waiting" | "sending" | "done" | "failed"; progress: number; message?: string; projectId?: string }

/** "team-river_final.zip" becomes "River final". The Admin can change it. */
export function teamFromFile(name: string): string {
  const words = name.replace(/\.zip$/i, "").replace(/[-_.\s]+/g, " ").trim().replace(/^team (?=\S)/i, "");
  return (words.charAt(0).toUpperCase() + words.slice(1)).slice(0, 120);
}

export function problemWith(item: Pick<Item, "file" | "team">): string | undefined {
  if (!/\.zip$/i.test(item.file.name)) return "This is not a ZIP file.";
  if (item.file.size > MAX_MB * 1024 * 1024) return `This file is larger than ${MAX_MB} MB.`;
  if (!item.team.trim()) return "Enter the team name.";
  return undefined;
}

const key = (team: string) => team.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
export const sameTeam = (items: Item[], item: Item) => items.some((other) => other !== item && key(other.team) !== "" && key(other.team) === key(item.team));
