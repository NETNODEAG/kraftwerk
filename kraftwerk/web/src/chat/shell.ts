/**
 * A shell command, cut up for reading: one step per line, each piece by what it is. Display only:
 * the pieces put together are the command, character for character. What this misreads is
 * coloured or broken oddly, never left out. The iOS app has the same (KraftwerkKit/Shell.swift).
 */
export type ShellKind = "command" | "arg" | "flag" | "string" | "op" | "comment";
export interface ShellPiece {
  text: string;
  kind: ShellKind;
}

/** Words after which the next word is a command again. */
const LEADS = new Set(["do", "then", "else", "elif", "if", "while", "until", "!", "{", "time", "exec"]);
const SPACE = " \t";
const ENDS_WORD = " \t\n;&|<>()'\"";

/** The end of a '…' that starts at `i`: past its closing quote, or the end of the text. */
function afterSingle(s: string, i: number): number {
  const end = s.indexOf("'", i + 1);
  return end < 0 ? s.length : end + 1;
}

/** The end of a "…" that starts at `i`; a $(…) inside it may hold quotes of its own. */
function afterDouble(s: string, i: number): number {
  for (i++; i < s.length; i++) {
    if (s[i] === "\\") i++;
    else if (s[i] === '"') return i + 1;
    else if (s[i] === "$" && s[i + 1] === "(") i = afterParen(s, i + 1) - 1;
  }
  return s.length;
}

function afterParen(s: string, i: number): number {
  let depth = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "\\") i += 2;
    else if (c === "'") i = afterSingle(s, i);
    else if (c === '"') i = afterDouble(s, i);
    else {
      i++;
      if (c === "(") depth++;
      if (c === ")" && --depth === 0) return i;
    }
  }
  return s.length;
}

export function shellLines(s: string): ShellPiece[][] {
  const lines: ShellPiece[][] = [[]];
  /** Adds a piece; a line break in it starts a new line and stays at the end of the old one. */
  const push = (text: string, kind: ShellKind) => {
    for (const part of text.split(/(?<=\n)/)) {
      if (!part) continue;
      const line = lines[lines.length - 1];
      const last = line[line.length - 1];
      if (last?.kind === kind) last.text += part;
      else line.push({ text: part, kind });
      if (part.endsWith("\n")) lines.push([]);
    }
  };
  /** The next word is a command. */
  let lead = true;
  let depth = 0;
  /** Where the word under way began, or -1 between words. */
  let word = -1;
  let wordKind: ShellKind = "arg";
  let heredocs: string[] = [];
  let i = 0;
  const endWord = () => {
    if (word < 0) return;
    const text = s.slice(word, i);
    if (wordKind === "command") lead = LEADS.has(text);
    else if (lead && !/^\w+\+?=/.test(text)) lead = false;
    word = -1;
  };
  while (i < s.length) {
    const c = s[i];
    const from = i;
    if (c === "\n") {
      endWord();
      i++;
      push("\n", "op");
      lead = true;
      for (const mark of heredocs) {
        // The text up to the line that is only the mark. No such line: read on as shell.
        let at = i;
        while (at < s.length) {
          const end = s.indexOf("\n", at) < 0 ? s.length : s.indexOf("\n", at);
          const found = s.slice(at, end).replace(/^\t+/, "") === mark;
          at = Math.min(end + 1, s.length);
          if (found) {
            push(s.slice(i, end), "string");
            i = end;
            break;
          }
        }
      }
      heredocs = [];
    } else if (SPACE.includes(c)) {
      endWord();
      while (i < s.length && SPACE.includes(s[i])) i++;
      const line = lines[lines.length - 1];
      push(s.slice(from, i), line[line.length - 1]?.kind ?? "op");
    } else if (c === "\\" && s[i + 1] === "\n") {
      endWord();
      i += 2;
      push("\\\n", "op");
    } else if (c === "#" && word < 0) {
      i = s.indexOf("\n", i) < 0 ? s.length : s.indexOf("\n", i);
      push(s.slice(from, i), "comment");
    } else if (/^(\d*[<>]|&>)/.test(word < 0 ? s.slice(i, i + 12) : c)) {
      // A redirect, with the stream it names: 2>&1, >>, <<'EOF'.
      endWord();
      const doc = /^\d*<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1/.exec(s.slice(i, i + 80));
      if (doc) heredocs.push(doc[2]);
      i += (doc ?? /^\d*(&>>?|<<<|>>|<<|>\||[<>]&[\d-]*|[<>])/.exec(s.slice(i, i + 80))!)[0].length;
      push(s.slice(from, i), "op");
    } else if (";&|".includes(c)) {
      endWord();
      while (i < s.length && i < from + 2 && ";&|".includes(s[i])) i++;
      // `|;` and the like are two operators, `|&` and the doubled ones are one.
      if (i === from + 2 && s[from] !== s[from + 1] && s.slice(from, i) !== "|&") i--;
      const op = s.slice(from, i);
      push(op, "op");
      lead = true;
      if (depth === 0 && op !== "|" && op !== "|&") {
        // The next step gets its own line; the space before it stays on this one.
        const at = i;
        while (i < s.length && SPACE.includes(s[i])) i++;
        push(s.slice(at, i), "op");
        if (i < s.length && s[i] !== "\n" && s[i] !== "#") lines.push([]);
      }
    } else if (c === "(" || (c === "$" && s[i + 1] === "(")) {
      i += c === "$" ? 2 : 1;
      push(s.slice(from, i), "op");
      depth++;
      lead = true;
      word = -1;
    } else if (c === ")") {
      endWord();
      i++;
      push(c, "op");
      depth = Math.max(0, depth - 1);
      lead = false;
    } else {
      if (word < 0) {
        word = i;
        wordKind = c === "-" ? "flag" : lead && !/^\w+\+?=/.test(s.slice(i, i + 80)) ? "command" : "arg";
      }
      if (c === "'") i = afterSingle(s, i);
      else if (c === '"') i = afterDouble(s, i);
      else {
        do i += s[i] === "\\" && s[i + 1] !== "\n" ? 2 : 1;
        while (i < s.length && !ENDS_WORD.includes(s[i]) && !(s[i] === "$" && s[i + 1] === "(") && !(s[i] === "\\" && s[i + 1] === "\n"));
        i = Math.min(i, s.length);
      }
      push(s.slice(from, i), c === "'" || c === '"' ? "string" : wordKind);
    }
  }
  if (lines.length > 1 && lines[lines.length - 1].length === 0) lines.pop();
  return lines;
}
