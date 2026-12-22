import * as z from "zod";
import { closeTerminal, listTerminals, openTerminal, resizeTerminal, writeTerminal } from "../../core/terminals.js";
import { mayUseTerminals } from "../terminal-access.js";
import { fail, route, statusByMessage, type Ctx } from "./router.js";

const errors = (message: string): number => (/^terminals do not work/.test(message) ? 503 : /^at most/.test(message) ? 409 : statusByMessage(/^no such terminal/)(message));
const size = z.object({ cols: z.number().int().min(2).max(1000), rows: z.number().int().min(1).max(1000) });

/** `access: "local"` keeps devices and members out; this also a network that counts as local (terminal-access.ts). */
const here = (c: Pick<Ctx, "trust">): void => {
  if (!mayUseTerminals(c.trust)) fail(403, "terminals are only for the browser on the machine kraftwerk runs on");
};

/**
 * The person's own shell in the browser (core/terminals.ts). What a terminal prints is followed on the socket
 * (`{sub, topic: "terminal.<id>"}`, socket.ts), whose Origin is always checked.
 */
export const terminalRoutes = [
  route({ name: "terminal.list", method: "GET", path: "/api/terminals", summary: "the open terminals; only on this machine", access: "local" }, async (c) => {
    here(c);
    return { terminals: listTerminals() };
  }),
  route({ name: "terminal.open", method: "POST", path: "/api/terminals", summary: "open a shell in the workspace's folder {cols, rows}; only on this machine", access: "local", errors, body: size }, async (c) => {
    here(c);
    return openTerminal(await c.body());
  }),
  route(
    { name: "terminal.input", method: "POST", path: "/api/terminals/:id/input", summary: "type into a terminal {data}; with {view, n} an input sent twice is typed once", access: "local", errors, quiet: true, body: z.object({ data: z.string(), view: z.string().max(100).optional(), n: z.number().int().optional(), reply: z.boolean().optional() }) },
    async (c) => {
      here(c);
      const { data, ...from } = await c.body();
      writeTerminal(c.params.id, data, from);
      return { ok: true };
    },
  ),
  route({ name: "terminal.resize", method: "POST", path: "/api/terminals/:id/size", summary: "a terminal's size {cols, rows}; with {view} only while that view leads, {focus: true} makes it lead", access: "local", errors, quiet: true, body: size.extend({ view: z.string().max(100).optional(), focus: z.boolean().optional() }) }, async (c) => {
    here(c);
    const { cols, rows, ...from } = await c.body();
    resizeTerminal(c.params.id, { cols, rows }, from);
    return { ok: true };
  }),
  route({ name: "terminal.close", method: "DELETE", path: "/api/terminals/:id", summary: "close a terminal: its shell ends", access: "local", errors }, async (c) => {
    here(c);
    closeTerminal(c.params.id);
    return { ok: true };
  }),
];
