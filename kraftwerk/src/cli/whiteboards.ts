import chalk from "chalk";
import Table from "cli-table3";
import type { Command } from "commander";
import { readFile } from "node:fs/promises";
import {
  createWhiteboard,
  deleteWhiteboard,
  exampleJson,
  exportWhiteboard,
  getWhiteboard,
  layoutHints,
  listAllWhiteboards,
  listWhiteboards,
  saveWhiteboard,
  whiteboardGuide,
  WHITEBOARD_FILE,
  type ExportFormat,
  type WhiteboardDetail,
  type WhiteboardRef,
  type WhiteboardWarning,
} from "../core/whiteboards/index.js";
import { boxOf, DEFAULT_SIZE, ELEMENT_TYPES, freeSpot, isBox, isConnector, newId, type ElementType, type WbElement } from "../core/whiteboards/doc.js";
import { initContext as prepare } from "./routines.js";
import { fmtAgo } from "./workspaces.js";

/**
 * kraftwerk whiteboards [list] [--project <slug>] [--all] [--json]
 * kraftwerk whiteboards show <name> [--project <slug>] [--json]        every element with its place and text, the warnings
 * kraftwerk whiteboards create "<title>" [--project <slug>] [--slug <s>] [--from <whiteboard.json>]
 * kraftwerk whiteboards add <name> <type> ["<text>"] [--at x,y] [--size wxh] [--color <c>] [--id <id>] [--from <id|x,y> --to <id|x,y>]
 * kraftwerk whiteboards check <name> [--project <slug>]                warnings and layout hints; exits 1 when the file cannot be read
 * kraftwerk whiteboards guide [--example]                              the format in one read: a whole board, every element, layout rules, recipes
 * kraftwerk whiteboards render <name> --svg|--png [--out <dir>] [--width <px>] [--project <slug>]
 * kraftwerk whiteboards remove <name> [--project <slug>]
 *
 * Agents write whiteboard.json directly (show prints the folder): `guide`
 * tells them the format, `create --from` and `check` say what the layout got
 * wrong (core/whiteboards/guide.ts), and `render --png` writes the picture
 * to look at once at the end. The CLI talks to core, not to the
 * server.
 */

const die = (msg: string): never => {
  console.error(chalk.red(msg));
  process.exit(1);
};

const refOf = (name: string, project?: string): WhiteboardRef => ({ ...(project?.trim() ? { project: project.trim() } : {}), name: name.trim() });

const printWarnings = (warnings: WhiteboardWarning[]): void => {
  for (const w of warnings) console.log(`${chalk.yellow("warn ")}  ${chalk.dim(w.id ?? "board")}  ${w.message}`);
};

/** What the layout got wrong, in words (core/whiteboards/guide.ts): whoever builds a board from a file reads it here, not off a picture. */
const printHints = (d: WhiteboardDetail): string[] => {
  const hints = d.error ? [] : layoutHints(d.doc);
  for (const h of hints) console.log(`${chalk.cyan("layout")} ${h}`);
  return hints;
};

const oneLine = (text: string | undefined): string => (text ?? "").replace(/\s+/g, " ").trim();

function printBoard(d: WhiteboardDetail): void {
  console.log(`${chalk.bold(d.title)} ${chalk.dim(`(${d.project ? `${d.project}/` : ""}${d.name}, ${d.holds})`)}`);
  console.log(chalk.dim(`file: ${d.path}/${WHITEBOARD_FILE}`));
  if (d.error) console.log(chalk.red(`${WHITEBOARD_FILE}: ${d.error}`));
  if (d.doc.elements.length) {
    console.log(`\n${chalk.bold("elements")} ${chalk.dim("(in stacking order, the last on top)")}`);
    const byId = new Map(d.doc.elements.map((e) => [e.id, e]));
    for (const e of d.doc.elements) {
      const b = boxOf(e, byId);
      const end = (v: string | [number, number]) => (typeof v === "string" ? v : `[${v[0]}, ${v[1]}]`);
      const where = isConnector(e) ? `${end(e.from)} → ${end(e.to)}` : b ? `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}×${Math.round(b.h)}` : "";
      const text = "text" in e ? oneLine(e.text) : "";
      console.log(`  ${chalk.cyan(e.id.padEnd(10))} ${e.type.padEnd(8)} ${chalk.dim(where.padEnd(22))} ${text}${e.color ? chalk.dim(`  ${e.color}`) : ""}`);
    }
  }
  if (d.exports.length) console.log(`\n${chalk.bold("exports")}\n${d.exports.map((a) => `  exports/${a}`).join("\n")}`);
  console.log(`\n${chalk.bold("warnings")}${d.warnings.length ? "" : chalk.dim(" (none)")}`);
  printWarnings(d.warnings);
  printHints(d);
}

/** "120,80" → [120, 80]. */
const pair = (v: string, what: string, sep = ","): [number, number] => {
  const [a, b] = v.split(sep).map((x) => Number(x.trim()));
  if (!Number.isFinite(a) || !Number.isFinite(b) || v.split(sep).length !== 2) die(`${what} must be two numbers, like ${sep === "," ? "120,80" : "180x120"}`);
  return [a, b];
};

export function registerWhiteboardCommands(program: Command): void {
  const cmd = program
    .command("whiteboards")
    .alias("whiteboard")
    .description("Whiteboards of a project or the workspace: list, show, create, add, check, render, remove, guide")
    .addHelpText("after", "\nNew to the format? `kraftwerk whiteboards guide` prints all of it: a whole board to copy, every element, the layout rules and recipes.");

  cmd
    .command("guide")
    .description("The whiteboard format in one read: a whole board to copy, every element and its keys, layout rules, recipes")
    .option("--example", "Only the example board's JSON, to start a file from")
    .action((opts: { example?: boolean }) => {
      console.log(opts.example ? exampleJson() : whiteboardGuide());
    });

  cmd
    .command("list", { isDefault: true })
    .description("List the whiteboards: the workspace's, a project's (--project), or every one (--all)")
    .option("--project <slug>", "A project's whiteboards")
    .option("--all", "Every whiteboard of the workspace and its projects")
    .option("--json", "Machine-readable output")
    .action(async (opts: { project?: string; all?: boolean; json?: boolean }) => {
      await prepare();
      const own = await listWhiteboards(opts.project);
      const view = opts.all && own.enabled ? { ...own, whiteboards: await listAllWhiteboards() } : own;
      if (opts.json) {
        console.log(JSON.stringify(view, null, 2));
        return;
      }
      if (!view.enabled) die(view.error || "whiteboards are off");
      if (view.error) die(view.error);
      if (view.whiteboards.length === 0) {
        console.log(chalk.dim(`No whiteboards ${opts.project ? `in project ${opts.project}` : opts.all ? "anywhere" : "in the workspace"} yet — \`kraftwerk whiteboards create "<title>"${opts.project ? ` --project ${opts.project}` : ""}\` starts one.`));
        return;
      }
      const table = new Table({ head: ["whiteboard", "where", "holds", "changed"].map((h) => chalk.bold(h)) });
      for (const w of view.whiteboards) table.push([`${chalk.cyan(w.title)}\n${chalk.dim(w.name)}`, w.project ? `project ${w.project}` : chalk.dim("workspace"), w.error ? chalk.red(w.error) : w.holds, chalk.dim(fmtAgo(w.updatedAt))]);
      console.log(table.toString());
    });

  cmd
    .command("show")
    .description("One whiteboard: every element with its place and text, and the warnings")
    .argument("<name>", "Whiteboard name")
    .option("--project <slug>", "The project the whiteboard belongs to")
    .option("--json", "Machine-readable output")
    .action(async (name: string, opts: { project?: string; json?: boolean }) => {
      await prepare();
      const d = await getWhiteboard(refOf(name, opts.project)).catch((err: Error) => die(err.message));
      if (!d) return die(`no whiteboard "${name}"`);
      if (opts.json) console.log(JSON.stringify(d, null, 2));
      else printBoard(d);
    });

  cmd
    .command("create")
    .description("Create a whiteboard: an empty one, or one from a JSON file (--from)")
    .argument("<title>", "Whiteboard title")
    .option("--project <slug>", "Create it in a project")
    .option("--slug <name>", "Folder name (default: from the title)")
    .option("--from <file>", "A whiteboard.json to start from")
    .option("--json", "Machine-readable output")
    .action(async (title: string, opts: { project?: string; slug?: string; from?: string; json?: boolean }) => {
      await prepare();
      const source = opts.from ? await readFile(opts.from, "utf8").catch(() => die(`cannot read ${opts.from}`)) : undefined;
      const d = await createWhiteboard({ ...(opts.project ? { project: opts.project } : {}), title, ...(opts.slug ? { slug: opts.slug } : {}), ...(source ? { source } : {}) }).catch((err: Error) => die(err.message));
      if (opts.json) {
        console.log(JSON.stringify(d, null, 2));
        return;
      }
      console.log(`${chalk.green("created")} ${chalk.bold(d.title)} ${chalk.dim(`(${d.project ? `${d.project}/` : ""}${d.name})`)}`);
      console.log(chalk.dim(`write ${d.path}/${WHITEBOARD_FILE}`));
      printWarnings(d.warnings);
      printHints(d);
    });

  cmd
    .command("add")
    .description("Put one element on a whiteboard: a note, a shape, a frame, a text or a connector")
    .argument("<name>", "Whiteboard name")
    .argument("<type>", `What to add: ${ELEMENT_TYPES.filter((t) => t !== "pen").join(", ")}`)
    .argument("[text]", "What it says")
    .option("--project <slug>", "The project the whiteboard belongs to")
    .option("--at <x,y>", "Where its top left corner is (default: a free spot right of what is there)")
    .option("--size <wxh>", "Width and height, like 180x120 (default: the type's own)")
    .option("--color <name>", "yellow, orange, red, pink, purple, blue, green, gray, white or black")
    .option("--id <id>", "Its id (default: a random one)")
    .option("--from <id|x,y>", "A connector's start: an element's id or a point")
    .option("--to <id|x,y>", "A connector's end: an element's id or a point")
    .option("--dashed", "A dashed connector")
    .option("--json", "Machine-readable output")
    .action(async (name: string, type: string, text: string | undefined, opts: { project?: string; at?: string; size?: string; color?: string; id?: string; from?: string; to?: string; dashed?: boolean; json?: boolean }) => {
      await prepare();
      if (type === "pen" || !(ELEMENT_TYPES as readonly string[]).includes(type)) die(`unknown type "${type}" (one of ${ELEMENT_TYPES.filter((t) => t !== "pen").join(", ")})`);
      const ref = refOf(name, opts.project);
      const d = await getWhiteboard(ref).catch((err: Error) => die(err.message));
      if (!d) return die(`no whiteboard "${name}"`);
      if (d.error) die(`${WHITEBOARD_FILE} cannot be read: ${d.error}`);
      const t = type as Exclude<ElementType, "pen">;
      const id = opts.id?.trim() || newId();
      const el: Record<string, unknown> = { id, type: t, ...(text ? { text } : {}), ...(opts.color ? { color: opts.color } : {}) };
      if (t === "arrow" || t === "line") {
        if (!opts.from || !opts.to) die(`a ${t} needs --from and --to (an element's id or a point x,y)`);
        const end = (v: string): string | [number, number] => (/^-?[\d.]+\s*,\s*-?[\d.]+$/.test(v) ? pair(v, "a point") : v);
        el.from = end(opts.from!);
        el.to = end(opts.to!);
        if (opts.dashed) el.dashed = true;
      } else {
        const size = opts.size ? pair(opts.size.toLowerCase(), "--size", "x") : undefined;
        const [x, y] = opts.at ? pair(opts.at, "--at") : freeSpot(d.doc);
        el.x = x;
        el.y = y;
        if (t === "text") {
          if (!text) die("a text needs its words");
          if (size) el.w = size[0];
        } else if (size) {
          el.w = size[0];
          el.h = size[1];
        } else Object.assign(el, DEFAULT_SIZE[t]);
      }
      // `base`: a board somebody changed since it was read here is not overwritten.
      const saved = await saveWhiteboard(ref, { elements: [...d.doc.elements, el], ...(d.updatedAt ? { base: d.updatedAt } : {}) }).catch((err: Error) => die(err.message));
      const added = saved.doc.elements.find((e: WbElement) => e.id === id)!;
      if (opts.json) {
        console.log(JSON.stringify(added, null, 2));
        return;
      }
      const b = isBox(added) ? ` at ${added.x},${added.y}` : "";
      console.log(`${chalk.green("added")} ${added.type} ${chalk.cyan(added.id)}${b} ${chalk.dim(`(${saved.holds})`)}`);
    });

  cmd
    .command("check")
    .description("Check a whiteboard's file: every warning; exits 1 when it cannot be read")
    .argument("<name>", "Whiteboard name")
    .option("--project <slug>", "The project the whiteboard belongs to")
    .option("--json", "Machine-readable output")
    .action(async (name: string, opts: { project?: string; json?: boolean }) => {
      await prepare();
      const d = await getWhiteboard(refOf(name, opts.project)).catch((err: Error) => die(err.message));
      if (!d) return die(`no whiteboard "${name}"`);
      if (opts.json) console.log(JSON.stringify({ name: d.name, project: d.project, elements: d.elements, ...(d.error ? { error: d.error } : {}), warnings: d.warnings, hints: d.error ? [] : layoutHints(d.doc) }, null, 2));
      else if (d.error) console.log(`${chalk.red("error")}  ${WHITEBOARD_FILE}: ${d.error}`);
      else {
        if (d.warnings.length === 0) console.log(`${chalk.green("ok")} ${d.holds}, no warnings`);
        else printWarnings(d.warnings);
        if (printHints(d).length === 0) console.log(chalk.dim("layout: nothing overlaps, nothing sticks out of a frame"));
      }
      if (d.error) process.exit(1);
    });

  cmd
    .command("render")
    .description("Write the whiteboard's picture as SVG or PNG into its exports/ folder (or --out)")
    .argument("<name>", "Whiteboard name")
    .option("--project <slug>", "The project the whiteboard belongs to")
    .option("--svg", "The vector picture")
    .option("--png", "A PNG, drawn by a headless browser — look at it")
    .option("--out <dir>", "Write there instead of exports/")
    .option("--width <px>", "The PNG's width (default: twice the board's size, 2400 at most)")
    .option("--json", "Machine-readable output")
    .action(async (name: string, opts: { project?: string; svg?: boolean; png?: boolean; out?: string; width?: string; json?: boolean }) => {
      await prepare();
      const formats = (["svg", "png"] as ExportFormat[]).filter((f) => opts[f]);
      if (formats.length === 0) die("say what to write: --svg and/or --png");
      const width = opts.width ? Number(opts.width) : undefined;
      if (width !== undefined && !(width >= 160 && width <= 4096)) die("--width must be between 160 and 4096");
      const r = await exportWhiteboard(refOf(name, opts.project), formats, { ...(opts.out ? { outDir: opts.out } : {}), ...(width ? { width } : {}) }).catch((err: Error) => die(err.message));
      if (opts.json) console.log(JSON.stringify(r, null, 2));
      else {
        for (const f of r.files) console.log(`${chalk.green("wrote")} ${f}`);
        for (const s of r.skipped) console.log(`${chalk.yellow("skipped")} ${s}`);
      }
      if (r.skipped.length) process.exit(1);
    });

  cmd
    .command("remove")
    .description("Move a whiteboard to the trash")
    .argument("<name>", "Whiteboard name")
    .option("--project <slug>", "The project the whiteboard belongs to")
    .action(async (name: string, opts: { project?: string }) => {
      await prepare();
      await deleteWhiteboard(refOf(name, opts.project)).catch((err: Error) => die(err.message));
      console.log(`${chalk.green("removed")} ${name} ${chalk.dim("(in the trash)")}`);
    });
}
