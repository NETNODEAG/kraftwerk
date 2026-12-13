/**
 * The frontmatter of a Markdown file: the block between a first line `---` and the next line `---`.
 * One rule for every kind of file that has one (knowledge pages, tasks and boards, contacts and their
 * like, skills) — there were four, and they disagreed about an empty block and about spaces after the
 * dashes, so the same file was a page with frontmatter in one place and without in another.
 *
 * `fm` is the text between the lines (null when the file has no block, "" for an empty one); `body` is
 * everything after the closing line, as it stands. With `separator`, the one blank line a writer puts
 * between the block and the text is taken off the body: it separates, it is not part of the notes.
 */
export function splitFrontmatter(raw: string, opts: { separator?: boolean } = {}): { fm: string | null; body: string } {
  if (!raw.startsWith("---")) return { fm: null, body: raw };
  // An empty block (`---` straight after `---`) is frontmatter with nothing in it, not two lines of text.
  const m = /^---[ \t]*\r?\n---[ \t]*(\r?\n|$)/.exec(raw) ?? /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/.exec(raw);
  if (!m) return { fm: null, body: raw };
  const body = raw.slice(m[0].length);
  // The first pattern has one group (the line end), the second two: the text is the group before the last.
  return { fm: m.length > 2 ? m[1] : "", body: opts.separator ? body.replace(/^\r?\n/, "") : body };
}
