// Type declarations for apps/web/bubble.js (plain JS, shared by the Map page
// and the node tests). Keep in sync with bubble.js.
export const TINY_MAX_D: number;
export const CAPTION_PX: number;
export const DIAMETER_K: number;
export const BUBBLE_GAP_PX: number;
export const TIP_W: number;
export const TIP_H: number;
export const ONCHAIN_GROUP: string;
export const MAX_PAD_BUBBLES: number;

export function capGroupTiles(
  name: string,
  tiles: BubbleTile[],
  cap?: number,
): { tiles: BubbleTile[]; more: number };

export interface PadRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const PAD_RECTS: Record<string, PadRect>;
export const STAGE_W: number;
export const STAGE_H: number;

export function padRect(name: string, extraIndex?: number): PadRect;
export function diameterFor(volumeUsdH24: number | null | undefined): number;
export function captionHalfWidth(symbol: string | null | undefined): number;
export function fillAlpha(changePct: number): number;
export function bubbleColors(changePct: number): { fill: string; border: string; up: boolean };
export function logoSizeFor(d: number): number;
export function metaFontFor(d: number): { symbol: number; pct: number };
export function chipClassFor(label: string): string;
export function fmtUsd(n: number): string;
export function fmtPrice(n: number): string;

export interface PackItem {
  r: number;
  extraBottom?: number;
  extraSide?: number;
}

export interface PlacedCircle {
  x: number;
  y: number;
  r: number;
  extraBottom?: number;
  extraSide?: number;
}

export function edgeGap(a: PlacedCircle, b: PlacedCircle): number;
export function footprintGap(a: PlacedCircle, b: PlacedCircle): number;
export function resolveCollisions(placed: PlacedCircle[], rect: PadRect, gap?: number): boolean;
export function freeCornerPos(
  c: PlacedCircle,
  others: PlacedCircle[],
  rect: PadRect,
): { x: number; y: number } | null;
export function separateOverlaps(placed: PlacedCircle[], rect: PadRect): (PlacedCircle & { idx: number })[];
export function packCircles(items: PackItem[], rect: PadRect): PlacedCircle[] | null;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlacedBubble {
  x: number;
  y: number;
  d: number;
  tiny: boolean;
  capHalf?: number;
}

export function logoRect(b: PlacedBubble): Rect;
export function labelRect(b: PlacedBubble): Rect;
export function placeTooltip(
  bubble: PlacedBubble,
  others: PlacedBubble[],
  stage: { w: number; h: number },
): { side: "right" | "left" | "top" | "bottom"; x: number; y: number };
export function layoutPads(groupNames: string[], stageW: number, stageH: number): (PadRect & { name: string })[];

export interface BubbleTile {
  volumeUsdH24: number | null | undefined;
  symbol?: string;
}

export function packBubbles(tiles: BubbleTile[], pad: PadRect): PlacedBubble[] | null;

export interface VisibleGroup {
  group: { name: string; tiles?: BubbleTile[] };
  pad: PadRect;
  placed: PlacedBubble[];
  tiles: BubbleTile[];
  more: number;
}

export function visibleGroups(
  groups: { name: string; tiles?: BubbleTile[] }[],
  pads: PadRect[],
): VisibleGroup[];
