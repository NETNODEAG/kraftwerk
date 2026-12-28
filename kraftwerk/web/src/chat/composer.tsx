/** The composer: the message field with attachments, the / skill menu, deck references and steering. */
import { useContext, useEffect, useRef, useState } from "react";
import type {
  AgentCommand,
  Attachment,
  ChatScope,
  SkillInfo,
} from "../types";
import { api, useApi } from "../api";
import { Icon, useFeatures } from "../shared";
import { Button, cn, IconButton, Notice } from "../ui";
import { useFieldDictation } from "./dictation-ui";
import { useSpeaker } from "./helpers";
import { t } from "../i18n";
import { useDraft, useDraftFiles } from "../drafts";
import { ChatNote } from "../chat-note";

/** How long after asking for the chat's agent the composer asks again (chats.warm). */
const WARM_AGAIN_MS = 5 * 60_000;

/** Where a skill in the / menu comes from (SkillInfo.source), and "agent" for the agent's own commands. */
const SOURCE: Record<string, string> = { workspace: t("workspace"), project: t("project"), user: t("user"), agent: t("agent") };

export function Composer({
  id,
  busy,
  scope,
  commands = [],
  canSteer,
  account,
  footer,
}: {
  /** The bottom line of the input box, left of the buttons: what the chat runs on (view.tsx). */
  footer?: React.ReactNode;
  id: string;
  busy: boolean;
  scope?: ChatScope;
  /** The agent's own slash commands, offered next to the skills. */
  commands?: AgentCommand[];
  /** A running turn can take a message (steering) instead of blocking the composer. */
  canSteer?: boolean;
  /** Whose account the agent runs on, named in the field's tooltip. */
  account?: string;
}) {
  // Kept while another page is up, with the files put to it.
  const [text, setText] = useDraft(`chat:${id}`);
  const [problem, setProblem] = useState<string | null>(null);
  const note = useContext(ChatNote);
  // The agent starts while the message is written, so the message does not wait a second or two for it. Asked
  // again after a while: an agent that sat idle is stopped, and the server does nothing while one is there.
  const warmed = useRef({ id: "", at: 0 });
  function warm() {
    if (busy || (warmed.current.id === id && Date.now() - warmed.current.at < WARM_AGAIN_MS)) return;
    warmed.current = { id, at: Date.now() };
    void api.request("chats.warm", { id }).catch(() => {});
  }
  // "Max", "Ralv", "the assistant": the name without its emoji, for the placeholder.
  const name = useSpeaker()().replace(/^\S+\s(?=\S)/u, (m) => (/\p{Extended_Pictographic}/u.test(m) ? "" : m)).replace(/^The /, "the ");
  // Files dropped or pasted into the composer: uploaded right away (so a
  // screenshot shows while you type), sent with the next message.
  const [files, setFiles] = useDraftFiles<Attachment & { preview?: string }>(`chat:${id}`);
  const [uploading, setUploading] = useState(0);
  const [dragging, setDragging] = useState(false);

  async function addFiles(list: FileList | File[]) {
    for (const f of Array.from(list)) {
      setUploading((n) => n + 1);
      try {
        const r = await api.request("chats.attach", {
          id,
          headers: { "content-type": f.type || "application/octet-stream", "x-file-name": encodeURIComponent(f.name || "pasted.png") },
          body: f,
        });
        if (typeof r.data !== "object" || !r.data) throw new Error("not json");
        if (!r.ok) setProblem(r.error ?? t("Upload failed ({status})", { status: r.status }));
        else setFiles((prev) => [...prev, { ...r.data, ...(f.type.startsWith("image/") ? { preview: URL.createObjectURL(f) } : {}) }]);
      } catch {
        setProblem(t("Upload failed"));
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [sel, setSel] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // The microphone: the text goes where the caret was, and waits there to be read before it is sent.
  const dictation = useFieldDictation({ field: taRef, value: text, setValue: setText, onProblem: setProblem });
  // A chat takes one message per turn — unless the agent takes steering,
  // then a message goes into the running turn.
  const steering = busy && !!canSteer;
  const locked = busy && !canSteer;

  // Skills the /-menu offers: all discovered ones, narrowed by the agent
  // member's allowlist when this is a agent session, plus the member's own
  // agent skills, which always apply and shadow shared ones (mirrors the server).
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await api.request("skills.list");
        let list: SkillInfo[] = (r.ok ? r.data.skills : undefined) ?? [];
        if (scope?.kind === "agent") {
          const [m, own] = await Promise.all([
            api.call("agents.get", { slug: scope.slug }).catch(() => null),
            api.call("agents.skills", { slug: scope.slug }).catch(() => null),
          ]);
          if (m && Array.isArray(m.skills)) {
            const allowed = new Set(m.skills.map((n: string) => n.toLowerCase()));
            list = list.filter((s) => allowed.has(s.name.toLowerCase()));
          }
          const agentSkills: SkillInfo[] = own?.skills ?? [];
          const shadowed = new Set(agentSkills.map((s) => s.name.toLowerCase()));
          list = [...agentSkills, ...list.filter((s) => !shadowed.has(s.name.toLowerCase()))];
        }
        if (alive) setSkills(list);
      } catch {
        /* skills menu is optional */
      }
    })().catch(() => {});
    return () => {
      alive = false;
    };
  }, [id]);

  // The menu is open while the draft is just "/<partial-name>".
  const slashQuery = /^\/([\w-]*)$/.exec(text)?.[1];
  const skillMatches =
    slashQuery !== undefined && !dismissed
      ? skills.filter((s) => s.name.toLowerCase().startsWith(slashQuery.toLowerCase()))
      : [];
  const skillNames = new Set(skills.map((s) => s.name.toLowerCase()));
  const commandMatches =
    slashQuery !== undefined && !dismissed
      ? commands.filter((c) => c.name.toLowerCase().startsWith(slashQuery.toLowerCase()) && !skillNames.has(c.name.toLowerCase()))
      : [];
  const caret = taRef.current?.selectionStart ?? text.length;
  // "presentation:partial" at the caret offers the decks; the token links in the message and tells the agent which deck.
  const features = useFeatures();
  const refMatch = !dismissed && features.presentations ? /(^|\s)presentation:([a-z0-9-]*)$/.exec(text.slice(0, caret)) : null;
  const decks = useApi("presentations.list", refMatch ? { query: { all: "1" } } : null, { interval: 60_000 });
  const deckMatches = refMatch ? (decks?.presentations ?? []).filter((d) => d.name.startsWith(refMatch[2]) || d.title.toLowerCase().includes(refMatch[2])) : [];
  const allMatches: Array<{ id: string; label: string; hint?: string; src?: string; pick: () => void }> = [
    ...skillMatches.map((s) => ({
      id: `/${s.name}`,
      label: `/${s.name}`,
      hint: s.description,
      src: s.source,
      pick: () => {
        setText(`/${s.name} `);
        setSel(0);
      },
    })),
    ...commandMatches.map((c) => ({
      id: `/${c.name}`,
      label: `/${c.name}${c.hint ? ` ${c.hint}` : ""}`,
      hint: c.description,
      src: "agent",
      pick: () => {
        setText(`/${c.name} `);
        setSel(0);
      },
    })),
    ...deckMatches.map((d) => ({
      id: `presentation:${d.project ?? ""}/${d.name}`,
      label: `▶ presentation:${d.name}`,
      hint: `${d.title}${d.project ? ` · ${d.project}` : ""} · ${t("{n} slides", { n: d.slides })}`,
      pick: () => {
        const before = text.slice(0, caret).replace(/presentation:[a-z0-9-]*$/, `presentation:${d.name} `);
        setText(before + text.slice(caret));
        setSel(0);
        requestAnimationFrame(() => {
          const el = taRef.current;
          if (el) el.selectionStart = el.selectionEnd = before.length;
        });
      },
    })),
  ];
  // Skills first, then the agent's own commands (there can be well over a hundred): keep the menu short.
  const matches = allMatches.slice(0, 15);
  const menuOpen = matches.length > 0;
  const selIdx = Math.min(sel, matches.length - 1);

  async function send() {
    const msg = text.trim();
    if ((!msg && files.length === 0) || locked || uploading > 0) return;
    const attachments = files.map(({ preview: _p, ...a }) => a);
    setText("");
    setFiles([]);
    setProblem(null);
    // A command (/skill) has to stand first.
    const body = { text: note && msg && !msg.startsWith("/") ? `${note.text} ${msg}` : msg, ...(attachments.length ? { attachments } : {}) };
    const r = await (steering ? api.request("chats.steer", { id, body }) : api.request("chats.message", { id, body })).catch(() => null);
    if (r && !r.ok) {
      setProblem(r.error ?? t("Not sent ({status})", { status: r.status }));
      setText(msg);
      setFiles(files);
    }
  }

  return (
    <div
      className="composer relative flex flex-none flex-wrap items-end border-t border-line pt-2.5 pb-1"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        void addFiles(e.dataTransfer.files);
      }}
    >
      {files.length > 0 && (
        <div className="flex basis-full flex-wrap gap-1.5 px-1 pb-1.5">
          {files.map((f) => (
            <span key={f.name} className={FILE_CHIP} title={`${f.name} · ${Math.round(f.size / 1024)} KB`}>
              {f.preview ? <img src={f.preview} alt={f.name} className="h-7 rounded" /> : <Icon name="attach_file" className="ms-sm" />}
              {f.name.replace(/^\d{8}-\d{6}-/, "")}
              <button
                type="button"
                className="inline-flex cursor-pointer border-0 bg-transparent p-0 text-inherit hover:text-fg"
                title={t("Remove")}
                aria-label={t("Remove {name}", { name: f.name })}
                onClick={() => setFiles((prev) => prev.filter((x) => x.name !== f.name))}
              >
                <Icon name="close" className="ms-sm" />
              </button>
            </span>
          ))}
          {uploading > 0 && <span className={FILE_CHIP}>{t("Uploading…")}</span>}
        </div>
      )}
      {menuOpen && (
        <div className="skill-menu absolute inset-x-0 bottom-full z-5 mb-1.5 flex max-h-[46vh] flex-col overflow-y-auto rounded-card border border-line bg-surface py-1 shadow-pop">
          {matches.map((s, i) => (
            <button
              key={s.id}
              type="button"
              className={cn(
                "flex cursor-pointer items-center gap-1.5 border-0 px-3.5 py-2 text-left text-sm whitespace-nowrap text-fg",
                i === selIdx ? "bg-surface-2" : "bg-transparent hover:bg-surface-2"
              )}
              onMouseDown={(e) => {
                e.preventDefault();
                s.pick();
              }}
            >
              <b className="max-w-[42%] flex-none truncate font-mono text-sm font-medium">{s.label}</b>
              {s.hint && <span className="min-w-0 flex-1 truncate text-xs text-fg-2">— {s.hint}</span>}
              {s.src && <span className="ml-auto flex-none text-2xs text-fg-2 first-letter:uppercase">{SOURCE[s.src] ?? s.src}</span>}
            </button>
          ))}
        </div>
      )}
      {problem && (
        <div className="basis-full">
          <Notice tone="bad">{problem}</Notice>
        </div>
      )}
      <div
        className={cn(
          // A chat window like a skill's or a workflow's: the text on top, under it what it runs on and the buttons.
          "flex min-w-0 flex-1 flex-col rounded-[18px] border bg-surface px-2.5 pt-1.5 pb-2 shadow-[0_1px_2px_rgb(0_0_0/0.04),0_4px_16px_rgb(0_0_0/0.04)] transition-[border-color,box-shadow]",
          "focus-within:border-accent focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--accent)_16%,transparent)]",
          dragging ? "border-dashed border-accent" : "border-line"
        )}
      >
        {dictation.preview(FIELD_TEXT)}
        <textarea
          ref={taRef}
          data-layout="composer"
          value={text}
          className={cn(FIELD_TEXT, "resize-none rounded-none border-0 bg-transparent shadow-none outline-none [field-sizing:content] placeholder:text-fg-2", dictation.active && "hidden")}
          placeholder={locked ? t("{name} is working…", { name }) : steering ? t("Add to what {name} is doing…", { name }) : t("Message {name}…", { name })}
          title={account ? t("Enter to send · Shift+Enter for a newline · / for skills · drop or paste files\nruns as {account}", { account }) : t("Enter to send · Shift+Enter for a newline · / for skills · drop or paste files")}
          rows={Math.min(6, Math.max(1, text.split("\n").length))}
          onChange={(e) => {
            setText(e.target.value);
            setSel(0);
            setDismissed(false);
            if (e.target.value.trim()) warm();
          }}
          onPaste={(e) => {
            // A screenshot from the clipboard arrives as a file item.
            const pasted = Array.from(e.clipboardData.items)
              .filter((it) => it.kind === "file")
              .map((it) => it.getAsFile())
              .filter((f): f is File => !!f);
            if (pasted.length) {
              e.preventDefault();
              void addFiles(pasted);
            }
          }}
          onKeyDown={(e) => {
            if (menuOpen) {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                return setSel((selIdx + 1) % matches.length);
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                return setSel((selIdx - 1 + matches.length) % matches.length);
              }
              if (e.key === "Tab" || e.key === "Enter") {
                e.preventDefault();
                return matches[selIdx].pick();
              }
              if (e.key === "Escape") {
                e.preventDefault();
                return setDismissed(true);
              }
            }
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
        />
        {dictation.recorder ?? (
        <div className="flex min-w-0 items-end gap-0.5">
        <div className="composer-details flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1 self-center">
          {note && (
            <span className={FILE_CHIP} title={t("The agent is told that you are here")}>
              {note.label}
            </span>
          )}
          {footer}
        </div>
        {busy && (
          <Button size="sm" variant="danger" icon="stop" className="mr-1 self-center" onClick={() => api.request("chats.cancel", { id }).catch(() => {})}>
            {t("Stop")}
          </Button>
        )}
        {dictation.button}
        {!locked && <IconButton icon="attach_file" label={t("Attach files (or drop / paste them)")} className="size-8 rounded-full [&_.ms]:text-[19px]" onClick={() => fileRef.current?.click()} />}
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        {!locked && (
          <button
            type="button"
            className="inline-grid size-8 flex-none cursor-pointer place-items-center rounded-full border-0 bg-accent p-0 text-on-accent transition-[filter,opacity] hover:enabled:brightness-110 active:enabled:scale-95 disabled:cursor-default disabled:opacity-30"
            disabled={(!text.trim() && files.length === 0) || uploading > 0}
            onClick={send}
            aria-label={steering ? t("Steer") : t("Send")}
            title={steering ? t("Steer: hand this into the running turn (Enter)") : t("Send (Enter)")}
          >
            <Icon name={steering ? "alt_route" : "arrow_upward"} className="text-[19px]" />
          </button>
        )}
        </div>
        )}
      </div>
    </div>
  );
}

/** The message text, in the field and in the dictation's preview alike. */
const FIELD_TEXT = "max-h-[40vh] min-h-[44px] w-full min-w-0 flex-none overflow-y-auto px-1.5 py-2 font-sans text-md leading-[1.5] text-fg";

const FILE_CHIP = "inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 px-2 py-0.5 text-2xs text-fg-2";
