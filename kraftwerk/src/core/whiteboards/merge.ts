import type { WbElement, WhiteboardDoc } from "./doc.js";

/**
 * Two people — or a person and an agent — on one board: the editor saves
 * the whole board, so a save over a file that changed since it was read is
 * refused, and the editor puts its own changes on top of the file as it is
 * now. Element by element, by id: what only one side touched is that
 * side's; where both changed the same element, the editor's wins (it is
 * what the person is looking at). An element one side removed stays removed
 * unless the other changed it meanwhile.
 */
export function mergeWhiteboards(base: WhiteboardDoc, mine: WhiteboardDoc, theirs: WhiteboardDoc): WhiteboardDoc {
  const same = (a: WbElement | undefined, b: WbElement | undefined): boolean => JSON.stringify(a) === JSON.stringify(b);
  const baseBy = new Map(base.elements.map((e) => [e.id, e]));
  const mineBy = new Map(mine.elements.map((e) => [e.id, e]));
  const theirsBy = new Map(theirs.elements.map((e) => [e.id, e]));
  const out: WbElement[] = [];
  // Their order is the file's; what is new here comes on top of it.
  for (const t of theirs.elements) {
    const b = baseBy.get(t.id);
    const m = mineBy.get(t.id);
    if (!b) out.push(m && !same(m, t) ? m : t); // new on their side (the same id on both: mine)
    else if (!m) {
      if (!same(b, t)) out.push(t); // removed here, changed there: their change is kept
    } else out.push(same(m, b) ? t : m);
  }
  for (const m of mine.elements) {
    if (theirsBy.has(m.id)) continue;
    const b = baseBy.get(m.id);
    if (!b || !same(b, m)) out.push(m); // new here, or changed here while removed there
  }
  // Stacking changed here only (nothing added or removed on either side): keep this order.
  const ids = (d: WhiteboardDoc) => d.elements.map((e) => e.id).join("\n");
  const reordered = ids(mine) !== ids(base) && ids(theirs) === ids(base) && mine.elements.length === base.elements.length;
  const elements = reordered && out.length === mine.elements.length ? mine.elements.map((m) => out.find((e) => e.id === m.id) ?? m) : out;
  return { title: mine.title !== base.title ? mine.title : theirs.title, elements };
}
