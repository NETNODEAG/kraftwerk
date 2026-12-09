/**
 * The mark of Kraftwerk AI: a K on a 16×16 grid of dots. One definition for
 * the web's signal (web/src/signal.tsx draws it on a canvas, animated) and
 * for pages the server renders itself (the hub's logo, as SVG). Pure: no
 * imports, so the web can read it.
 */
export const LOGO_GRID = 16;
/** The tile, a dot that is off, a lit dot. */
export const LOGO_COLOURS = { tile: "#221c2b", off: "rgb(58,49,66)", lit: "rgb(255,171,46)" } as const;

/** Whether the dot at column x, row y (0–15) belongs to the K. */
export function logoK(x: number, y: number): boolean {
  if (y < 1 || y > 14) return false;
  if (x >= 2 && x <= 4) return true;
  // The arms: three dots wide, one step a row, meeting the stem in the middle.
  const d = y <= 7 ? 7 - y : y - 8;
  const from = d === 0 ? 5 : 4 + d;
  return x >= from && x <= (d === 0 ? 6 : from + 2);
}

/**
 * The logo as an SVG: the tile and its dots, the K's lit. Each lit dot
 * carries its distance along the diagonal (`--d`, 0–1), so a page can sweep
 * light across the K with CSS while something is at work.
 */
export function logoSvg(size: number): string {
  const n = LOGO_GRID;
  const pad = 1.5;
  const step = (20 - 2 * pad) / n;
  let dots = "";
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const on = logoK(x, y);
      const at = `cx="${(pad + (x + 0.5) * step).toFixed(3)}" cy="${(pad + (y + 0.5) * step).toFixed(3)}" r="${(step * 0.36).toFixed(3)}"`;
      dots += on ? `<circle class="on" style="--d:${((x + y) / (2 * n - 2)).toFixed(2)}" ${at} fill="${LOGO_COLOURS.lit}"/>` : `<circle ${at} fill="${LOGO_COLOURS.off}"/>`;
    }
  return `<svg class="klogo" width="${size}" height="${size}" viewBox="0 0 20 20" role="img" aria-label="Kraftwerk AI"><rect width="20" height="20" rx="4" fill="${LOGO_COLOURS.tile}"/>${dots}</svg>`;
}
