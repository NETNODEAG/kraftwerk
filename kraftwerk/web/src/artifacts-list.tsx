import { Fragment, useEffect, useState } from "react";
import { api, useApi } from "./api";
import { Elapsed, Icon, Link, navigate, thingHref, thingOn, useFeatures, useHashPath } from "./shared";
import { ACTIVITY_KEY, isEntityKind, placeHome, placeNewChat, placeOf, samePlace, type Place } from "./place";
import { link, thingsOf } from "./about";
import { OpenHere, chatIdOf } from "./chat-card";
import { NEW_KINDS, NewThingModal, type NewKind } from "./new-thing";
import { NEW_ROUTINE, WORKSPACE_ROUTINES } from "./routines";
import { cn, Eyebrow, IconButton, SearchField, ListRow, Popover, Button } from "./ui";
import { LiveSignal, Signal } from "./signal";
import { useArtifactsQuery, kindsOf, KINDS, on, enc, Kind, useArtifacts, Item, ofTrigger, TRIGGER_KINDS, startedBy, NEW_TITLES, dayOf, RECENT_MIN, justMade, specOf, GROUPS, short, TASK_ACTIVE_MS } from "./artifacts";
import { kept } from "./storage";
import { t, tn, tr } from "./i18n";

/** What the filter's kinds say, in whole sentences: by kind, and by the place the list is of. */
type Where = "project" | "agent" | "workspace";
interface KindText {
  /** While nothing is loaded: "show only chats". */
  only: string;
  /** The row's name for a screen reader. */
  onlyLabel: string;
  /** The filter's button, filtered to it. */
  showing: string;
  /** A trigger's row while what it started goes on: one of them, many. */
  startedIt?: string;
  startedThem?: string;
  /** None yet: `plus` is what its + says. */
  empty: Record<Where, (plus: string) => string>;
  /** How many there are, and what a press does. */
  count: Record<Where, (n: number, pressed: boolean) => string>;
}
const KIND_TEXT: Record<Kind, KindText> = {
  chats: {
    only: t("Show only chats"),
    onlyLabel: t("Show only chats"),
    showing: t("Showing only chats — pick another kind, or everything"),
    empty: {
      project: (plus) => t("No chats in this project yet. Press + ({plus}) to add the first.", { plus }),
      agent: (plus) => t("No chats with this agent yet. Press + ({plus}) to add the first.", { plus }),
      workspace: (plus) => t("No chats in this workspace yet. Press + ({plus}) to add the first.", { plus }),
    },
    count: {
      project: (n, pressed) => (pressed ? tn(n, "Showing only the {n} chat in this project — click to show everything", "Showing only the {n} chats in this project — click to show everything") : tn(n, "{n} chat in this project — click to show only it", "{n} chats in this project — click to show only them")),
      agent: (n, pressed) => (pressed ? tn(n, "Showing only the {n} chat with this agent — click to show everything", "Showing only the {n} chats with this agent — click to show everything") : tn(n, "{n} chat with this agent — click to show only it", "{n} chats with this agent — click to show only them")),
      workspace: (n, pressed) => (pressed ? tn(n, "Showing only the {n} chat in this workspace — click to show everything", "Showing only the {n} chats in this workspace — click to show everything") : tn(n, "{n} chat in this workspace — click to show only it", "{n} chats in this workspace — click to show only them")),
    },
  },
  routines: {
    only: t("Show only routines"),
    onlyLabel: t("Show only routines"),
    showing: t("Showing only routines — pick another kind, or everything"),
    startedIt: t("show it and the routines in the list"),
    startedThem: t("show them and the routines in the list"),
    empty: {
      project: (plus) => t("No routines in this project yet. Press + ({plus}) to add the first.", { plus }),
      agent: (plus) => t("No routines with this agent yet. Press + ({plus}) to add the first.", { plus }),
      workspace: (plus) => t("No routines in this workspace yet. Press + ({plus}) to add the first.", { plus }),
    },
    count: {
      project: (n, pressed) => (pressed ? tn(n, "Showing only the {n} routine in this project — click to show everything", "Showing only the {n} routines in this project — click to show everything") : tn(n, "{n} routine in this project — click to show only it", "{n} routines in this project — click to show only them")),
      agent: (n, pressed) => (pressed ? tn(n, "Showing only the {n} routine with this agent — click to show everything", "Showing only the {n} routines with this agent — click to show everything") : tn(n, "{n} routine with this agent — click to show only it", "{n} routines with this agent — click to show only them")),
      workspace: (n, pressed) => (pressed ? tn(n, "Showing only the {n} routine in this workspace — click to show everything", "Showing only the {n} routines in this workspace — click to show everything") : tn(n, "{n} routine in this workspace — click to show only it", "{n} routines in this workspace — click to show only them")),
    },
  },
  skills: {
    only: t("Show only skills"),
    onlyLabel: t("Show only skills"),
    showing: t("Showing only skills — pick another kind, or everything"),
    startedIt: t("show it and the skills in the list"),
    startedThem: t("show them and the skills in the list"),
    empty: {
      project: (plus) => t("No skills in this project yet. Press + ({plus}) to add the first.", { plus }),
      agent: (plus) => t("No skills with this agent yet. Press + ({plus}) to add the first.", { plus }),
      workspace: (plus) => t("No skills in this workspace yet. Press + ({plus}) to add the first.", { plus }),
    },
    count: {
      project: (n, pressed) => (pressed ? tn(n, "Showing only the {n} skill in this project — click to show everything", "Showing only the {n} skills in this project — click to show everything") : tn(n, "{n} skill in this project — click to show only it", "{n} skills in this project — click to show only them")),
      agent: (n, pressed) => (pressed ? tn(n, "Showing only the {n} skill with this agent — click to show everything", "Showing only the {n} skills with this agent — click to show everything") : tn(n, "{n} skill with this agent — click to show only it", "{n} skills with this agent — click to show only them")),
      workspace: (n, pressed) => (pressed ? tn(n, "Showing only the {n} skill in this workspace — click to show everything", "Showing only the {n} skills in this workspace — click to show everything") : tn(n, "{n} skill in this workspace — click to show only it", "{n} skills in this workspace — click to show only them")),
    },
  },
  workflows: {
    only: t("Show only workflows"),
    onlyLabel: t("Show only workflows"),
    showing: t("Showing only workflows — pick another kind, or everything"),
    startedIt: t("show it and the workflows in the list"),
    startedThem: t("show them and the workflows in the list"),
    empty: {
      project: (plus) => t("No workflows in this project yet. Press + ({plus}) to add the first.", { plus }),
      agent: (plus) => t("No workflows with this agent yet. Press + ({plus}) to add the first.", { plus }),
      workspace: (plus) => t("No workflows in this workspace yet. Press + ({plus}) to add the first.", { plus }),
    },
    count: {
      project: (n, pressed) => (pressed ? tn(n, "Showing only the {n} workflow in this project — click to show everything", "Showing only the {n} workflows in this project — click to show everything") : tn(n, "{n} workflow in this project — click to show only it", "{n} workflows in this project — click to show only them")),
      agent: (n, pressed) => (pressed ? tn(n, "Showing only the {n} workflow with this agent — click to show everything", "Showing only the {n} workflows with this agent — click to show everything") : tn(n, "{n} workflow with this agent — click to show only it", "{n} workflows with this agent — click to show only them")),
      workspace: (n, pressed) => (pressed ? tn(n, "Showing only the {n} workflow in this workspace — click to show everything", "Showing only the {n} workflows in this workspace — click to show everything") : tn(n, "{n} workflow in this workspace — click to show only it", "{n} workflows in this workspace — click to show only them")),
    },
  },
  runs: {
    only: t("Show only workflow runs"),
    onlyLabel: t("Show only workflow runs"),
    showing: t("Showing only workflow runs — pick another kind, or everything"),
    empty: {
      project: (plus) => t("No workflow runs in this project yet. Press + ({plus}) to add the first.", { plus }),
      agent: (plus) => t("No workflow runs with this agent yet. Press + ({plus}) to add the first.", { plus }),
      workspace: (plus) => t("No workflow runs in this workspace yet. Press + ({plus}) to add the first.", { plus }),
    },
    count: {
      project: (n, pressed) => (pressed ? tn(n, "Showing only the {n} workflow run in this project — click to show everything", "Showing only the {n} workflow runs in this project — click to show everything") : tn(n, "{n} workflow run in this project — click to show only it", "{n} workflow runs in this project — click to show only them")),
      agent: (n, pressed) => (pressed ? tn(n, "Showing only the {n} workflow run with this agent — click to show everything", "Showing only the {n} workflow runs with this agent — click to show everything") : tn(n, "{n} workflow run with this agent — click to show only it", "{n} workflow runs with this agent — click to show only them")),
      workspace: (n, pressed) => (pressed ? tn(n, "Showing only the {n} workflow run in this workspace — click to show everything", "Showing only the {n} workflow runs in this workspace — click to show everything") : tn(n, "{n} workflow run in this workspace — click to show only it", "{n} workflow runs in this workspace — click to show only them")),
    },
  },
  boards: {
    only: t("Show only boards"),
    onlyLabel: t("Show only boards"),
    showing: t("Showing only boards — pick another kind, or everything"),
    empty: {
      project: (plus) => t("No boards in this project yet. Press + ({plus}) to add the first.", { plus }),
      agent: (plus) => t("No boards with this agent yet. Press + ({plus}) to add the first.", { plus }),
      workspace: (plus) => t("No boards in this workspace yet. Press + ({plus}) to add the first.", { plus }),
    },
    count: {
      project: (n, pressed) => (pressed ? tn(n, "Showing only the {n} board in this project — click to show everything", "Showing only the {n} boards in this project — click to show everything") : tn(n, "{n} board in this project — click to show only it", "{n} boards in this project — click to show only them")),
      agent: (n, pressed) => (pressed ? tn(n, "Showing only the {n} board with this agent — click to show everything", "Showing only the {n} boards with this agent — click to show everything") : tn(n, "{n} board with this agent — click to show only it", "{n} boards with this agent — click to show only them")),
      workspace: (n, pressed) => (pressed ? tn(n, "Showing only the {n} board in this workspace — click to show everything", "Showing only the {n} boards in this workspace — click to show everything") : tn(n, "{n} board in this workspace — click to show only it", "{n} boards in this workspace — click to show only them")),
    },
  },
  tasks: {
    only: t("Show only tasks"),
    onlyLabel: t("Show only tasks"),
    showing: t("Showing only tasks — pick another kind, or everything"),
    empty: {
      project: (plus) => t("No tasks in this project yet. Press + ({plus}) to add the first.", { plus }),
      agent: (plus) => t("No tasks with this agent yet. Press + ({plus}) to add the first.", { plus }),
      workspace: (plus) => t("No tasks in this workspace yet. Press + ({plus}) to add the first.", { plus }),
    },
    count: {
      project: (n, pressed) => (pressed ? tn(n, "Showing only the {n} task in this project — click to show everything", "Showing only the {n} tasks in this project — click to show everything") : tn(n, "{n} task in this project — click to show only it", "{n} tasks in this project — click to show only them")),
      agent: (n, pressed) => (pressed ? tn(n, "Showing only the {n} task with this agent — click to show everything", "Showing only the {n} tasks with this agent — click to show everything") : tn(n, "{n} task with this agent — click to show only it", "{n} tasks with this agent — click to show only them")),
      workspace: (n, pressed) => (pressed ? tn(n, "Showing only the {n} task in this workspace — click to show everything", "Showing only the {n} tasks in this workspace — click to show everything") : tn(n, "{n} task in this workspace — click to show only it", "{n} tasks in this workspace — click to show only them")),
    },
  },
  presentations: {
    only: t("Show only presentations"),
    onlyLabel: t("Show only presentations"),
    showing: t("Showing only presentations — pick another kind, or everything"),
    empty: {
      project: (plus) => t("No presentations in this project yet. Press + ({plus}) to add the first.", { plus }),
      agent: (plus) => t("No presentations with this agent yet. Press + ({plus}) to add the first.", { plus }),
      workspace: (plus) => t("No presentations in this workspace yet. Press + ({plus}) to add the first.", { plus }),
    },
    count: {
      project: (n, pressed) => (pressed ? tn(n, "Showing only the {n} presentation in this project — click to show everything", "Showing only the {n} presentations in this project — click to show everything") : tn(n, "{n} presentation in this project — click to show only it", "{n} presentations in this project — click to show only them")),
      agent: (n, pressed) => (pressed ? tn(n, "Showing only the {n} presentation with this agent — click to show everything", "Showing only the {n} presentations with this agent — click to show everything") : tn(n, "{n} presentation with this agent — click to show only it", "{n} presentations with this agent — click to show only them")),
      workspace: (n, pressed) => (pressed ? tn(n, "Showing only the {n} presentation in this workspace — click to show everything", "Showing only the {n} presentations in this workspace — click to show everything") : tn(n, "{n} presentation in this workspace — click to show only it", "{n} presentations in this workspace — click to show only them")),
    },
  },
  whiteboards: {
    only: t("Show only whiteboards"),
    onlyLabel: t("Show only whiteboards"),
    showing: t("Showing only whiteboards — pick another kind, or everything"),
    empty: {
      project: (plus) => t("No whiteboards in this project yet. Press + ({plus}) to add the first.", { plus }),
      agent: (plus) => t("No whiteboards with this agent yet. Press + ({plus}) to add the first.", { plus }),
      workspace: (plus) => t("No whiteboards in this workspace yet. Press + ({plus}) to add the first.", { plus }),
    },
    count: {
      project: (n, pressed) => (pressed ? tn(n, "Showing only the {n} whiteboard in this project — click to show everything", "Showing only the {n} whiteboards in this project — click to show everything") : tn(n, "{n} whiteboard in this project — click to show only it", "{n} whiteboards in this project — click to show only them")),
      agent: (n, pressed) => (pressed ? tn(n, "Showing only the {n} whiteboard with this agent — click to show everything", "Showing only the {n} whiteboards with this agent — click to show everything") : tn(n, "{n} whiteboard with this agent — click to show only it", "{n} whiteboards with this agent — click to show only them")),
      workspace: (n, pressed) => (pressed ? tn(n, "Showing only the {n} whiteboard in this workspace — click to show everything", "Showing only the {n} whiteboards in this workspace — click to show everything") : tn(n, "{n} whiteboard in this workspace — click to show only it", "{n} whiteboards in this workspace — click to show only them")),
    },
  },
  vibeables: {
    only: t("Show only apps"),
    onlyLabel: t("Show only apps"),
    showing: t("Showing only apps — pick another kind, or everything"),
    empty: {
      project: (plus) => t("No apps in this project yet. Press + ({plus}) to add the first.", { plus }),
      agent: (plus) => t("No apps with this agent yet. Press + ({plus}) to add the first.", { plus }),
      workspace: (plus) => t("No apps in this workspace yet. Press + ({plus}) to add the first.", { plus }),
    },
    count: {
      project: (n, pressed) => (pressed ? tn(n, "Showing only the {n} app in this project — click to show everything", "Showing only the {n} apps in this project — click to show everything") : tn(n, "{n} app in this project — click to show only it", "{n} apps in this project — click to show only them")),
      agent: (n, pressed) => (pressed ? tn(n, "Showing only the {n} app with this agent — click to show everything", "Showing only the {n} apps with this agent — click to show everything") : tn(n, "{n} app with this agent — click to show only it", "{n} apps with this agent — click to show only them")),
      workspace: (n, pressed) => (pressed ? tn(n, "Showing only the {n} app in this workspace — click to show everything", "Showing only the {n} apps in this workspace — click to show everything") : tn(n, "{n} app in this workspace — click to show only it", "{n} apps in this workspace — click to show only them")),
    },
  },
  knowledge: {
    only: t("Show only knowledge bundles"),
    onlyLabel: t("Show only knowledge"),
    showing: t("Showing only knowledge — pick another kind, or everything"),
    empty: {
      project: (plus) => t("No knowledge bundles in this project yet. Press + ({plus}) to add the first.", { plus }),
      agent: (plus) => t("No knowledge bundles with this agent yet. Press + ({plus}) to add the first.", { plus }),
      workspace: (plus) => t("No knowledge bundles in this workspace yet. Press + ({plus}) to add the first.", { plus }),
    },
    count: {
      project: (n, pressed) => (pressed ? tn(n, "Showing only the {n} knowledge bundle in this project — click to show everything", "Showing only the {n} knowledge bundles in this project — click to show everything") : tn(n, "{n} knowledge bundle in this project — click to show only it", "{n} knowledge bundles in this project — click to show only them")),
      agent: (n, pressed) => (pressed ? tn(n, "Showing only the {n} knowledge bundle with this agent — click to show everything", "Showing only the {n} knowledge bundles with this agent — click to show everything") : tn(n, "{n} knowledge bundle with this agent — click to show only it", "{n} knowledge bundles with this agent — click to show only them")),
      workspace: (n, pressed) => (pressed ? tn(n, "Showing only the {n} knowledge bundle in this workspace — click to show everything", "Showing only the {n} knowledge bundles in this workspace — click to show everything") : tn(n, "{n} knowledge bundle in this workspace — click to show only it", "{n} knowledge bundles in this workspace — click to show only them")),
    },
  },
  repos: {
    only: t("Show only repos"),
    onlyLabel: t("Show only repos"),
    showing: t("Showing only repos — pick another kind, or everything"),
    empty: {
      project: (plus) => t("No repos in this project yet. Press + ({plus}) to add the first.", { plus }),
      agent: (plus) => t("No repos with this agent yet. Press + ({plus}) to add the first.", { plus }),
      workspace: (plus) => t("No repos in this workspace yet. Press + ({plus}) to add the first.", { plus }),
    },
    count: {
      project: (n, pressed) => (pressed ? tn(n, "Showing only the {n} repository in this project — click to show everything", "Showing only the {n} repos in this project — click to show everything") : tn(n, "{n} repository in this project — click to show only it", "{n} repos in this project — click to show only them")),
      agent: (n, pressed) => (pressed ? tn(n, "Showing only the {n} repository with this agent — click to show everything", "Showing only the {n} repos with this agent — click to show everything") : tn(n, "{n} repository with this agent — click to show only it", "{n} repos with this agent — click to show only them")),
      workspace: (n, pressed) => (pressed ? tn(n, "Showing only the {n} repository in this workspace — click to show everything", "Showing only the {n} repos in this workspace — click to show everything") : tn(n, "{n} repository in this workspace — click to show only it", "{n} repos in this workspace — click to show only them")),
    },
  },
  contacts: {
    only: t("Show only contacts"),
    onlyLabel: t("Show only contacts"),
    showing: t("Showing only contacts — pick another kind, or everything"),
    empty: {
      project: (plus) => t("No contacts in this project yet. Press + ({plus}) to add the first.", { plus }),
      agent: (plus) => t("No contacts with this agent yet. Press + ({plus}) to add the first.", { plus }),
      workspace: (plus) => t("No contacts in this workspace yet. Press + ({plus}) to add the first.", { plus }),
    },
    count: {
      project: (n, pressed) => (pressed ? tn(n, "Showing only the {n} contact in this project — click to show everything", "Showing only the {n} contacts in this project — click to show everything") : tn(n, "{n} contact in this project — click to show only it", "{n} contacts in this project — click to show only them")),
      agent: (n, pressed) => (pressed ? tn(n, "Showing only the {n} contact with this agent — click to show everything", "Showing only the {n} contacts with this agent — click to show everything") : tn(n, "{n} contact with this agent — click to show only it", "{n} contacts with this agent — click to show only them")),
      workspace: (n, pressed) => (pressed ? tn(n, "Showing only the {n} contact in this workspace — click to show everything", "Showing only the {n} contacts in this workspace — click to show everything") : tn(n, "{n} contact in this workspace — click to show only it", "{n} contacts in this workspace — click to show only them")),
    },
  },
  places: {
    only: t("Show only places"),
    onlyLabel: t("Show only places"),
    showing: t("Showing only places — pick another kind, or everything"),
    empty: {
      project: (plus) => t("No places in this project yet. Press + ({plus}) to add the first.", { plus }),
      agent: (plus) => t("No places with this agent yet. Press + ({plus}) to add the first.", { plus }),
      workspace: (plus) => t("No places in this workspace yet. Press + ({plus}) to add the first.", { plus }),
    },
    count: {
      project: (n, pressed) => (pressed ? tn(n, "Showing only the {n} place in this project — click to show everything", "Showing only the {n} places in this project — click to show everything") : tn(n, "{n} place in this project — click to show only it", "{n} places in this project — click to show only them")),
      agent: (n, pressed) => (pressed ? tn(n, "Showing only the {n} place with this agent — click to show everything", "Showing only the {n} places with this agent — click to show everything") : tn(n, "{n} place with this agent — click to show only it", "{n} places with this agent — click to show only them")),
      workspace: (n, pressed) => (pressed ? tn(n, "Showing only the {n} place in this workspace — click to show everything", "Showing only the {n} places in this workspace — click to show everything") : tn(n, "{n} place in this workspace — click to show only it", "{n} places in this workspace — click to show only them")),
    },
  },
  events: {
    only: t("Show only events"),
    onlyLabel: t("Show only events"),
    showing: t("Showing only events — pick another kind, or everything"),
    empty: {
      project: (plus) => t("No events in this project yet. Press + ({plus}) to add the first.", { plus }),
      agent: (plus) => t("No events with this agent yet. Press + ({plus}) to add the first.", { plus }),
      workspace: (plus) => t("No events in this workspace yet. Press + ({plus}) to add the first.", { plus }),
    },
    count: {
      project: (n, pressed) => (pressed ? tn(n, "Showing only the {n} event in this project — click to show everything", "Showing only the {n} events in this project — click to show everything") : tn(n, "{n} event in this project — click to show only it", "{n} events in this project — click to show only them")),
      agent: (n, pressed) => (pressed ? tn(n, "Showing only the {n} event with this agent — click to show everything", "Showing only the {n} events with this agent — click to show everything") : tn(n, "{n} event with this agent — click to show only it", "{n} events with this agent — click to show only them")),
      workspace: (n, pressed) => (pressed ? tn(n, "Showing only the {n} event in this workspace — click to show everything", "Showing only the {n} events in this workspace — click to show everything") : tn(n, "{n} event in this workspace — click to show only it", "{n} events in this workspace — click to show only them")),
    },
  },
};

/** What is under the list where it ends. */
const OLDER = "list-older mt-2 self-start";

/** The list's dividers, by `dayOf`. */
export const DAY: Record<ReturnType<typeof dayOf>, string> = { Now: t("Now"), Recent: t("Recent"), Today: t("Today"), Yesterday: t("Yesterday"), "This week": t("This week"), Older: t("Older") };

/**
 * The second column: everything in the place you are in, in one stream. A chat row opens the conversation; any
 * other row opens the thing on its own page, with its chat beside it (focus-page.tsx). With a chat open, a row's
 * pin links the thing to that chat and opens it from there. Filtered to the contacts, the places or the events, a
 * row picks the entry in their view (artifact-preview.tsx).
 * The tiles above are the filter and each has a + to make a new one.
 * Unfiltered, the boards lead the list, above the stream: each board that has tasks somebody worked on in the last
 * hours (`TASK_ACTIVE_MS`) and are not finished, with those tasks under it, indented — the five that are most at
 * hand, the rest a line that leads to the board; a press on its fold puts them away. A board whose tasks all rest
 * or are done is not listed, nor are they: they are a filter away, and on the board (Lukas, 2026-12-19).
 */
export function ArtifactsList() {
  const features = useFeatures();
  const { kind: filter, open, place: at0, project: only, state, href: artifactsHref } = useArtifactsQuery();
  /**
   * The list is the workspace's wherever you are (Lukas, 2026-12-17): going to a project or an agent, or opening
   * one of their chats, does not narrow it — the rows of the place you are in (`ctx`) are marked instead, and the
   * line above the list narrows it to them when asked. That stays only while you are in that place. A workflow
   * that is open (or one of its runs) is such a context too, and comes first: its runs are marked.
   */
  const placeCtx = at0.kind === "workspace" ? undefined : at0;
  const placeKey = placeCtx ? `${placeCtx.kind}:${placeCtx.slug}` : "";
  const [narrowedTo, setNarrowedTo] = useState<string>("");
  const place: Place = placeCtx && narrowedTo === placeKey ? placeCtx : { kind: "workspace" };
  const scope = kindsOf(place);
  // The filter's kinds: every kind the place can hold.
  const kinds = KINDS.filter((k) => on(features, k.id) && (!scope || scope.has(k.id)));
  // In a project the + makes the thing in the project where there is a way to; the rest lead where they do on Home.
  const at = only ? `/projects/${enc(only)}` : "";
  const newHref = (k: (typeof KINDS)[number]): string => {
    if (k.id === "chats") return placeNewChat(at0);
    if (!only) return k.newHref;
    if (k.id === "boards" || k.id === "presentations" || k.id === "whiteboards") return `${at}/${k.id}/new`;
    if (k.id === "routines") return k.newHref;
    if (k.id === "runs") return artifactsHref({ kind: "workflows" });
    if (k.id === "tasks") return artifactsHref({ kind: "boards" });
    return k.newHref;
  };
  // Filtering keeps the pick only when it is of the kind filtered to.
  const setFilter = (kind: Kind | "all") => navigate(artifactsHref({ kind, open: open?.startsWith(`${kind}:`) ? open : undefined }), { replace: true });
  const [q, setQ] = useState("");
  const [searching, setSearching] = useState(false);
  const [adding, setAdding] = useState<NewKind | null>(null);
  const openHere = useOpenStarted();
  const { items: placeItems, all, loading: none, projectTitle } = useArtifacts(place);
  // A thing or a board is up: its row is the one that is current, wherever the columns wait.
  const hashPath = useHashPath();
  const up = thingOn(hashPath);
  // The workflow that is open — itself, or one of its runs — or the routine (its runs are chats): the sidebar's Workflows or Routines button is lit for it too (rail.tsx).
  const openKey = up ?? open;
  const wf =
    openKey?.startsWith("workflows:") || (openKey?.startsWith("routines:") && openKey !== `routines:${WORKSPACE_ROUTINES}:${NEW_ROUTINE}`)
      ? openKey
      : openKey?.startsWith("runs:")
        ? all.find((i) => i.key === openKey)?.parent
        : undefined;
  const isRoutine = !!wf?.startsWith("routines:");
  const ctx: { kind: "project" | "agent"; slug: string } | { kind: "workflow"; key: string } | undefined = wf ? { kind: "workflow", key: wf } : placeCtx;
  const ctxKey = wf ?? placeKey;
  // Leaving the context lets go of it: back in it, the list is whole again.
  useEffect(() => setNarrowedTo((n) => (n === ctxKey ? n : "")), [ctxKey]);
  const narrowed = !!ctx && narrowedTo === ctxKey;
  // Narrowed to a workflow: it and its runs, every one of them (not folded into the newest).
  const items = narrowed && wf ? placeItems.filter((i) => i.key === wf || i.parent === wf) : placeItems;
  // The context: its rows are marked (not while the list is narrowed to it: then every row is), and the line above the list names it.
  const agentsList = useApi("agents.list", {}, { interval: 30_000 })?.agents;
  const ctxName = !ctx ? undefined : ctx.kind === "workflow" ? (all.find((i) => i.key === ctx.key)?.title ?? ctx.key.split(":").pop()) : ctx.kind === "project" ? (projectTitle(ctx.slug) ?? ctx.slug) : (agentsList?.find((a) => a.slug === ctx.slug)?.name ?? ctx.slug);
  // Its mark: a project has the folder everywhere, an agent its emoji.
  const ctxIcon = !ctx ? undefined : ctx.kind === "agent" ? (agentsList?.find((a) => a.slug === ctx.slug)?.emoji || "🤖") : <Icon name={ctx.kind === "project" ? "folder" : isRoutine ? "schedule" : "account_tree"} className="ms-sm" />;
  // The line above the list, pressed and not: what it shows, by the context.
  const ctxSays = (pressed: boolean): string => {
    const name = ctxName ?? "";
    if (!ctx) return "";
    if (ctx.kind === "workflow" && isRoutine) return pressed ? t("Showing only what is of the routine {name} — click to show everything", { name }) : t("What is of the routine {name} is marked — click to show only it", { name });
    if (ctx.kind === "workflow") return pressed ? t("Showing only what is of the workflow {name} — click to show everything", { name }) : t("What is of the workflow {name} is marked — click to show only it", { name });
    if (ctx.kind === "project") return pressed ? t("Showing only what is in the project {name} — click to show everything", { name }) : t("What is in the project {name} is marked — click to show only it", { name });
    return pressed ? t("Showing only what is with the agent {name} — click to show everything", { name }) : t("What is with the agent {name} is marked — click to show only it", { name });
  };
  const inCtx = (i: Item): boolean =>
    !!ctx && !narrowed && (ctx.kind === "workflow" ? i.key === ctx.key || i.parent === ctx.key : ctx.kind === "project" ? i.project === ctx.slug : i.owner === `agent:${ctx.slug}`);

  const needle = q.trim().toLowerCase();
  // Unfiltered, the list shows the work, and a board among it (one click to its columns: Lukas, 2026-12-10). The
  // triggers are a filter away; a trace (`Item.parent`) that is going on keeps
  // its row; of what a trigger started the newest has the row (items are newest first) and stands for the earlier
  // ones; a thing's traces (a task's chats) are folded into the thing.
  const folding = filter === "all" && !needle && !(narrowed && wf);
  const keys = new Set(items.map((i) => i.key));
  const newest = new Map<string, string>();
  for (const i of items) if (i.parent && ofTrigger(i.parent) && !newest.has(i.parent)) newest.set(i.parent, i.key);
  /** The row that stands for a folded trace: the newest of its trigger, or its thing. */
  const standsFor = (i: Item): string | undefined => (!i.parent ? undefined : ofTrigger(i.parent) ? newest.get(i.parent) : keys.has(i.parent) ? i.parent : undefined);
  const folded = (i: Item): boolean => folding && (TRIGGER_KINDS.includes(i.kind) || (!i.live && !!standsFor(i) && standsFor(i) !== i.key));
  // Filtered to a trigger kind, the list leads with what those triggers started that is going on
  // right now — a workflow's run, a routine's chat, a chat that runs a skill: the row's signal is lit by them, and a list of definitions only
  // did not say which one, nor lead to it (Lukas, 2026-12-13: "I see all workflows, but not actually the runs").
  // A run that is open stays listed when it ends: a row does not vanish under the reader. (Not a chat: a routine's
  // row opens with the chat that ran it last, which is no news.)
  const started = (i: Item): boolean => filter !== "all" && TRIGGER_KINDS.includes(filter) && startedBy(i, filter) && (!!i.live || (i.kind !== "chats" && openKey === i.key));
  // Unfiltered, the boards and their tasks are not rows of the stream: they are above it (`groups`).
  const grouping = folding;
  // Your pinned chats stand above it too, the newest pin first — a chat's traces fold away, a pinned one does not.
  const pinned = !needle && (filter === "all" || filter === "chats") ? items.filter((i) => i.pinnedAt).sort((a, b) => b.pinnedAt!.localeCompare(a.pinnedAt!)) : [];
  const shown = items.filter(
    (i) => !pinned.includes(i) && (filter === "all" || i.kind === filter || started(i)) && (!needle || `${i.no ?? ""} ${i.title} ${projectTitle(i.project) ?? ""}`.toLowerCase().includes(needle)) && !folded(i) && !(grouping && (i.kind === "boards" || i.kind === "tasks")),
  );
  const loading = kinds.length > 0 && none;
  // What is going on right now leads the stream: what waits for you first, then what is working.
  const rank = (i: Item) => (i.live === "waiting" ? 0 : i.live === "working" ? 1 : 2);
  const ranked = [...shown].sort((a, b) => rank(a) - rank(b));
  // Filtered to tasks, the list is the boards one after another (the one that changed last first), each under its name, which leads to its columns.
  const byBoard = filter === "tasks" && !needle;
  const boardOrder = [...new Set(ranked.map((i) => i.board?.key ?? ""))];
  const stream = byBoard ? [...ranked].sort((a, b) => boardOrder.indexOf(a.board?.key ?? "") - boardOrder.indexOf(b.board?.key ?? "")) : ranked;
  const [older, setOlder] = useState(false);
  // How many of each kind the place holds: a kind it has none of is still in the filter (the menu is the same in every
  // place of a sort, and its + is how the first one is made), greyed, and says on hover that there is none and how to add one.
  const countOf = new Map<Kind, number>();
  for (const i of items) countOf.set(i.kind, (countOf.get(i.kind) ?? 0) + 1);
  const where: Where = place.kind === "project" ? "project" : place.kind === "agent" ? "agent" : "workspace";
  const plusOf = (k: (typeof KINDS)[number]) => (NEW_KINDS.has(k.id) ? NEW_TITLES[k.id] : k.newTitle) ?? (k.id === "presentations" ? t("New presentation") : k.add);
  const kindTitle = (k: (typeof KINDS)[number], pressed: boolean): string => {
    const n = countOf.get(k.id) ?? 0;
    if (none) return pressed ? t("Show everything") : KIND_TEXT[k.id].only;
    if (n === 0) return KIND_TEXT[k.id].empty[where](plusOf(k));
    return KIND_TEXT[k.id].count[where](n, pressed);
  };
  // A chat that lives in another place opens there, and the list stays where it is, with its filter.
  // The chat that is on screen: a thing can be linked to it.
  const chatHere = up ? undefined : state.chatId;
  const here = chatHere ? all.find((i) => i.key === `chats:${chatHere}`)?.chat : undefined;
  const rowHref = (i: Item): string =>
    i.kind === "chats" && i.href
      ? artifactsHref({ kind: filter, path: i.href })
      : isEntityKind(i.kind) && filter === i.kind
        ? artifactsHref({ kind: filter, open: i.key, path: placeHome(at0) })
        : thingHref(i.key);
  const open1 = (i: Item): boolean => (up ? i.key === up : i.kind === "chats" ? state.chatId === i.key.slice("chats:".length) : open === i.key);
  // What is open may be a trace folded into its thing: then the thing's row is the one that is current.
  const openItem = items.find(open1);
  const openIn = openItem && folded(openItem) ? standsFor(openItem) : undefined;
  const current = (i: Item): boolean => open1(i) || i.key === openIn;
  // The boards above the stream. A task is there while it is at hand: it is not finished, and something goes on in
  // it, it was made or it changed in the last hours (its chats count: a task is as recent as the newest of them) —
  // or it is the one open: a row does not vanish under the reader. What needs you first, then what is worked on,
  // then the newest; of many, the first few, the open one among them (`all` counts every one at hand).
  const [boardFolds, foldBoard] = useBoardFolds();
  const atHand = (i: Item): boolean => current(i) || (!i.done && (!!i.signal || justMade.has(i.key) || (!!i.updatedAt && Date.now() - new Date(i.updatedAt).getTime() < TASK_ACTIVE_MS)));
  const urgency = (i: Item) => (i.signal === "waiting" ? 0 : i.signal ? 1 : 2);
  const groups: { head: Item; tasks: Item[]; all: number; folded: boolean }[] = [];
  if (grouping) {
    const byHead = new Map<string, (typeof groups)[number]>();
    const group = (head: Item) => {
      let g = byHead.get(head.key);
      if (!g) byHead.set(head.key, (g = { head, tasks: [], all: 0, folded: !!boardFolds[head.key] })), groups.push(g);
      return g;
    };
    const boardRow = new Map(items.filter((i) => i.kind === "boards").map((i) => [i.key, i]));
    const tasks = items.filter((i) => i.kind === "tasks" && i.board && atHand(i));
    for (const tk of [...tasks].sort((a, b) => urgency(a) - urgency(b))) {
      const key = `boards:${tk.board!.key}`;
      // A board the list does not hold (it is not loaded yet) still heads its tasks, by what they say of it.
      group(boardRow.get(key) ?? { key, kind: "boards", title: tk.board!.title, href: tk.board!.href, project: tk.project }).tasks.push(tk);
    }
    // A board that is open and has nothing at hand is listed by itself.
    for (const b of boardRow.values()) if (open1(b) || justMade.has(b.key)) group(b);
    for (const g of groups) {
      g.all = g.tasks.length;
      const opened = g.tasks.find(current);
      g.tasks = g.tasks.slice(0, BOARD_TASKS_MAX);
      if (opened && !g.tasks.includes(opened)) g.tasks[BOARD_TASKS_MAX - 1] = opened;
    }
  }
  // Unfiltered, the list ends after yesterday (but not before a dozen rows): most visits are about the last day or two. The rest is on the activity page, one press away (Lukas, 2026-12-22); narrowed to a place, the list opens up instead. What is open keeps its row, however old.
  const firstOld = folding && !older ? stream.findIndex((i) => dayOf(i) === "This week" || dayOf(i) === "Older") : -1;
  const cut = firstOld < 0 ? stream.length : Math.max(firstOld, RECENT_MIN);
  const visible = stream.filter((i, n) => n < cut || current(i));
  const hidden = stream.length - visible.length;

  /**
   * One row: what it is (the glyph), its name, and when — or, while something is going on, what. `under` is a task
   * under its board, indented; `board` is a board that heads its tasks, with the fold that puts them away.
   */
  const row = (i: Item, o: { under?: boolean; board?: (typeof groups)[number] } = {}) => {
    const k = specOf(i.kind);
    const project = projectTitle(i.project);
    const g = o.board;
    const away = g?.folded ? g.tasks : [];
    // Folded away, the board says what goes on in its tasks, and is the row that is current when one of them is open.
    const signal = i.signal ?? (away.some((x) => x.signal === "waiting") ? "waiting" : away.find((x) => x.signal)?.signal);
    const when = g ? undefined : i.live || i.when ? i.when : i.updatedAt ? short(i.updatedAt) : undefined;
    // What the glyph stands for, in words: the kind, whose it is, where it is filed, that it is broken.
    const marked = inCtx(i);
    const about = `${k.one}${i.sub ? ` · ${i.sub}` : ""}${project ? ` · ${project}` : ""}${marked && ctx?.kind === "agent" ? ` · ${ctxName}` : ""}${i.broken && i.kind !== "runs" ? ` · ${i.brokenWhy ?? (i.kind === "routines" ? t("last run failed") : t("unreadable"))}` : ""}`;
    const foldable = !!g && g.tasks.length > 0;
    // News is what waits to be read: not the chat you are in, nor one that is still at it.
    const fresh = !!i.unread && !i.live && !current(i);
    // Hovered, a row says more than fits on it, a line each: a task who has it and what was logged last, a board its tasks by column and how many of them are listed.
    const more = [...(i.hover ?? []), ...(g?.all ? [g.all > g.tasks.length ? t("{n} worked on in the last {h} hours, the {listed} most at hand listed", { n: g.all, h: TASK_ACTIVE_MS / 3_600_000, listed: g.tasks.length }) : t("{n} worked on in the last {h} hours", { n: g.all, h: TASK_ACTIVE_MS / 3_600_000 })] : [])];
    return (
      <div className={cn("group/row relative", o.under && "ml-4", foldable && "flex items-center gap-0.5")} data-context={marked ? "" : undefined} data-under={o.under ? "" : undefined}>
        {/* Of the project or agent you are in. */}
        {marked && <span aria-hidden className="pointer-events-none absolute top-1.5 bottom-1.5 -left-1.5 w-[3px] rounded-full bg-signal" />}
        <Link
          data-live={i.live}
          href={rowHref(i)}
          data-artifact={i.kind}
          data-key={i.key}
          aria-current={current(i) || away.some(current) ? "true" : undefined}
          title={[`${i.title} — ${about}`, ...more].join("\n")}
          className="artifact-row flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 py-1 text-fg no-underline hover:bg-surface-2 aria-[current=true]:bg-accent-soft aria-[current=true]:text-on-accent-soft"
        >
          {/*
            One line a row. The glyph is the thing's signal (`signal.tsx`): at rest it stands in the text's ink without
            a tile, red when the thing is broken; the dark tile is there only while something is going on in it (lit and
            moving), for the check or cross when that ends, and for the sweep when the thing was just made or changed —
            a chat and a run change with every step, their signal says what goes on instead. Whose it is and where it is
            filed are in the tooltip and read to a screen reader, not on the row: with them every row was two lines
            and the list a wall (Lukas, 2026-12-08).
          */}
          <LiveSignal
            calm
            glyph={i.kind}
            state={signal}
            progress={i.progress}
            failed={i.broken}
            tone={i.broken ? "bad" : undefined}
            rest="idle"
            changed={i.kind === "chats" || i.kind === "runs" || g ? undefined : i.updatedAt}
            fresh={justMade.has(i.key)}
            size={24}
            className="text-fg-2"
          />
          {/* task-no: the tests read a task's number by it. Small and before the title, as on the board's cards: it is how a task is named. */}
          {i.no && <span className="task-no -mr-0.5 flex-none font-mono text-2xs tabular-nums text-fg-2">{i.no}</span>}
          <span className={cn("min-w-0 truncate text-sm", !g && "flex-1", i.broken && "text-on-bad-soft", fresh && "font-semibold")}>{i.title}</span>
          {/* Every project's first board is named "Tasks": the board that heads its tasks says whose it is. */}
          {g && <span className="min-w-0 flex-1 truncate text-2xs text-fg-2">{project}</span>}
          <span className="sr-only"> {about}{i.plain && ` · ${i.when}`}{fresh && ` · ${t("new")}`} </span>
          {/* row-new: the tests read by it that a chat has something you have not seen. */}
          {fresh && <span aria-hidden className="row-new size-1.5 flex-none rounded-full bg-accent group-hover/row:hidden" />}
          {when && (
            // When it last changed is under the pointer: the dividers say it well enough (Lukas, 2026-12-22). What waits, went wrong or comes next stays, and a run's step; that something is at work the glyph shows by moving.
            <span className={cn("row-when flex-none text-2xs tabular-nums text-fg-2", i.live === "waiting" && "text-ask", (i.plain || !(i.live || i.signal || i.broken || (i.kind === "routines" && i.when))) && "hidden group-hover/row:inline group-focus-within/row:inline")} title={i.kind === "routines" ? (i.updatedAt ? t("Last run {at}", { at: i.updatedAt }) : t("Never ran")) : i.updatedAt}>
              {when}
              {i.since && <> <Elapsed since={i.since} /></>}
            </span>
          )}
          {/* How many it holds is only news while they are folded away. */}
          {g?.folded && g.all > 0 && <span className="section-count flex-none text-2xs tabular-nums text-fg-2">{g.all}</span>}
        </Link>
        {chatHere && here && i.kind !== "chats" && !thingsOf(here).includes(i.key) && (
          // row-link: the tests link a thing to the open chat by it.
          <button
            type="button"
            aria-label={t("Link {title} to the chat", { title: i.title })}
            title={t("Link to the chat that is open: one of the things it works on, kept with it")}
            className={cn(
              "row-link absolute top-1/2 grid size-7 -translate-y-1/2 cursor-pointer place-items-center rounded-full border border-line bg-surface p-0 text-fg-2 opacity-0 shadow-sm transition-opacity group-hover/row:opacity-100 hover:text-accent focus-visible:opacity-100 pointer-coarse:opacity-100",
              foldable ? "right-8" : "right-1",
            )}
            onClick={() => {
              void link(chatHere, i.key);
              navigate(thingHref(i.key, chatHere));
            }}
          >
            <Icon name="push_pin" className="text-[16px]" />
          </button>
        )}
        {i.kind === "chats" && (
          // row-pin: the tests pin a chat by it. Yours alone, on every device you use.
          <button
            type="button"
            aria-pressed={!!i.pinnedAt}
            aria-label={i.pinnedAt ? t("Unpin {title}", { title: i.title }) : t("Pin {title}", { title: i.title })}
            title={i.pinnedAt ? t("Take the pin off") : t("Pin it to the top of your list, here and on your phone")}
            className="row-pin absolute top-1/2 right-1 grid size-7 -translate-y-1/2 cursor-pointer place-items-center rounded-full border border-line bg-surface p-0 text-fg-2 opacity-0 shadow-sm transition-opacity group-hover/row:opacity-100 hover:text-accent focus-visible:opacity-100 aria-pressed:text-accent"
            onClick={() => void api.request("chats.pin", { id: i.key.slice("chats:".length), body: { pinned: !i.pinnedAt } }).catch(() => null)}
          >
            <Icon name="push_pin" className="text-[16px]" />
          </button>
        )}
        {foldable && (
          // board-fold: the tests put a board's tasks away by it.
          <button
            type="button"
            aria-expanded={!g.folded}
            aria-label={g.folded ? t("Show the tasks of {title}", { title: i.title }) : t("Fold {title}", { title: i.title })}
            title={g.folded ? (g.all === 1 ? t("Show the task of {title} that was worked on in the last hours", { title: i.title }) : t("Show the tasks of {title} that were worked on in the last hours", { title: i.title })) : t("Fold {title}: put its tasks away", { title: i.title })}
            className="board-fold grid size-7 flex-none cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 text-fg-2 hover:bg-surface-2 hover:text-fg"
            onClick={() => foldBoard(i.key, !g.folded)}
          >
            <Icon name="chevron_right" className={cn("ms-sm text-[15px] transition-transform", !g.folded && "rotate-90")} />
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="artifacts-list flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2.5 pt-2 pb-6">
      {adding && (
        <OpenHere.Provider value={openHere}>
          <NewThingModal kind={adding} project={only} onClose={() => setAdding(null)} onMade={(key) => (justMade.add(key), navigate(thingHref(key)))} />
        </OpenHere.Provider>
      )}

      {/*
        The filter: one labelled control. It reads what the list shows ("Everything", or the kind), and opens the
        kinds by name, each with how many the place holds — or, for a trigger, what it started that is going on
        ("1 running", "needs you") — and a + to make one. It was a strip of glyphs learnt by hovering here, and
        three rows of the rail besides.
      */}
      <div className="-mb-2 flex min-h-8 items-center gap-1 px-0.5">
        <Popover
          closeOnMove
          className="kinds-menu max-h-[min(70vh,640px)] w-[284px] overflow-y-auto"
          trigger={({ open: up, toggle }) => (
            // kind-filter: the tests open the kinds by it.
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={up}
              title={filter === "all" ? t("Showing everything — pick a kind to show only it") : KIND_TEXT[filter].showing}
              className={cn(
                "kind-filter flex min-w-0 cursor-pointer items-center gap-1.5 rounded-full border-0 py-1 pr-1.5 pl-1.5 font-[inherit] text-sm hover:bg-surface-2 aria-expanded:bg-surface-2",
                filter === "all" ? "bg-transparent text-fg-2" : "bg-accent-soft text-on-accent-soft hover:bg-accent-soft",
              )}
              onClick={toggle}
            >
              {filter === "all" ? <Icon name="filter_list" className="ms-sm" /> : <Signal glyph={filter} state="idle" bare tone="ink" size={18} />}
              <span className="min-w-0 truncate">{filter === "all" ? t("Everything") : specOf(filter).label}</span>
              {filter !== "all" && !none && <span className="text-2xs tabular-nums opacity-70">{countOf.get(filter) ?? 0}</span>}
              <Icon name="expand_more" className="ms-sm flex-none" />
            </button>
          )}
        >
          {(close) => (
            <section className="flex flex-col gap-0.5" aria-label={t("Kinds")}>
              <ListRow
                size="sm"
                leading={<Icon name="filter_list" className="ms-sm" />}
                title={t("Everything")}
                active={filter === "all"}
                innerProps={{ "aria-pressed": filter === "all" ? "true" : "false", title: t("Show everything") }}
                onClick={() => (setFilter("all"), close())}
              />
              {GROUPS.filter((g) => kinds.some((k) => k.group === g.id)).map((g) => (
                <div key={g.id} role="group" aria-label={g.label} className="flex flex-col gap-0.5">
                  <Eyebrow className="block px-2.5 pt-2 pb-0.5">{g.label}</Eyebrow>
                  {kinds.filter((k) => k.group === g.id).map((k) => {
                    const pressed = filter === k.id;
                    const rows = items.filter((i) => i.kind === k.id);
                    const empty = !none && rows.length === 0;
                    // A trigger says what it started that is going on right now instead of how many there are: a lit glyph beside a number did not say what it was lit by (Lukas, 2026-12-13).
                    const trigger = TRIGGER_KINDS.includes(k.id);
                    const going = trigger ? (rows.find((i) => i.signal === "waiting") ?? rows.find((i) => i.signal && i.signal !== "queued") ?? rows.find((i) => i.signal)) : undefined;
                    const begun = trigger ? items.filter((i) => i.live && startedBy(i, k.id)) : [];
                    const waits = going?.signal === "waiting" || begun.some((i) => i.live === "waiting");
                    const runs = going?.signal && going.signal !== "queued" ? Math.max(begun.length, 1) : begun.length;
                    const says = waits ? t("needs you") : runs ? t("{n} running", { n: runs }) : undefined;
                    // Named by the triggers that are going (a chat that runs a skill has a title of its own).
                    const lit = rows.filter((i) => i.signal && i.signal !== "queued");
                    const names = [...new Set((lit.length ? lit : begun).map((i) => i.title))].join(", ");
                    const title = says ? `${names}: ${says} — ${pressed ? t("show everything again") : ((begun.length > 1 ? KIND_TEXT[k.id].startedThem : KIND_TEXT[k.id].startedIt) ?? "")}` : kindTitle(k, pressed);
                    return (
                      // data-kind: the tests pick a kind by it; data-triggers: the same for the three triggers, as when they were rows of the rail.
                      <div key={k.id} data-kind={k.id} data-triggers={trigger ? k.id : undefined}>
                        <ListRow
                          size="sm"
                          dim={empty && !pressed}
                          leading={<LiveSignal calm glyph={k.id} state={going?.signal} rest="idle" size={20} className="text-fg-2" />}
                          title={k.label}
                          active={pressed}
                          label={KIND_TEXT[k.id].onlyLabel}
                          innerProps={{ "aria-pressed": pressed ? "true" : "false", "data-empty": empty ? "" : undefined, title }}
                          onClick={() => (setFilter(pressed ? "all" : k.id), close())}
                          meta={
                            none ? undefined : says ? (
                              // trigger-live: the tests read what the row says is going on by it.
                              <span className={cn("trigger-live text-2xs", waits ? "text-ask" : "text-fg-2")}>{says}</span>
                            ) : (
                              <span className="section-count">{rows.length || ""}</span>
                            )
                          }
                          actionsAlways
                          actions={
                            NEW_KINDS.has(k.id) ? (
                              // Made in a window over the columns: nothing to leave for.
                              <IconButton size="sm" icon="add" label={k.add} title={NEW_TITLES[k.id] ?? k.add} onClick={() => (setAdding(k.id as NewKind), close())} />
                            ) : (
                              <IconButton size="sm" icon="add" label={k.add} href={newHref(k)} />
                            )
                          }
                        />
                      </div>
                    );
                  })}
                </div>
              ))}
            </section>
          )}
        </Popover>
        {filter !== "all" && <IconButton size="sm" icon="close" label={t("Show everything")} title={t("Show everything again")} onClick={() => setFilter("all")} />}
        <span className="flex-1" />
        {searching ? (
          <SearchField
            autoFocus
            aria-label={t("Filter the list")}
            placeholder={t("Filter")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onBlur={() => !q && setSearching(false)}
            className="w-36"
          />
        ) : (
          <IconButton size="sm" icon="search" label={t("Filter the list")} onClick={() => setSearching(true)} />
        )}
      </div>

      {ctx && (
        // list-context: the place you are in; its rows are marked, and a press narrows the list to it (and back).
        <button
          type="button"
          aria-pressed={narrowed ? "true" : "false"}
          title={ctxSays(narrowed)}
          onClick={() => setNarrowedTo(narrowed ? "" : ctxKey)}
          className={cn(
            "list-context -mb-1.5 flex min-w-0 cursor-pointer items-center gap-1.5 self-start rounded-full border-0 py-0.5 pr-2 pl-2.5 font-[inherit] text-2xs",
            narrowed ? "bg-accent-soft text-on-accent-soft" : "bg-transparent text-fg-2 hover:bg-surface-2 hover:text-fg",
          )}
        >
          <span aria-hidden className="h-3 w-[3px] flex-none rounded-full bg-accent" />
          <span aria-hidden className="flex-none">{ctxIcon}</span>
          <span className="min-w-0 truncate">{ctxName}</span>
          <span className="flex-none opacity-70">· {narrowed ? t("show everything") : t("{n} marked · show only", { n: items.filter(inCtx).length })}</span>
        </button>
      )}

      {pinned.length > 0 && (
        // list-pinned: the tests find the pinned chats by it.
        <section className="list-pinned -mb-1 flex flex-col" aria-label={t("Pinned")}>
          <Eyebrow className="block px-2.5 pt-1 pb-1">{t("Pinned")}</Eyebrow>
          {pinned.map((i) => <Fragment key={i.key}>{row(i)}</Fragment>)}
        </section>
      )}

      {groups.length > 0 && (
        // list-boards: the tests find the boards above the stream by it.
        <section className="list-boards -mb-1 flex flex-col" aria-label={t("Boards")}>
          {groups.map((g) => (
            // data-board: the tests find a board and the tasks under it by it.
            <div key={g.head.key} role="group" aria-label={g.head.title} data-board={g.head.key} className="flex flex-col">
              {row(g.head, { board: g })}
              {!g.folded && g.tasks.map((tk) => <Fragment key={tk.key}>{row(tk, { under: true })}</Fragment>)}
              {!g.folded && g.all > g.tasks.length && (
                // board-more: the tests read how many tasks are not listed by it. It leads to the board, where they all are.
                <Link href={rowHref(g.head)} className="board-more ml-4 self-start rounded-full py-0.5 pr-2.5 pl-[38px] text-2xs text-fg-2 no-underline hover:text-accent" title={t("{n} more of {title} were worked on in the last hours: open the board", { n: g.all - g.tasks.length, title: g.head.title })}>
                  {t("{n} more", { n: g.all - g.tasks.length })}
                </Link>
              )}
            </div>
          ))}
        </section>
      )}

      <section className="flex flex-col" aria-label={t("Everything")}>
        {kinds.length === 0 && (
          <p className="m-0 px-2.5 py-3 text-sm text-fg-2">
            {tr("Nothing to list yet: turn on apps, presentations, whiteboards, boards, contacts, places or events in <1>settings</1>.", null, <Link href="/settings" className="text-link" />)}
          </p>
        )}
        {!loading && kinds.length > 0 && shown.length === 0 && groups.length === 0 && pinned.length === 0 && (
          <p className="m-0 px-2.5 py-3 text-sm text-fg-2">
            {needle ? (
              t("Nothing matches “{q}”.", { q: q.trim() })
            ) : (filter === "boards" || filter === "tasks") && only && !items.some((i) => i.kind === "boards") ? (
              // A project's first board is its tasks board, made by opening it.
              tr("No board yet. <1>Open the tasks board</1> — it is created on first use.", null, <Link href={`${at}/boards`} className="text-link" />)
            ) : filter === "tasks" && items.some((i) => i.kind === "boards") ? (
              tr(
                "No tasks yet. Add the first on <1/>.",
                null,
                <Link href={items.find((i) => i.kind === "boards")!.href ?? "/"} className="text-link">
                  {items.find((i) => i.kind === "boards")!.title}
                </Link>,
              )
            ) : (
              t("Nothing here yet.")
            )}
          </p>
        )}
        {visible.map((i, n) => {
          // "Now" over what is going on, "Earlier" where the rest begins.
          // A divider where the stream goes on to another time: what is going on now, then today, yesterday, the week, the rest.
          const head = byBoard ? undefined : n === 0 || dayOf(visible[n - 1]) !== dayOf(i) ? dayOf(i) : undefined;
          const board = byBoard && i.board && (n === 0 || visible[n - 1].board?.key !== i.board.key) ? i.board : undefined;
          // The boards are above: the stream's first divider sets it off from them.
          const set = n > 0 || groups.length > 0 || pinned.length > 0;
          return (
            <Fragment key={i.key}>
            {/* list-day: the tests read the dividers by it. */}
            {head && <Eyebrow className={cn("list-day block px-2.5 pb-1", set ? "pt-4" : "pt-1")}>{DAY[head]}</Eyebrow>}
            {board && (
              // list-board: the tests go from a board's tasks to the board by it.
              <Eyebrow className={cn("list-day block px-2.5 pb-1", n > 0 ? "pt-4" : "pt-1")}>
                <Link href={board.href} className="list-board inline-flex items-center gap-1 text-inherit no-underline hover:text-accent" title={projectTitle(i.project) ? t("{title}: open the board, its columns ({project})", { title: board.title, project: projectTitle(i.project)! }) : t("{title}: open the board, its columns", { title: board.title })}>
                  {board.title} <Icon name="arrow_forward" className="text-[13px]" />
                </Link>
              </Eyebrow>
            )}
            {row(i)}
            </Fragment>
          );
        })}
        {hidden > 0 &&
          // list-older: the tests go to what is older by it.
          (narrowed ? (
            <Button variant="quiet" size="sm" className={OLDER} onClick={() => setOlder(true)}>
              {t("Show {n} older", { n: hidden })}
            </Button>
          ) : (
            <Button variant="quiet" size="sm" href={state.href({ view: ACTIVITY_KEY, path: "/" })} className={OLDER} title={t("Everything that happened, to the beginning")}>
              {t("Show older")}
            </Button>
          ))}
      </section>
    </div>
  );
}

/** Where a chat started from the list (a tile's +) goes: in its place, with the list as it is. */
function useOpenStarted(): (href: string) => boolean {
  const { kind, place, href: artifactsHref } = useArtifactsQuery();
  return (href) => {
    if (!chatIdOf(href)) return false;
    const [to] = href.split("?");
    navigate(samePlace(placeOf(to), place) ? artifactsHref({ kind, path: to }) : to);
    return true;
  };
}

/** How many of a board's tasks the unfiltered list has under it (Lukas, 2026-12-19); the rest are on the board. */
const BOARD_TASKS_MAX = 5;
const BOARD_FOLDS_KEY = "kw-list-board-folds";

/** Which boards of the list have their tasks put away (by the board's list key), remembered per browser. */
function useBoardFolds(): [Record<string, boolean>, (key: string, folded: boolean) => void] {
  const [folds, setFolds] = useState<Record<string, boolean>>(() => {
    const v: unknown = kept.json(BOARD_FOLDS_KEY, null);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, boolean>) : {};
  });
  const fold = (key: string, folded: boolean) =>
    setFolds((prev) => {
      const { [key]: _was, ...rest } = prev;
      const next = folded ? { ...rest, [key]: true } : rest;
      kept.setJson(BOARD_FOLDS_KEY, next);
      return next;
    });
  return [folds, fold];
}
