import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { splitFrontmatter } from "../../src/core/frontmatter.js";

/**
 * One rule for the frontmatter of every Markdown file kraftwerk reads (pages, tasks, boards, contacts,
 * skills): the cases the four earlier copies of it disagreed about.
 */
describe("frontmatter of a markdown file", () => {
  it("splits the block from the text", () => {
    assert.deepEqual(splitFrontmatter("---\ntitle: A\n---\n\n# A\n"), { fm: "title: A", body: "\n# A\n" });
    assert.deepEqual(splitFrontmatter("---\r\ntitle: A\r\n---\r\ntext"), { fm: "title: A", body: "text" });
    assert.deepEqual(splitFrontmatter("---\ntitle: A\n---"), { fm: "title: A", body: "" });
  });

  it("takes the blank line after the block as a separator when asked", () => {
    assert.deepEqual(splitFrontmatter("---\ntitle: A\n---\n\n# A\n", { separator: true }), { fm: "title: A", body: "# A\n" });
    assert.deepEqual(splitFrontmatter("---\ntitle: A\n---\n\n\ntwo blank lines", { separator: true }).body, "\ntwo blank lines");
  });

  it("an empty block is frontmatter with nothing in it", () => {
    assert.deepEqual(splitFrontmatter("---\n---\nnotes\n"), { fm: "", body: "notes\n" });
    assert.deepEqual(splitFrontmatter("---\n---"), { fm: "", body: "" });
  });

  it("spaces after the dashes do not hide the block", () => {
    assert.deepEqual(splitFrontmatter("--- \nname: x\n---\t\nbody"), { fm: "name: x", body: "body" });
  });

  it("a file without a block, or with one that never closes, is all text", () => {
    assert.deepEqual(splitFrontmatter("# Title\n\n---\n\nrule above\n"), { fm: null, body: "# Title\n\n---\n\nrule above\n" });
    assert.deepEqual(splitFrontmatter("---\ntitle: never closed\n"), { fm: null, body: "---\ntitle: never closed\n" });
    assert.deepEqual(splitFrontmatter(""), { fm: null, body: "" });
  });
});
