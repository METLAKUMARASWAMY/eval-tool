/** Marks have one decimal place. Add them as whole tenths so 0.1 + 0.2 is exactly 0.3. */
export const toTenths = (mark: number) => Math.round(mark * 10);
export const sumMarks = (marks: number[]) => marks.reduce((sum, m) => sum + toTenths(m), 0) / 10;
export const gapBetween = (a: number, b: number) => Math.abs(toTenths(a) - toTenths(b)) / 10;
export const formatMark = (mark: number) => mark.toFixed(1);
