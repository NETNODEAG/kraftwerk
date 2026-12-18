import { createCipheriv, randomBytes } from "node:crypto";
import { listAttention, type AttentionItem } from "../core/attention.js";
import { pushTargets } from "../core/devices.js";
import { chatInHref, notOf, privateChats } from "./private.js";
import type { Hub } from "./server.js";

/**
 * Push notifications for what needs you: the daemon looks at every open
 * workspace's attention list (approvals, questions, failures) and, for each
 * item that is new, sends every device that asked for pushes a notification
 * through the relay — sealed with the key that device made for this machine
 * (AES-256-GCM), so the relay and Apple carry it without reading it. On the
 * phone, the app's notification extension opens it and shows the text; what
 * travels in the clear is only "something needs you" and the badge count.
 *
 *   → relay  {t:"push", pushes:[{token, environment, sealed, badge, thread}]}
 *   ← relay  {t:"push_invalid", token}     Apple says the token is gone
 *
 * What waits or failed in a private routine's run is left out: a push
 * leaves this machine, and such a run is not a remote caller's to know of.
 *
 * Items present when the daemon starts are not pushed (a restart must not
 * ring every phone); a resolved item that comes back is new again.
 */

/** What a notification says, before it is sealed. The phone reads these names. */
export interface PushContent {
  title: string;
  body: string;
  subtitle?: string;
  /** The workspace (slug) and the chat to open on tap. */
  ws: string;
  chat?: string;
  kind: AttentionItem["kind"];
  /**
   * An approval that can be answered from the notification itself: the request and the two choices
   * a notification offers — once, never "always". The phone answers with chats.permission.
   */
  req?: string;
  allow?: string;
  reject?: string;
}

export interface PushMessage {
  token: string;
  environment: "sandbox" | "production";
  /** base64(nonce ‖ ciphertext ‖ tag) of the JSON PushContent. */
  sealed: string;
  badge: number;
  /** Groups a workspace's notifications on the phone. */
  thread: string;
}

/** Seal a notification's content with a device's key (base64, 32 bytes). */
export function sealPush(keyBase64: string, content: PushContent): string {
  const key = Buffer.from(keyBase64, "base64");
  if (key.length !== 32) throw new Error("a push key is 32 bytes");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ct = Buffer.concat([cipher.update(JSON.stringify(content), "utf8"), cipher.final()]);
  return Buffer.concat([nonce, ct, cipher.getAuthTag()]).toString("base64");
}

const LABEL: Record<AttentionItem["kind"], string> = { approval: "Approval", question: "Question", failed: "Failed", runner: "Routines", review: "Review" };

export function contentOf(item: AttentionItem, workspace: { slug: string; name: string }): PushContent {
  return {
    title: `${LABEL[item.kind] ?? "Needs you"} · ${workspace.name}`,
    body: item.title,
    ...(item.chatTitle ? { subtitle: item.chatTitle } : {}),
    ws: workspace.slug,
    ...(item.chatId ? { chat: item.chatId } : {}),
    kind: item.kind,
    ...answerable(item),
  };
}

/** The request and its "allow once" and "reject once" choices, when an approval has both and a chat to answer in. */
function answerable(item: AttentionItem): Pick<PushContent, "req" | "allow" | "reject"> {
  if (item.kind !== "approval" || !item.chatId) return {};
  const pick = (kind: string): string | undefined =>
    (item.options?.find((o) => o.kind === `${kind}_once`) ?? item.options?.find((o) => o.kind?.startsWith(kind) && !o.kind.endsWith("_always")))?.optionId;
  const [allow, reject] = [pick("allow"), pick("reject")];
  return allow && reject ? { req: item.id, allow, reject } : {};
}

export interface PushWatcher {
  /** Look now (tests; the timer does it every `everyMs`). */
  scan(): Promise<number>;
  stop(): void;
}

/**
 * Watch the hub's workspaces and hand each new item's notifications to `send`
 * (the relay link); returns how many were sent per scan.
 */
export function startPushWatcher(hub: Hub, send: (pushes: PushMessage[]) => boolean, everyMs = 10_000): PushWatcher {
  let seen: Set<string> | null = null;
  let running = false;

  const scan = async (): Promise<number> => {
    if (running) return 0;
    running = true;
    try {
      // Nobody to tell: do not look at all (a look reads every agent, project and task of every workspace).
      // What is there when a device signs up for pushes is then learnt by the first look, not pushed.
      const targets = await pushTargets();
      if (!targets.length) {
        seen = null;
        return 0;
      }
      const now = new Map<string, { item: AttentionItem; ws: { slug: string; name: string } }>();
      for (const open of hub.list()) {
        // A push leaves this machine through the relay, to a phone that may be anywhere: a private routine's run is
        // not rung about (private.ts), and the badge counts what the phone is shown when it asks from afar.
        const items = await open.ws
          .run(async () => notOf(await privateChats(), (await listAttention()).items, (i) => i.chatId ?? chatInHref(i.href)))
          .catch(() => []);
        for (const item of items) now.set(`${open.slug}\n${item.id}`, { item, ws: { slug: open.slug, name: open.name } });
      }
      const first = seen === null;
      const fresh = first ? [] : [...now.entries()].filter(([k]) => !seen!.has(k)).map(([, v]) => v);
      seen = new Set(now.keys());
      if (!fresh.length) return 0;
      const pushes: PushMessage[] = [];
      for (const { item, ws } of fresh) {
        const content = contentOf(item, ws);
        for (const t of targets) {
          pushes.push({ token: t.token, environment: t.environment, sealed: sealPush(t.key, content), badge: now.size, thread: ws.slug });
        }
      }
      return send(pushes) ? pushes.length : 0;
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => void scan().catch(() => {}), everyMs);
  timer.unref?.();
  return { scan, stop: () => clearInterval(timer) };
}
