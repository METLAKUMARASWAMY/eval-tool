import { STATUSES, type Status } from "@/components/ui/badge";

/** The names are the same in the page address, in the API and in the links from the dashboard. */
export const FILTERS = ["status", "search", "has", "score_min", "score_max", "gap_min", "gap_max", "sort", "descending"] as const;
export type Filters = Partial<Record<(typeof FILTERS)[number], string>>;

export const query = (filters: Filters) => new URLSearchParams(FILTERS.flatMap((name) => (filters[name] ? [[name, filters[name]]] : []))).toString();
export const readFilters = (params: URLSearchParams): Filters => Object.fromEntries(FILTERS.flatMap((name) => (params.get(name) ? [[name, params.get(name)!]] : [])));
export const LEADERBOARD: Filters = { has: "score", sort: "rank" };
export const statusOf = (filters: Filters) => STATUSES.find((s) => s === filters.status) as Status | undefined;

const range = (low?: string, high?: string) => (low && high ? `${low} to ${high}` : low ? `${low} or more` : `up to ${high}`);
/** What a link from a chart has chosen, in words. */
export function chosen(filters: Filters): string[] {
  return [
    ...(filters.score_min || filters.score_max ? [`Final score ${range(filters.score_min, filters.score_max)}`] : []),
    ...(filters.gap_min || filters.gap_max ? [`Gap ${range(filters.gap_min, filters.gap_max)}`] : []),
    ...(filters.has === "judges" ? ["Marks from both judges"] : []),
  ];
}

/** Groups of 5 marks. The last one includes 100. */
export function scoreBins(scores: number[]) {
  const start = Math.min(...scores.map((f) => Math.floor(f / 5) * 5), 95);
  return Array.from({ length: (100 - start) / 5 }, (_, i) => {
    const low = start + i * 5;
    const high = low === 95 ? 100 : low + 4.9;
    return { label: String(low), range: `${low}.0 to ${high === 100 ? "100" : high.toFixed(1)}`, count: scores.filter((s) => s >= low && s <= high).length, filters: { score_min: String(low), score_max: String(high) } as Filters };
  });
}

/** Each group holds gaps above the previous whole number, so a gap of exactly 5.0 is within the limit. */
export function gapBins(gaps: number[]) {
  const top = Math.max(8, Math.ceil(Math.max(...gaps, 0)));
  return Array.from({ length: top }, (_, i) => {
    const low = i === 0 ? 0 : i + 0.1;
    return { label: String(i + 1), range: `Gap of ${low.toFixed(1)} to ${i + 1}.0`, count: gaps.filter((g) => g >= low - 0.01 && g <= i + 1).length, filters: { has: "judges", gap_min: low.toFixed(1), gap_max: String(i + 1) } as Filters };
  });
}
