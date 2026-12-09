// Type declarations for apps/web/chart-points.js (plain JS, shared by the
// Live page and the node tests). Keep in sync with chart-points.js.
export const WINDOW_ORDER: string[];

export function windowLabel(key: string): string;
export function priceLevelAt(changePct: number | null | undefined): number | null;

export interface ChartPoint {
  label: string;
  value: number;
}

export function windowPricePoints(
  changesPct: Record<string, number | null | undefined> | null | undefined,
): ChartPoint[];
