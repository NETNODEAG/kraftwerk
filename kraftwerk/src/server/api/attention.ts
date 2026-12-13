import * as z from "zod";
import { agentStatuses } from "../../core/agent-status.js";
import { listAttention } from "../../core/attention.js";
import { startDiagnosis } from "../../core/diagnose.js";
import { clearNotifications, getNotification, listNotifications, markNotificationsRead } from "../../core/notifications.js";
import { chatInHref, hiddenChat, hiddenChats, notOf } from "../private.js";
import type { Trust } from "../trust.js";
import { ApiError, fail, route } from "./router.js";

/**
 * A private routine's run is not there for a remote caller (../private.ts), and neither is what the bell and
 * the attention list say about it: an item's title and body carry the run's output. `chatOf` names the chat an
 * item belongs to; items of no chat, or of one that is not private, stay.
 */
const withoutPrivate = async <T>(trust: Trust, items: T[], chatOf: (item: T) => string | undefined): Promise<T[]> => notOf(await hiddenChats(trust), items, chatOf);

/** What needs a person: the bell, the attention list, the rail's per-agent status. */
export const attentionRoutes = [
  route({ name: "notifications.list", method: "GET", path: "/api/notifications", summary: "the bell: attention items, newest first, plus the unread count; a remote caller's leaves private routines' runs out" }, async (c) => {
    const view = await listNotifications();
    const items = await withoutPrivate(c.trust, view.items, (n) => chatInHref(n.href));
    return items === view.items ? view : { items, unread: items.filter((n) => !n.readAt).length };
  }),
  route({ name: "notifications.clear", method: "DELETE", path: "/api/notifications", summary: "clear the list" }, async () => {
    await clearNotifications();
    return { ok: true };
  }),
  route({ name: "notifications.read", method: "POST", path: "/api/notifications/read", summary: "mark some {ids?} or all read", body: z.object({ ids: z.array(z.string()).optional() }) }, async (c) =>
    markNotificationsRead((await c.body()).ids ?? "all"),
  ),
  route({ name: "notifications.diagnose", method: "POST", path: "/api/notifications/:id/diagnose", summary: "open a chat that investigates the failure behind an item; a private routine's is not a remote caller's to open" }, async (c) => {
    // The diagnosis reads the failed run and says what it found in a chat that is not private.
    const item = await getNotification(c.params.id);
    const chat = item && ((item.diagnose?.kind === "routine" ? item.diagnose.chatId : undefined) ?? chatInHref(item.href));
    if (chat && (await hiddenChat(c.trust, chat))) fail(404, "notification not found");
    const result = await startDiagnosis(c.params.id);
    if ("error" in result) throw new ApiError(result.status, result.error, result);
    return result;
  }),

  route({ name: "attention.list", method: "GET", path: "/api/attention", summary: "waiting approvals and questions, unread failures, with their owner; a remote caller's leaves private routines' runs out" }, async (c) => {
    const view = await listAttention();
    return { ...view, items: await withoutPrivate(c.trust, view.items, (i) => i.chatId ?? chatInHref(i.href)) };
  }),
  route({ name: "agents.status", method: "GET", path: "/api/agent-status", summary: "per agent: waiting, working, next routine, last active; a remote caller's leaves private routines' runs out" }, async (c) =>
    agentStatuses(await hiddenChats(c.trust)),
  ),
];
