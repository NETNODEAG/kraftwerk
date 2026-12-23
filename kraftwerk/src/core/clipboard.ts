import { execFile } from "node:child_process";
import { workspaceEnv } from "./env.js";

/**
 * A file on this Mac's clipboard, as the Finder's ⌘C puts it there: pasted into Slack, Mail or a folder it is
 * the file, not its text or its picture. A browser cannot do that, so the daemon does — for the person at the
 * machine only (server/api/files.ts `files.copy`).
 *
 * The path is an argument of the script, never part of its text. osascript by its full path: a workspace's .env
 * may set PATH.
 */
const SCRIPT = `ObjC.import("AppKit");
function run(argv) {
  const board = $.NSPasteboard.generalPasteboard;
  board.clearContents;
  if (!board.writeObjects($([$.NSURL.fileURLWithPath(argv[0])]))) throw new Error("the clipboard did not take the file");
}`;

/** Held in an object so a test can stand in for it: the tests leave the person's clipboard alone. */
export const clipboard = {
  putFile: (abs: string): Promise<void> =>
    new Promise((resolve, reject) => {
      execFile("/usr/bin/osascript", ["-l", "JavaScript", "-e", SCRIPT, abs], { env: workspaceEnv(), timeout: 10_000 }, (err, _out, stderr) =>
        err ? reject(new Error(`could not copy the file: ${stderr.trim() || err.message}`)) : resolve(),
      );
    }),
};
