import { promises as fs } from "node:fs";
import path from "node:path";
import chalk from "chalk";
import type { Command } from "commander";
import { safeChatDir, saveAttachment } from "../core/chat/store.js";
import { initContext } from "./routines.js";
import { absolutePath } from "../config.js";

/**
 * `kraftwerk chats show <file…>` — puts a picture (a screenshot, a chart, any
 * file) into the chat the agent is talking in and prints the markdown that
 * shows it there. The file is copied into the chat's attachments, so it lives
 * as long as the chat does: a path in the scratch folder is swept after a
 * week, and a path on disk is nothing a browser on another device can load.
 *
 *   kraftwerk chats show shot.png --alt "the routines view"
 *     → ![the routines view](/api/chats/<id>/attachments/<stamp>-shot.png)
 *
 * The chat is the one the agent runs in (KRAFTWERK_CHAT, set for every chat
 * session; else the scratch folder's name, which is the chat's id), or --chat.
 */

const IMAGE = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".avif"]);
const CHAT_ID = /^chat-[0-9a-z-]+$/;

/** The chat this process belongs to: named, else the session's own. */
export function chatOfEnv(env: NodeJS.ProcessEnv, named?: string): string | undefined {
  if (named) return named;
  if (env.KRAFTWERK_CHAT) return env.KRAFTWERK_CHAT;
  const temp = env.KRAFTWERK_TEMP ? path.basename(env.KRAFTWERK_TEMP) : "";
  return CHAT_ID.test(temp) ? temp : undefined;
}

export function registerChatCommands(program: Command): void {
  const chats = program.command("chats").description("The workspace's chats: show a picture or a file in one");

  chats
    .command("show <files...>")
    .description("Copy files into the chat's attachments and print the markdown that shows them in the chat")
    .option("--alt <text>", "What the picture shows (its alt text; default: the file name)")
    .option("--chat <id>", "The chat (default: the one this session runs in)")
    .option("--json", "Machine-readable output")
    .action(async (files: string[], opts: { alt?: string; chat?: string; json?: boolean }) => {
      await initContext();
      const id = chatOfEnv(process.env, opts.chat);
      if (!id) {
        console.error(chalk.red("Which chat? Run this inside a chat session, or pass --chat <id>."));
        process.exit(2);
      }
      let dir: string;
      try {
        dir = safeChatDir(id);
        await fs.access(dir);
      } catch {
        console.error(chalk.red(`Chat "${id}" not found.`));
        process.exit(2);
      }
      const shown: Array<{ file: string; name: string; url: string; markdown: string }> = [];
      for (const file of files) {
        const abs = absolutePath(file);
        let data: Buffer;
        try {
          data = await fs.readFile(abs);
        } catch {
          console.error(chalk.red(`Cannot read ${file}.`));
          process.exit(2);
        }
        if (data.length === 0) {
          console.error(chalk.red(`${file} is empty.`));
          process.exit(2);
        }
        const name = await saveAttachment(id, path.basename(abs), data);
        const url = `/api/chats/${encodeURIComponent(id)}/attachments/${encodeURIComponent(name)}`;
        const label = (opts.alt ?? path.basename(abs)).replace(/[[\]]/g, "");
        const markdown = IMAGE.has(path.extname(name).toLowerCase()) ? `![${label}](${url})` : `[${label}](${url})`;
        shown.push({ file: abs, name, url, markdown });
      }
      if (opts.json) console.log(JSON.stringify({ chat: id, files: shown }, null, 2));
      else for (const s of shown) console.log(s.markdown);
    });
}
