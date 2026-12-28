/**
 * Lint rules made from this repo's own bugs. Each rule names the commit that fixed the bug it would have
 * stopped; `lint/plugin.test.mjs` holds the code as it was then (must be reported) and as it is now (must not).
 *
 * A place that is right although the rule says no takes
 *   // oxlint-disable-next-line kw/<rule> -- <why it holds here>
 * The reason is required (`npm run lint` checks it), and a comment that no longer silences anything fails.
 */

import { readFileSync } from "node:fs";

const FN = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

/** `a.b.c` for a chain of plain names, else "". */
function dotted(node) {
  if (!node) return "";
  if (node.type === "Identifier") return node.name;
  if (node.type === "ThisExpression") return "this";
  if (node.type === "ChainExpression" || node.type === "TSNonNullExpression") return dotted(node.expression);
  if (node.type === "MemberExpression" && !node.computed) {
    const left = dotted(node.object);
    return left ? `${left}.${node.property.name}` : "";
  }
  return "";
}
/** The last name of what is called: `writeFile` for `fs.writeFile(…)`. */
const calleeName = (call) => {
  const c = call.callee?.type === "ChainExpression" ? call.callee.expression : call.callee;
  return c?.type === "Identifier" ? c.name : c?.type === "MemberExpression" && !c.computed ? c.property.name : "";
};
const isText = (node, value) => node?.type === "Literal" && node.value === value;
const property = (obj, name) =>
  obj?.type === "ObjectExpression" ? obj.properties.find((p) => p.type === "Property" && !p.computed && (p.key.name ?? p.key.value) === name) : undefined;
/** The nearest function around a node. */
const functionOf = (node) => {
  for (let n = node.parent; n; n = n.parent) if (FN.has(n.type)) return n;
  return null;
};
/** Every node below `node`, `visit` returning false to not go deeper. */
function walk(node, visit) {
  if (!node || typeof node.type !== "string" || visit(node) === false) return;
  for (const key of Object.keys(node)) {
    if (key === "parent") continue;
    const v = node[key];
    if (Array.isArray(v)) for (const n of v) n && walk(n, visit);
    else if (v && typeof v.type === "string") walk(v, visit);
  }
}
/** The names this file imported from `modules`: local name → imported name. */
const importsFrom = (modules) => {
  const names = new Map();
  return {
    names,
    ImportDeclaration(node) {
      if (modules.includes(node.source.value)) for (const s of node.specifiers) names.set(s.local.name, s.imported?.name ?? "*");
    },
  };
};
const CHILD = ["node:child_process", "child_process"];
const rule = (docs, create) => ({ meta: { type: "problem", docs: { description: docs }, schema: [] }, create });

/* ---------------------------------------------------------------- files */

/** 8c39708, dc17c78, 0c121c1, 7ed97e9: a file rewritten in place was read half written (a chat missing from the list, a registry record that no longer parsed). */
const wholeFileWrites = rule("a file that is read again is replaced whole (core/replace-file.ts)", (context) => {
  const fs = importsFrom(["node:fs", "fs", "node:fs/promises", "fs/promises"]);
  return {
    ImportDeclaration: fs.ImportDeclaration,
    CallExpression(node) {
      const name = calleeName(node);
      if (!["writeFile", "writeFileSync"].includes(name)) return;
      const root = dotted(node.callee).split(".")[0];
      if (!fs.names.has(root)) return;
      // Created and never overwritten: whoever is there first keeps it.
      const flag = property(node.arguments[2], "flag")?.value;
      if (isText(flag, "wx")) return;
      context.report({ node, message: `${name}() rewrites the file in place: a reader meanwhile gets half of it, a crash leaves half of it. Use replaceFile() (core/replace-file.ts), or { flag: "wx" } for a file that is only ever created.` });
    },
  };
});

/** f78588a, ebab76d: ".GIT" passed a check for ".git" on macOS and Windows; git then ran what the planted config named. */
const dotGit = rule("a path segment is compared with .git by namesDotGit()", (context) => {
  const report = (node) => context.report({ node, message: 'An exact ".git" lets ".GIT" through on macOS and Windows. Ask namesDotGit() (core/inside.ts).' });
  return {
    BinaryExpression(node) {
      if (/^[!=]==?$/.test(node.operator) && (isText(node.left, ".git") || isText(node.right, ".git"))) report(node);
    },
    CallExpression(node) {
      if (["includes", "startsWith", "endsWith", "indexOf"].includes(calleeName(node)) && [".git", ".git/", "/.git", "/.git/"].some((t) => isText(node.arguments[0], t))) report(node);
    },
  };
});

/**
 * 2cc02ec, ebab76d, 8c09dfb, 7ed97e9: a record of the workspace that is a link (brief.md → ~/.ssh/id_ed25519) was read
 * like any other and shown to whoever may read the record. On for the modules that read such records (.oxlintrc.json).
 */
const recordReads = rule("a thing of the workspace is read by readRecord()", (context) => {
  const fs = importsFrom(["node:fs", "fs", "node:fs/promises", "fs/promises"]);
  return {
    ImportDeclaration: fs.ImportDeclaration,
    CallExpression(node) {
      const name = calleeName(node);
      if (["readFile", "readFileSync", "createReadStream"].includes(name) && fs.names.has(dotted(node.callee).split(".")[0]))
        context.report({ node, message: `${name}() follows a link out of the workspace, and a workspace comes from other people. Use readRecord(dir, name), needRecord() or readTextInside() (core/inside.ts).` });
    },
  };
});

/* ------------------------------------------------------------ processes */

/** a2832a8: asking docker with spawnSync stopped the daemon for every workspace and every streaming chat, up to 30 s. */
const noSyncChild = rule("the daemon never waits for another program", (context) => {
  const child = importsFrom(CHILD);
  return {
    ImportDeclaration: child.ImportDeclaration,
    CallExpression(node) {
      const name = calleeName(node);
      if (["spawnSync", "execSync", "execFileSync"].includes(name) && child.names.has(dotted(node.callee).split(".")[0]))
        context.report({ node, message: `${name}() stops the whole daemon (every workspace, every streaming chat) until the program answers. Use spawn/execFile and await it.` });
    },
  };
});

/** 7bbcfa9: process.execPath names the version's folder, which the next `brew upgrade` deletes; every spawn of a running daemon failed after it. */
const stableNodePath = rule("node is started by stableNodePath()", (context) => ({
  MemberExpression(node) {
    if (dotted(node) === "process.execPath" || (dotted(node.object) === "process" && node.property.name === "argv0"))
      context.report({ node, message: "process.execPath is gone after a Homebrew node upgrade while this process runs. Use stableNodePath() (core/node-path.ts)." });
  },
}));

/** 8220ab1, 15e42c4: a child without its own env, or with process.env, gets the daemon's: another workspace's keys, or the supervisor's pid it then stops. */
const childEnv = rule("a process the daemon starts gets workspaceEnv()", (context) => {
  const child = importsFrom(CHILD);
  return {
    ImportDeclaration: child.ImportDeclaration,
    CallExpression(node) {
      if (node.callee.type !== "Identifier" || !["spawn", "execFile", "exec", "fork"].includes(child.names.get(node.callee.name) ?? "")) return;
      const opts = node.arguments.find((a) => a.type === "ObjectExpression");
      const env = property(opts, "env");
      // Options made elsewhere, or spread in: not judged here.
      if (!opts && node.arguments.length > 1 && node.arguments.some((a, i) => i > 0 && ["Identifier", "CallExpression", "SpreadElement"].includes(a.type) && i === node.arguments.length - 1)) return;
      if (!env) {
        if (opts?.properties.some((p) => p.type === "SpreadElement")) return;
        return void context.report({ node, message: "Without `env` the program inherits the daemon's own environment. Pass env: workspaceEnv() (core/env.ts)." });
      }
      let raw = false;
      walk(env.value, (n) => {
        if (dotted(n) === "process.env" && !(n.parent?.type === "MemberExpression" && n.parent.object === n)) raw = true;
      });
      if (raw) context.report({ node: env, message: "process.env is the daemon's own environment, not the workspace's. Pass workspaceEnv() (core/env.ts)." });
    },
  };
});

/** cc3216b, 4f9580f: an 'error' event nobody listens to ends the process: a folder that was gone, a git that ended before it had read its input. */
const childError = rule("a child process and the input written to it have an error listener", (context) => {
  const child = importsFrom(CHILD);
  /** Where each was started, listened to and written to. Two blocks may both call theirs `p` (4f9580f hid behind that). */
  const started = [];
  const heard = [];
  const written = [];
  const blockOf = (node) => {
    for (let n = node.parent; n; n = n.parent) if (n.type === "BlockStatement" || n.type === "Program") return n;
  };
  /** The start `name` means at `node`: the one of the nearest block around it. */
  const meant = (name, node) => {
    for (let b = blockOf(node); b; b = blockOf(b)) {
      const s = started.find((x) => x.name === name && x.block === b);
      if (s) return s;
    }
  };
  return {
    ImportDeclaration: child.ImportDeclaration,
    VariableDeclarator(node) {
      if (node.init?.type !== "CallExpression" || node.id.type !== "Identifier") return;
      const name = child.names.get(dotted(node.init.callee)) ?? "";
      if (["spawn", "fork"].includes(name)) started.push({ name: node.id.name, node, block: blockOf(node) });
    },
    CallExpression(node) {
      const c = node.callee.type === "ChainExpression" ? node.callee.expression : node.callee;
      if (c.type !== "MemberExpression") return;
      const on = dotted(c.object).replaceAll("?", "");
      const name = calleeName(node);
      if (["on", "once"].includes(name) && isText(node.arguments[0], "error")) heard.push({ on, node });
      if (["write", "end"].includes(name) && on.endsWith(".stdin") && node.arguments.length) written.push({ on, node });
      const into = name === "pipe" && node.arguments[0] ? dotted(node.arguments[0]).replaceAll("?", "") : "";
      if (into.endsWith(".stdin")) written.push({ on: into, node });
      // stream.pipeline(…, child.stdin) reports the error itself.
    },
    "Program:exit"() {
      for (const s of started) {
        const { name, node } = s;
        const listens = (on) => heard.some((h) => h.on === on && meant(name, h.node) === s);
        if (!listens(name)) context.report({ node, message: `Nobody listens to ${name}'s "error": a program or folder that is not there ends the whole daemon. Add ${name}.on("error", …).` });
        const input = written.find((w) => w.on === `${name}.stdin` && meant(name, w.node) === s);
        if (input && !listens(`${name}.stdin`)) context.report({ node: input.node, message: `${name} may end before it has read this: the EPIPE ends the whole daemon. Add ${name}.stdin.on("error", …); the exit code tells what went wrong.` });
      }
    },
  };
});

/* ---------------------------------------------------------------- async */

/** 9ab9953, a95b82f: `void work()` silences the lint rule for floating promises, not the rejection. */
const handledVoid = rule("a promise nobody waits for says what happens when it fails", (context) => ({
  UnaryExpression(node) {
    if (node.operator !== "void" || node.parent?.type !== "ExpressionStatement") return;
    let arg = node.argument;
    while (arg.type === "ChainExpression" || arg.type === "TSNonNullExpression") arg = arg.expression;
    if (arg.type !== "CallExpression") return;
    const name = calleeName(arg);
    if (name === "catch" && arg.arguments.length) return;
    if (name === "then" && arg.arguments.length > 1) return;
    if (name === "finally" && arg.callee.object?.type === "CallExpression" && calleeName(arg.callee.object) === "catch") return;
    context.report({ node, message: "`void` hides this promise from the linter, not its rejection from the process. End it with .catch(…)." });
  },
}));

/**
 * 08726db: `if (cache) return cache; cache = await read()`: two callers in the same moment each read a list of their
 * own, and the last to write it back kept only its item.
 */
const sharedLoad = rule("what is loaded once is loaded by one promise", (context) => {
  const text = (n) => context.sourceCode.getText(n).replace(/[!?\s]/g, "");
  function check(fn) {
    if (!fn.async || fn.body?.type !== "BlockStatement") return;
    /** What an early `if (x)` / `if (!x)` asked about, by its text. */
    const asked = new Map();
    const awaits = [];
    walk(fn.body, (n) => {
      if (FN.has(n.type)) return false;
      if (n.type === "IfStatement") {
        const t = n.test.type === "UnaryExpression" && n.test.operator === "!" ? n.test.argument : n.test;
        const returnsIt = () => {
          let r = n.consequent;
          if (r.type === "BlockStatement") r = r.body[0];
          return r?.type === "ReturnStatement" && r.argument && text(r.argument) === text(t);
        };
        if (["Identifier", "MemberExpression"].includes(t.type) && (t !== n.test || returnsIt())) asked.set(text(t), n);
      }
      if (n.type === "AwaitExpression") awaits.push(n);
      if (n.type === "AssignmentExpression" && n.operator === "=") {
        const at = asked.get(text(n.left));
        // A local of this call is nobody else's.
        if (!at || (n.left.type === "Identifier" && isLocal(fn, n.left.name))) return;
        const until = n.right.type === "AwaitExpression" ? n.range[1] : n.range[0];
        if (awaits.some((a) => a.range[0] > at.test.range[1] && a.range[0] < until) || n.right.type === "AwaitExpression")
          context.report({ node: n, message: `Between the question whether ${text(n.left)} is there and this line others ran and asked the same: each loads its own, the last one wins. Keep the promise (x ??= load()) and await that.` });
      }
    });
  }
  function isLocal(fn, name) {
    let found = fn.params.some((p) => p.name === name || p.left?.name === name);
    walk(fn.body, (n) => {
      if (FN.has(n.type)) return false;
      if (n.type === "VariableDeclarator" && n.id.name === name) found = true;
    });
    return found;
  }
  return { FunctionDeclaration: check, FunctionExpression: check, ArrowFunctionExpression: check };
});

/** 5c1d99c, a95b82f: an event's callback runs outside the request, where no workspace is current: "inspector context not initialized" took the daemon down. */
const workspaceInEvent = rule("what belongs to a workspace is taken before the callback, not in it", (context) => {
  const stores = new Set();
  /** Calls without arguments: a store is asked like that. */
  const uses = [];
  const asksFirst = (fn, use) => {
    let first = false;
    walk(fn.body, (n) => {
      if (n.type === "CallExpression" && calleeName(n) === "workspaceOpen" && n.range[0] < use.range[0]) first = true;
    });
    return first;
  };
  return {
    VariableDeclarator(node) {
      if (node.init?.type === "CallExpression" && calleeName(node.init) === "perWorkspace" && node.id.type === "Identifier") stores.add(node.id.name);
    },
    CallExpression(node) {
      if (node.callee.type === "Identifier" && node.arguments.length === 0) uses.push(node);
    },
    "Program:exit"() {
      for (const use of uses) {
        if (!stores.has(use.callee.name)) continue;
        for (let fn = functionOf(use); fn; fn = functionOf(fn)) {
          // Asked whether the workspace is still open first: then it is current here (a child's events keep the context they were started in).
          if (asksFirst(fn, use)) break;
          const p = fn.parent;
          const listens = p?.type === "CallExpression" && p.arguments.includes(fn) && (["on", "once", "addListener", "addEventListener"].includes(calleeName(p)) || calleeName(p) === "watch");
          if (!listens && !(p?.type === "ReturnStatement" && fn.params.length === 0)) continue;
          context.report({ node: use, message: `${use.callee.name}() asks for the current workspace, and this callback runs when none is current. Take it before: const own = ${use.callee.name}().` });
          break;
        }
      }
    },
  };
});

/* ---------------------------------------------------------------- state */

const MACHINE_STATE = new Set(Object.keys(JSON.parse(readFileSync(new URL("./machine-state.json", import.meta.url), "utf8"))));

/**
 * 612bf7c, 15e42c4: state at module level is shared by every workspace one daemon serves. What is machine-wide on
 * purpose is named in lint/machine-state.json with the reason; anything else is perWorkspace().
 */
const machineState = {
  meta: { type: "problem", docs: { description: "module state is perWorkspace(), or named in lint/machine-state.json" }, schema: [] },
  create(context) {
    const file = context.filename.replaceAll("\\", "/").replace(/^.*\/src\//, "src/");
    return {
      "Program > VariableDeclaration, Program > ExportNamedDeclaration > VariableDeclaration"(node) {
        for (const d of node.declarations) {
          if (d.id.type !== "Identifier") continue;
          const fresh = d.init?.type === "NewExpression" && ["Map", "Set", "WeakMap"].includes(d.init.callee.name) && d.init.arguments.length === 0;
          // Declared read-only: a constant.
          if (/^Readonly(Map|Set)$/.test(d.id.typeAnnotation?.typeAnnotation?.typeName?.name ?? "")) continue;
          if (node.kind !== "let" && !fresh) continue;
          if (!MACHINE_STATE.has(`${file}#${d.id.name}`))
            context.report({ node: d, message: `"${d.id.name}" is one for every workspace this process serves. Make it perWorkspace(() => …) (core/workspace.ts), or, if it is the machine's, add "${file}#${d.id.name}" with the reason to lint/machine-state.json.` });
        }
      },
    };
  },
};

/* ------------------------------------------------------------------ web */

/** 4fe15e5, 248ff03, 8c09dfb: agent text put into the page by hand ran as the person who read it. The types carry it from there (SafeHtml). */
const trustedHtml = rule("HTML goes into the page as SafeHtml", (context) => ({
  JSXAttribute(node) {
    if (node.name.name !== "dangerouslySetInnerHTML") return;
    const v = node.value?.type === "JSXExpressionContainer" ? node.value.expression : null;
    if (v?.type !== "CallExpression" || calleeName(v) !== "asHtml") context.report({ node, message: "Use dangerouslySetInnerHTML={asHtml(x)}: asHtml() (web/src/safe-html.ts) takes SafeHtml only, so unsanitized text does not compile." });
  },
  AssignmentExpression(node) {
    if (node.left.type === "MemberExpression" && ["innerHTML", "outerHTML"].includes(node.left.property.name)) context.report({ node, message: "Text set as innerHTML runs as the reader. Make elements with textContent, or go through safeHtml() and asHtml()." });
  },
  CallExpression(node) {
    if (calleeName(node) === "insertAdjacentHTML") context.report({ node, message: "Go through safeHtml() and asHtml()." });
    // 4fe15e5: leaflet reads a string as HTML; a place's title ran on the map.
    if (["bindTooltip", "bindPopup", "setTooltipContent"].includes(calleeName(node)) && node.arguments[0] && !(node.arguments[0].type === "CallExpression")) context.report({ node, message: "Leaflet reads a string as HTML. Pass an element with textContent." });
  },
}));

/** c29e10f, fcd0b6f: a screen that asks /api by hand misses the workspace's prefix behind the hub, the errors and the live updates. */
const typedApi = rule("the web UI asks the API through its client", (context) => ({
  CallExpression(node) {
    if (node.callee.type === "Identifier" && node.callee.name === "fetch") context.report({ node, message: "Ask the API through the typed client (web/src/api.ts): it knows the workspace's address, the errors and the live updates." });
  },
  NewExpression(node) {
    if (["WebSocket", "EventSource"].includes(node.callee.name)) context.report({ node, message: "Live data comes over the client's one socket (web/src/api.ts)." });
  },
}));

/* ---------------------------------------------------------------- what somebody typed, what may never answer */

/** b5df4df: `path.resolve("~/site")` is `<cwd>/~/site`; a folder of that name was made and registered. */
const typedPath = rule("a path somebody gave goes through absolutePath()", (context) => ({
  CallExpression(node) {
    if (dotted(node.callee) !== "path.resolve" || node.arguments.length !== 1) return;
    if (["Identifier", "MemberExpression", "TSNonNullExpression"].includes(node.arguments[0].type)) context.report({ node, message: 'path.resolve() takes "~/site" for a folder named "~". Use absolutePath() (src/config.ts).' });
  },
}));

/** 9453beb: a relay that restarted left the socket half open, neither opening nor closing, and remote access stayed down. */
const socketDeadline = rule("a connection that never answers is given up", (context) => {
  const made = [];
  const timers = [];
  const up = (node, test) => {
    for (let n = node.parent; n; n = n.parent) if (test(n)) return n;
  };
  const isFunction = (n) => /Function/.test(n.type);
  return {
    NewExpression(node) {
      if (dotted(node.callee) === "WebSocket") made.push(node);
    },
    CallExpression(node) {
      const what = dotted(node.callee);
      if (/^net\.(connect|createConnection)$/.test(what)) made.push(node);
      if (/(^|\.)setTimeout$/.test(what)) timers.push(node);
    },
    "Program:exit"() {
      for (const node of made) {
        const home = up(node, (n) => isFunction(n) && n.body?.type === "BlockStatement");
        // One set when something happens (to try again after a close) does not run while nothing does.
        const waits = (t) => {
          for (let n = t.parent; n; n = n.parent) {
            if (n === home) return true;
            if (isFunction(n) && n.parent?.type === "CallExpression" && ["on", "once", "addEventListener"].includes(calleeName(n.parent))) return false;
          }
          return false;
        };
        if (home && !timers.some(waits)) context.report({ node, message: `${dotted(node.callee)} may neither open nor fail, for good. Give it up after a time (setTimeout, or the socket's own), here where it is made.` });
      }
    },
  };
});

/** kraftwerk-cloud 651e874: `end` says goodbye and waits for the other side's; one that never answers kept the connection, and whoever closed it, for good. */
const halfClose = rule("a socket that is ended is also destroyed after a moment", (context) => ({
  CallExpression(node) {
    const c = node.callee;
    if (c.type !== "MemberExpression" || c.computed || c.property.name !== "end") return;
    const name = dotted(c.object);
    if (!/(^|\.)(socket|sock|conn)$/i.test(name)) return;
    let block = node.parent;
    while (block.parent && block.type !== "BlockStatement") block = block.parent;
    if (new RegExp(`setTimeout\\([^;]*${name.replaceAll(".", "\\.")}\\.destroy\\(`).test(context.sourceCode.getText(block))) return;
    context.report({ node, message: `The other side may never close: ${name}.end() alone keeps the connection open for good. refuseUpgrade(socket, status) (ws.ts), or ${name}.destroy() on a timer beside it.` });
  },
}));

/** 7c8d839: the pages this server wrote itself went out without a policy: a script in one ran, another site could frame it. */
const pageHeaders = rule("a page is sent with its policy", (context) => ({
  ObjectExpression(node) {
    const type = property(node, "content-type") ?? property(node, "Content-Type");
    if (!type || !/text\/html/.test(context.sourceCode.getText(type.value))) return;
    if (property(node, "content-security-policy") || node.properties.some((p) => p.type === "SpreadElement" && /headers(\(.*\))?$/i.test(context.sourceCode.getText(p.argument)))) return;
    context.report({ node: type, message: "A page without a Content-Security-Policy: spread the headers of src/server/page-policy.ts into it." });
  },
}));

/** 0423f9c: the web UI looked for the workflows where they are by default, not where kraftwerk.yml says. Every folder of a workspace can be moved. */
const MOVABLE = new Set(["workflows", "knowledge", "agents", "skills", "output", "repos"]);
const workspaceDirs = rule("where a workspace keeps something is asked, not assumed", (context) => {
  const message = "kraftwerk.yml can move this folder: ask for it (resolveProject and the *Root() of its module), do not write its default name.";
  return {
    Literal(node) {
      if (node.value === "src/workflows" && node.parent.type === "ArrayExpression") context.report({ node, message });
    },
    CallExpression(node) {
      if (!["join", "resolve"].includes(calleeName(node)) || node.arguments.length !== 2) return;
      const [from, dir] = node.arguments;
      if (dir.type !== "Literal" || !MOVABLE.has(dir.value)) return;
      if (/(^|\.)(root|cwd|getProjectRoot\(\)|workspaceRoot\(\)|process\.cwd\(\))$/i.test(context.sourceCode.getText(from))) context.report({ node: dir, message });
    },
  };
});

/* ---------------------------------------------------------------- tests */

/**
 * 0.87.0, 0.114.0, 0.119.0, 0.134.0 never reached npm: a test read state a fixed moment after it asked for it. Wait
 * for the thing itself (`until`), or say that nothing must happen (`quiet`), both in test/helpers/until.ts.
 */
const noFixedSleep = rule("a test waits for what it expects, not for a number of milliseconds", (context) => ({
  AwaitExpression(node) {
    const a = node.argument;
    const timer =
      (a.type === "NewExpression" && a.callee.name === "Promise" && FN.has(a.arguments[0]?.type) && sleeps(a.arguments[0])) || (a.type === "CallExpression" && calleeName(a) === "waitForTimeout");
    if (!timer) return;
    for (let n = node.parent; n && !FN.has(n.type); n = n.parent) if (/^(For|While|DoWhile)/.test(n.type)) return; // polling
    context.report({ node, message: "A fixed wait is too short on a busy CI machine and too long everywhere else. until(() => …) waits for the thing; quiet(ms, why) says nothing may happen (test/helpers/until.ts)." });
  },
}));
function sleeps(fn) {
  const body = fn.body.type === "BlockStatement" ? (fn.body.body.length === 1 ? fn.body.body[0].expression : null) : fn.body;
  return body?.type === "CallExpression" && calleeName(body) === "setTimeout" && body.arguments[0]?.type === "Identifier" && fn.params[0]?.name === body.arguments[0].name;
}

export default {
  meta: { name: "kw" },
  rules: {
    "whole-file-writes": wholeFileWrites,
    "dot-git": dotGit,
    "record-reads": recordReads,
    "no-sync-child": noSyncChild,
    "stable-node-path": stableNodePath,
    "child-env": childEnv,
    "child-error": childError,
    "handled-void": handledVoid,
    "shared-load": sharedLoad,
    "workspace-in-event": workspaceInEvent,
    "machine-state": machineState,
    "trusted-html": trustedHtml,
    "typed-api": typedApi,
    "typed-path": typedPath,
    "socket-deadline": socketDeadline,
    "half-close": halfClose,
    "page-headers": pageHeaders,
    "workspace-dirs": workspaceDirs,
    "no-fixed-sleep": noFixedSleep,
  },
};
