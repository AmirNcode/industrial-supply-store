export const DEFAULT_TILES = 5;
export const MAX_TILES = 10;
export const HOME_KEY = "home-tiles:";

export type HomeSelection = { count: number; pins: number[] };

export function validSelection(root: number, selection: HomeSelection): boolean {
  return Number.isSafeInteger(root) && root > 0 && root <= 2147483647 &&
    !!selection && Number.isInteger(selection.count) &&
    selection.count >= 1 && selection.count <= MAX_TILES &&
    Array.isArray(selection.pins) && selection.pins.length <= selection.count &&
    selection.pins.every(id => Number.isSafeInteger(id) && id > 0 && id <= 2147483647) &&
    new Set(selection.pins).size === selection.pins.length;
}

// Only fill on load, reset or a limit change. While replacing a family,
// an unchecked slot stays open until the editor chooses its replacement.
export function illustratedIds(ids: number[], { pins, count }: HomeSelection): number[] {
  return [...pins, ...ids.filter(id => !pins.includes(id))].slice(0, count);
}

/** What a save sends. The editor remembers choices past the limit so that raising it again restores them. */
export function savedSelection({ count, pins }: HomeSelection): HomeSelection {
  return { count, pins: pins.slice(0, count) };
}

export function moveTile(ids: number[], from: number, to: number): number[] {
  if (from === to || from < 0 || to < 0 || from >= ids.length || to >= ids.length) return ids;
  const next = [...ids];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
