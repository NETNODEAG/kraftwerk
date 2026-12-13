/**
 * The mark of Kraftwerk AI: a K on a 16×16 grid of dots, drawn by the web's
 * signal (web/src/signal.tsx, on a canvas, animated) wherever the logo
 * stands — the daemon's own pages included, which are the web UI's. Pure:
 * no imports, so the web can read it.
 */

/** Whether the dot at column x, row y (0–15) belongs to the K. */
export function logoK(x: number, y: number): boolean {
  if (y < 1 || y > 14) return false;
  if (x >= 2 && x <= 4) return true;
  // The arms: three dots wide, one step a row, meeting the stem in the middle.
  const d = y <= 7 ? 7 - y : y - 8;
  const from = d === 0 ? 5 : 4 + d;
  return x >= from && x <= (d === 0 ? 6 : from + 2);
}
