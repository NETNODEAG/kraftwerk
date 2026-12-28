/**
 * What a linter does not see, over the files git tracks: `npm run lint` runs it after oxlint. Each check names the
 * commit it comes from. `problems(root)` is what lint/check.test.mjs asks.
 */
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PKG = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
/** Over this a file is an accident: a recording, a build, a dump. */
const LARGE = 2_000_000;

export function problems(root, pkg = path.join(root, "kraftwerk")) {
  const found = [];
  const say = (file, message) => found.push(`${file}: ${message}`);
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 64e6 });
  const files = git("ls-files", "-z").split("\0").filter(Boolean);
  const read = (f) => readFileSync(path.join(root, f), "utf8");

  for (const f of files) {
    const at = path.join(root, f);
    // Deleted here and not committed yet.
    if (!existsSync(at) && !lstatSync(at, { throwIfNoEntry: false })) continue;
    const base = path.basename(f);
    // d95e7f4, e632330, ea8ac86: local data, a linked node_modules and build output landed in a commit.
    if (/(^|\/)(node_modules|\.next|test-results|playwright-report)(\/|$)/.test(f) || /(^|\/)dist\//.test(f)) say(f, "is made by a tool; it does not belong in the repo");
    // d95e7f4: what trying things out in the playground left behind. Its demos are of these kinds.
    if (/(^|\/)(kraftwerk-data|output)\//.test(f) && !/^agent-playground\/kraftwerk-data\/(agents|knowledge|projects|workflows|skills)\//.test(f)) say(f, "is a workspace's own data, not a demo of the playground");
    if (/^\.env(\..+)?$/.test(base) && !/\.example$/.test(base)) say(f, "holds secrets; commit .env.example instead");
    const st = lstatSync(at);
    if (st.isSymbolicLink()) say(f, "is a link: it leads somewhere else on every other machine");
    else if (st.size > LARGE) say(f, `is ${Math.round(st.size / 1e6)} MB; large files do not go into git`);
    else if (/\.(m?[jt]sx?)$/.test(f)) {
      const text = read(f);
      for (const [i, line] of text.split("\n").entries()) {
        const off = /(?:\/\/|\/\*)\s*oxlint-disable(\S*)\s*(.*)/.exec(line);
        if (!off || f.endsWith("lint/plugin.mjs") || f.includes("lint/check")) continue;
        if (off[1] !== "-next-line" && off[1] !== "-line") say(`${f}:${i + 1}`, "switches a rule off for the whole file; name the one line");
        else if (!/^[\w/@-]+(,\s*[\w/@-]+)* -- \S.{7,}/.test(off[2])) say(`${f}:${i + 1}`, "says which rule it silences and why: // oxlint-disable-next-line kw/rule -- why it holds here");
      }
    }
  }

  const rel = path.relative(root, pkg);
  const inPkg = (f) => path.join(rel, f);
  // 8d2f597, and a node_modules that is a link: `node_modules/` ignores folders only.
  const ignored = (f) => {
    try {
      git("check-ignore", "-q", "--no-index", f);
      return true;
    } catch {
      return false;
    }
  };
  for (const f of ["node_modules", inPkg("node_modules"), inPkg("web/node_modules"), inPkg("dist/x"), inPkg("web/dist/x"), ".env"]) if (!ignored(f)) say(".gitignore", `does not ignore ${f}`);
  for (const f of [".env.example", inPkg(".env.example"), "deploy-starter/.env.example"]) if (ignored(f)) say(".gitignore", `ignores ${f}, which is meant to be there`);
  // Added by force, or before it was ignored: git carries on with it, and nobody sees it in a status.
  for (const f of git("ls-files", "-z", "-ci", "--exclude-standard").split("\0").filter(Boolean)) say(f, "is tracked although .gitignore names it: git rm --cached, or do not ignore it");

  // b030d31: package-lock.json was one version behind package.json.
  for (const dir of ["", "web/"]) {
    const [p, lock] = ["package.json", "package-lock.json"].map((f) => path.join(pkg, dir, f)).map((f) => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null));
    if (p && lock && (p.version !== lock.version || p.version !== lock.packages?.[""]?.version)) say(inPkg(`${dir}package-lock.json`), `is of version ${lock.version}, package.json of ${p.version}: run npm install --package-lock-only`);
  }

  // The list of machine-wide state names what is there, with a reason of its own.
  const list = path.join(pkg, "lint/machine-state.json");
  if (existsSync(list))
    for (const [key, why] of Object.entries(JSON.parse(readFileSync(list, "utf8")))) {
      const [file, name] = key.split("#");
      const src = path.join(pkg, file);
      if (!existsSync(src) || !new RegExp(`^(export )?(const|let) ${name}\\b`, "m").test(readFileSync(src, "utf8"))) say("lint/machine-state.json", `${key} is not there any more: take it off the list`);
      if (String(why).trim().length < 12) say("lint/machine-state.json", `${key} needs a reason`);
    }
  return found;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const found = problems(path.dirname(PKG), PKG);
  for (const p of found) console.error(p);
  if (found.length) process.exit(1);
}
