import type { Page } from "@playwright/test";

/** The screens the app is used on: a small phone with the browser's bars, a phone, a tablet, a small laptop, a desk. */
export const SCREENS = [
  { width: 375, height: 553 },
  { width: 390, height: 780 },
  { width: 820, height: 1100 },
  { width: 1180, height: 720 },
  { width: 1440, height: 900 },
] as const;

/**
 * What is wrong with the page as it stands, in words; [] when nothing is. Not how it looks: whether everything on it
 * can be reached. A control inside something that scrolls is reachable by scrolling; one that is cut off is not.
 */
export const misfits = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const found: string[] = [];
    const w = document.documentElement.clientWidth;
    const h = window.innerHeight;
    const name = (e: Element) => `<${e.tagName.toLowerCase()}> "${(e.getAttribute("aria-label") || (e as HTMLInputElement).placeholder || e.textContent || "").trim().slice(0, 40)}"`;
    if (document.documentElement.scrollWidth > w + 1) found.push(`the page scrolls sideways: ${document.documentElement.scrollWidth}px on a screen of ${w}px`);
    /** The nearest parent that scrolls in this direction takes responsibility for what is outside. */
    const scrolls = (e: Element, axis: "X" | "Y") => {
      for (let p = e.parentElement; p; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (/(auto|scroll)/.test(axis === "X" ? s.overflowX : s.overflowY)) return true;
        if (s.position === "fixed" && (p.getBoundingClientRect().right <= 0 || p.getBoundingClientRect().left >= w)) return true; // a closed drawer
      }
      return false;
    };
    const shown = (e: Element) => (e as HTMLElement).checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) && !e.closest("[inert],[aria-hidden=true],[hidden]");
    for (const e of document.querySelectorAll("button, a[href], input:not([type=hidden]), textarea, select, [role=button], [role=tab]")) {
      const r = e.getBoundingClientRect();
      if (r.width < 3 || r.height < 3 || !shown(e)) continue; // for screen readers only
      const fixed = getComputedStyle(e).position === "fixed";
      if ((r.right > w + 1 || r.left < -1) && (fixed || !scrolls(e, "X")) && !(r.right <= 0 || r.left >= w ? scrolls(e, "X") : false)) found.push(`${name(e)} is cut off: ${Math.round(r.left)}–${Math.round(r.right)}px on ${w}px`);
      // Inside a box that shows only part of what is in it (a panel squeezed below its content, 025f891). A box folded away on purpose has no height or width left.
      for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
        const s = getComputedStyle(p);
        const b = p.getBoundingClientRect();
        if (/(auto|scroll)/.test(s.overflowY + s.overflowX) || b.height < 3 || b.width < 3) break;
        if (/hidden|clip/.test(s.overflowY) && (r.top + r.height / 2 > b.bottom || r.top + r.height / 2 < b.top)) {
          found.push(`${name(e)} is hidden by its box: ${Math.round(r.top)}–${Math.round(r.bottom)}px in ${Math.round(b.top)}–${Math.round(b.bottom)}px`);
          break;
        }
      }
      // Below the screen, and nothing to scroll it up with: the page is one screen high, or the control is in a layer over it.
      const layer = (() => {
        for (let p: Element | null = e; p; p = p.parentElement) if (getComputedStyle(p).position === "fixed") return true;
        return false;
      })();
      const stuck = layer || document.documentElement.scrollHeight <= h + 1 || /hidden|clip/.test(getComputedStyle(document.body).overflowY);
      if (r.top >= h - 4 && r.right > 0 && r.left < w && stuck && !scrolls(e, "Y")) found.push(`${name(e)} is below the screen and nothing scrolls: ${Math.round(r.top)}px on ${h}px`);
    }
    // Where one writes is in view without scrolling (d50a5c9, e7d5fcf, 8178565).
    for (const e of document.querySelectorAll("[data-layout=composer]")) {
      const r = e.getBoundingClientRect();
      if (shown(e) && (r.bottom > h + 1 || r.top < 0)) found.push(`the composer is out of view: ${Math.round(r.top)}–${Math.round(r.bottom)}px on ${h}px`);
    }
    return found;
  });
