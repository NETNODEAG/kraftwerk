import { useEffect, useRef, useState } from "react";
import { useApi } from "./api";
import { specOf } from "./artifacts";
import { usePlace } from "./place";
import { chatSignal } from "./sessions";
import { setPlaceTitle, setTabMark } from "./shared";
import { paintSignal, reducedMotion, type SignalState } from "./signal";

/** How long a finished thing keeps its check once the tab is looked at again. */
const SEEN_MS = 2600;
/** The icon's frames: a tab's icon is small and seldom looked at straight — four a second is movement enough, and a browser gives a tab in the background one a second anyway. */
const FRAME_MS = 250;

/** The tab's icon, as an element of the head. */
function iconLink(): HTMLLinkElement {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
  }
  return link;
}

/**
 * The browser tab, for telling several apart: what is open in this one (its
 * place, or the kind its list shows; a chat names itself, chat/view.tsx),
 * and what that is doing — as a mark before the name ("●" at work, "!"
 * waits for you, "✓" through while the tab was not looked at) and in the
 * tab's icon, where the K of the top bar plays the same signal. At rest the
 * icon is the workspace's own (its emoji), or the K where it has none.
 *
 * The tab's own thing is the chat open in it; with none open it is the
 * workspace, at work while anything in it is.
 */
export function useTab(workspaceIcon: string): void {
  const { place, chatId, kind } = usePlace();
  const chats = useApi("chats.list", {});
  const runs = useApi("runs.list", {}, { fast: true });
  const projects = useApi("projects.list", place.kind === "project" ? {} : null, { interval: 30_000 });
  const agents = useApi("agents.list", place.kind === "agent" ? {} : null, { interval: 30_000 });

  // The name: the kind picked, then the place (the workspace's own name is the base of every title).
  const where =
    place.kind === "project"
      ? (projects?.projects.find((p) => p.slug === place.slug)?.title ?? place.slug)
      : place.kind === "agent"
        ? (agents?.agents.find((a) => a.slug === place.slug)?.name ?? place.slug)
        : place.kind === "channel"
          ? `#${place.slug}`
          : "";
  const picked = kind && specOf(kind as Parameters<typeof specOf>[0])?.label;
  useEffect(() => {
    setPlaceTitle([picked, where].filter(Boolean).join(" · "));
  }, [picked, where]);
  useEffect(() => () => setPlaceTitle(""), []);

  // What it is doing.
  const chat = chatId ? chats?.chats.find((c) => c.id === chatId) : undefined;
  const anything = (chats?.chats ?? []).some((c) => c.busy && !c.awaitingApproval) || (runs?.runs ?? []).some((r) => r.status === "running" && !r.awaitingDecision);
  const going: SignalState | undefined = chatId ? (chat ? chatSignal(chat) : undefined) : anything ? "working" : undefined;
  // Through: a check that stays while the tab is not looked at — that is when it is news — and a moment longer.
  const was = useRef<SignalState | undefined>(undefined);
  const [done, setDone] = useState(false);
  useEffect(() => {
    const before = was.current;
    was.current = going;
    if (going) return setDone(false);
    if (before && before !== "waiting") setDone(true);
  }, [going]);
  useEffect(() => {
    if (!done) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const seen = () => {
      if (document.hidden || timer) return;
      timer = setTimeout(() => setDone(false), SEEN_MS);
    };
    seen();
    document.addEventListener("visibilitychange", seen);
    return () => {
      document.removeEventListener("visibilitychange", seen);
      clearTimeout(timer);
    };
  }, [done]);
  const state: SignalState | undefined = going ?? (done ? "done" : undefined);

  useEffect(() => {
    setTabMark(!state ? "" : state === "waiting" ? "!" : state === "done" ? "✓" : "●");
  }, [state]);
  useEffect(() => () => setTabMark(""), []);

  // The icon: the workspace's at rest, the K's signal while something is going on.
  useEffect(() => {
    const link = iconLink();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    // tab-signal: what the icon shows, for the tests (an icon cannot be looked at from a page).
    document.documentElement.dataset.tabSignal = state ?? "rest";
    if (!state) {
      if (workspaceIcon) {
        link.href = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y="0.9em" font-size="85">${workspaceIcon}</text></svg>`)}`;
      } else {
        paintSignal(canvas, { state: "idle" }, 0, true);
        link.href = canvas.toDataURL("image/png");
      }
      return;
    }
    const since = performance.now();
    const still = reducedMotion();
    const frame = () => {
      // A state that plays once (the check) rests on its last frame; the K stays readable where writing would cover it.
      paintSignal(canvas, { state: state === "writing" ? "working" : state }, state === "done" ? Math.min(2.2, (performance.now() - since) / 1000) : (performance.now() - since) / 1000, still);
      link.href = canvas.toDataURL("image/png");
    };
    frame();
    if (still) return;
    const id = setInterval(frame, FRAME_MS);
    return () => clearInterval(id);
  }, [state, workspaceIcon]);
}
