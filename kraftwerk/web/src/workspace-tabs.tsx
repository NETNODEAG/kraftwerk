import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useApi } from "./api";
import { Icon, Link, setExpertMode, useExpertMode, useFeatures } from "./shared";
import { cn, Eyebrow, IconButton, ListRow, Popover, SwitchTrack } from "./ui";
import { t } from "./i18n";

/** One entry of the settings navigation. */
interface NavItem {
  id: string;
  href: string;
  label: string;
  icon: string;
  /** The part of the side list it stands in. */
  group: "workspace" | "work" | "content";
  /** Keeps its label longest; the others are the first to show their icon only where the row is short of room (`fitLabels`). */
  main?: boolean;
}

/** The overviews the settings navigation links to, as the workspace's features allow. */
function useNavItems(): NavItem[] {
  const features = useFeatures();
  // An entry a feature brings: there while the feature is on.
  const when = (on: boolean | undefined, item: NavItem): NavItem[] => (on ? [item] : []);
  return [
    { id: "settings", group: "workspace", main: true, href: "/settings", label: t("Base settings"), icon: "settings" },
    { id: "agents", group: "work", main: true, href: "/settings/agents", label: t("Agents"), icon: "smart_toy" },
    ...when(features.projects, { id: "projects", group: "work", main: true, href: "/settings/projects", label: t("Projects"), icon: "folder_special" }),
    { id: "routines", group: "work", main: true, href: "/settings/routines", label: t("Routines"), icon: "schedule" },
    { id: "workflows", group: "work", main: true, href: "/settings/workflows", label: t("Workflows"), icon: "account_tree" },
    { id: "knowledge", group: "content", main: true, href: "/settings/knowledge", label: t("Knowledge"), icon: "menu_book" },
    { id: "files", group: "content", main: true, href: "/files", label: t("Files"), icon: "folder_open" },
    ...when(features.boards, { id: "boards", group: "work", main: true, href: "/settings/boards", label: t("Boards"), icon: "view_kanban" }),
    ...when(features.presentations, { id: "presentations", group: "content", href: "/presentations", label: t("Presentations"), icon: "slideshow" }),
    ...when(features.whiteboards, { id: "whiteboards", group: "content", href: "/whiteboards", label: t("Whiteboards"), icon: "draw" }),
    ...when(features.vibeables, { id: "vibeables", group: "content", href: "/settings/apps", label: t("Apps"), icon: "web" }),
    { id: "skills", group: "work", main: true, href: "/settings/skills", label: t("Skills"), icon: "extension" },
    { id: "harnesses", group: "workspace", href: "/settings/harnesses", label: t("Harnesses"), icon: "key" },
    ...when(features.repos, { id: "repos", group: "content", href: "/repos", label: t("Repositories"), icon: "source" }),
    ...when(features.contacts, { id: "contacts", group: "content", href: "/contacts", label: t("Contacts"), icon: "person" }),
    ...when(features.places, { id: "places", group: "content", href: "/places", label: t("Places"), icon: "location_on" }),
    ...when(features.events, { id: "events", group: "content", href: "/events", label: t("Events"), icon: "event" }),
    { id: "workspaces", group: "workspace", href: "/workspaces", label: t("Workspaces"), icon: "grid_view" },
  ];
}

/** The pages the settings navigation sits above: the settings and every overview it links to. */
const SECTION = new Set(["settings", "workflows", "runs", "knowledge", "files", "boards", "presentations", "whiteboards", "vibeables", "skills", "repos", "contacts", "places", "events", "workspaces"]);

/** The overviews under #/settings/<id>, named like their entry in the navigation. */
const OVERVIEWS = new Set(["agents", "routines", "workflows", "knowledge", "boards", "skills", "harnesses"]);

/** Whether `path` is a page of the settings section (and so carries its navigation). */
export function inSettingsSection(path: string): boolean {
  return SECTION.has(path.split("?")[0].split("/").filter(Boolean)[0] ?? "");
}

/**
 * Shows the labels that fit: all of them where the row has the room, else the lesser ones become icons from the
 * end, then the main ones from the end. The page you are on keeps its label. Measured, not a breakpoint: the row
 * shares its width with the space's name before it, and a workspace has the entries its features allow.
 */
function fitLabels(nav: HTMLElement): void {
  const links = [...nav.querySelectorAll<HTMLElement>("a")];
  for (const a of links) delete a.dataset.short;
  const last = (main: boolean) => links.filter((a) => ("main" in a.dataset) === main).reverse();
  for (const a of [...last(false), ...last(true)]) {
    if (nav.scrollWidth <= nav.clientWidth) return;
    if (a.getAttribute("aria-current") !== "page") a.dataset.short = "";
  }
}

/** The parts of the side list, in order. */
const NAV_GROUPS: Array<[NavItem["group"], string]> = [
  ["workspace", t("Workspace")],
  ["work", t("Work@@settings group")],
  ["content", t("Content@@settings group")],
];

/**
 * The settings navigation: the base settings, then every overview the workspace has (all workflows, all knowledge,
 * …). It is the way to those pages for everyone, and stays on them, so one leads to the next without going back.
 * `side`: a list beside the page, every entry by its name, in three parts. A window with no room for that has it as
 * a row: under the bar, on a phone after the way Home — see `fitLabels`.
 */
export function SettingsNav({ path, side, head }: { path: string; side?: boolean; /** Over the list: the space's name, as the sidebar has it. */ head?: ReactNode }) {
  const items = useNavItems();
  const [first = "", second = ""] = path.split("?")[0].split("/").filter(Boolean);
  // The overviews live under the settings (#/settings/agents, …; apps are the vibeables); #/agents is the conversations.
  const here = first === "settings" ? (OVERVIEWS.has(second) ? second : second === "apps" ? "vibeables" : "settings") : first === "runs" ? "workflows" : first;
  const active = (id: string) => here === id;
  const ref = useRef<HTMLElement>(null);
  const shown = items.map((it) => it.id).join(" ");
  // Again when the row's width changes, when the entries or the page do, and when a font has arrived: the labels are
  // wider in the font that stands in, and an icon is its name in letters until its own is there.
  useLayoutEffect(() => {
    const nav = ref.current;
    if (!nav || side) return;
    const fit = () => fitLabels(nav);
    fit();
    const seen = new ResizeObserver(fit);
    seen.observe(nav);
    document.fonts?.addEventListener("loadingdone", fit);
    return () => {
      seen.disconnect();
      document.fonts?.removeEventListener("loadingdone", fit);
    };
  }, [shown, here, side]);
  if (side)
    return (
      <nav className="settings-nav settings-side flex flex-col gap-4 overflow-y-auto px-2.5 py-4" aria-label={t("Settings")}>
        {head && <div className="-mb-1 flex min-h-[var(--title-h)] items-center px-1.5">{head}</div>}
        {NAV_GROUPS.map(([id, label]) => (
          <div key={id} role="group" aria-label={label} className="flex flex-col gap-px">
            <Eyebrow className="block px-2.5 pb-1">{label}</Eyebrow>
            {items.filter((it) => it.group === id).map((it) => (
              <ListRow key={it.id} size="sm" className="[&>a]:gap-2 [&>a]:pl-1.5" href={it.href} active={active(it.id)} leading={<Icon name={it.icon} className="ms-sm" />} title={it.label} />
            ))}
          </div>
        ))}
      </nav>
    );
  return (
    // settings-nav: the tests find it by this name.
    <nav ref={ref} className="settings-nav flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]" aria-label={t("Settings")}>
      {items.map((it, i) => {
        const on = active(it.id);
        return (
          <Link
            key={it.id}
            href={it.href}
            className={cn(
              // An entry that is its icon alone stands closer to the next: the room goes to the labels.
              "group/item inline-flex flex-none items-center gap-1.5 rounded-full px-3 py-1 text-base font-semibold no-underline transition-colors data-[short]:px-2 [&_.ms]:text-[18px]",
              on ? "bg-surface text-accent shadow-[inset_0_0_0_1px_var(--line)]" : "text-fg-2 hover:bg-surface-2 hover:text-fg",
              // The base settings stand apart from the overviews that follow.
              i === 0 && "mr-2"
            )}
            aria-current={on ? "page" : undefined}
            aria-label={it.label}
            title={it.label}
            data-main={it.main ? "" : undefined}
          >
            {/* A label that has no room is its icon (`fitLabels` marks the entry short); the name is in the title. */}
            <Icon name={it.icon} fill={on} /> <span className="group-data-[short]/item:hidden">{it.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

/** What is reached for now and then, as lines of a menu: the expert switch with what it does, git, the trash, the settings. */
function ToolLines({ path, close }: { path: string; close: () => void }) {
  const features = useFeatures();
  const expert = useExpertMode();
  const first = path.split("?")[0].split("/").filter(Boolean)[0] ?? "";
  return (
    <>
      <ListRow size="sm" leading={<Icon name="settings" />} title={t("Settings")} href="/settings" active={first === "settings"} onClick={close} />
      {features.git && <ListRow size="sm" leading={<Icon name="cloud_sync" />} title={t("Git")} meta={<GitBadge inline />} href="/git" active={first === "git"} onClick={close} />}
      <ListRow size="sm" leading={<Icon name="delete" />} title={t("Trash")} href="/trash" active={first === "trash"} onClick={close} />
      {/* expert-toggle: the tests flip the mode by it. The menu stays open: the switch is seen to move. */}
      <ListRow
        size="sm"
        className="expert-toggle"
        leading={<Icon name="tune" />}
        title={t("Expert mode")}
        meta={<SwitchTrack checked={expert} />}
        onClick={() => setExpertMode(!expert)}
        innerProps={{
          "aria-pressed": String(expert),
          title: expert ? t("You see everything: every tool call, file path and setting.") : t("The simplified view: what an agent is doing in plain words, each stretch of work folded into one line, without the machinery."),
        }}
      />
    </>
  );
}

/** The last button of the top bar: the tools that are not needed at every moment. A sync that fails is said on it. */
export function BarMenu({ path }: { path: string }) {
  return (
    <span className="relative inline-flex flex-none">
      <Popover
        inBar
        align="end"
        // bar-menu: the tests find the lines by it, bar-more the button.
        className="bar-menu flex flex-col gap-0.5"
        trigger={({ open, toggle }) => <IconButton icon="more_horiz" label={t("Settings and tools")} aria-haspopup="menu" aria-expanded={open} className="bar-more" onClick={toggle} />}
      >
        {(close) => <ToolLines path={path} close={close} />}
      </Popover>
      <GitAlert />
    </span>
  );
}

/** The same lines on a phone, whose bar has no room for a menu of its own: in the K's panel (pulse.tsx). */
export function PhoneTools({ path, close }: { path: string; close: () => void }) {
  return (
    // phone-tools: the tests find the lines by it.
    <div className="phone-tools flex flex-col gap-0.5 border-t border-line pt-1.5">
      <ToolLines path={path} close={close} />
    </div>
  );
}

/** A sync that fails is said on the K's button too where git is under it: the counts can wait, that cannot. */
export function GitAlert() {
  const features = useFeatures();
  return features.git ? <GitBadge failingOnly /> : null;
}

/** Ahead/behind counts on the git button, so the state is visible without opening the screen. `inline`: in a row instead of on a button's corner. */
function GitBadge({ inline, failingOnly }: { inline?: boolean; failingOnly?: boolean }) {
  const st = useApi("git.status", {}, { interval: 15_000 });
  const dirty = st?.files?.filter((f) => f.syncable).length ?? 0;
  // A failing sync outranks the counts: 96↑ in green read as "fine" for ten days (2026-12-18).
  const failing = !!st?.problem;
  const text = failing ? "!" : st?.behind ? `${st.behind}↓` : st?.ahead ? `${st.ahead}↑` : dirty ? String(dirty) : "";
  if (!text || (failingOnly && !failing)) return null;
  return (
    <span
      title={failing ? st?.problem?.title : undefined}
      className={cn(
        "git-badge rounded-full px-1 text-3xs leading-[14px] font-semibold tabular-nums",
        !inline && "pointer-events-none absolute -top-1 -right-1.5",
        failing ? "bg-bad text-white" : "bg-surface-2",
        failing ? "" : st?.behind ? "text-accent" : st?.ahead ? "text-ok" : "text-fg-2"
      )}
      data-failing={failing || undefined}
    >
      {text}
    </span>
  );
}
