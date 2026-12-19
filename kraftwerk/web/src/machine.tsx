import { useEffect, useState } from "react";
import { api, failure, useApi, useServerVersion, workspaceInPath } from "./api";
import { App } from "./app";
import { Topbar } from "./topbar";
import { DoctorScreen } from "./doctor";
import { MachineHome } from "./machine-home";
import { useHashPath, workspaceHref } from "./shared";
import { Signal } from "./signal";
import { Button, buttonClass, EmptyState, Hint, Loading, Notice, Title } from "./ui";
import { t } from "./i18n";

/**
 * The web UI where no workspace is: the daemon's own screens. Which one a
 * page is decides itself here (`Boot`): an address that serves a workspace
 * gets the workspace's UI (App). One that does not — the daemon's own
 * address, or a workspace's that is not running — gets the machine's:
 *
 * - `/`: every workspace of this machine, what needs someone, what goes on
 *   (machine-home.tsx); `/doctor`: the daemon looking at itself (doctor.tsx).
 * - `<slug>.localhost` or `/w/<slug>/` of a workspace that is not running:
 *   that it is not, and a button that starts it (`NotRunning`).
 *
 * What each shows comes from the machine's routes (hub.*), whose access is
 * what keeps it to the caller: a paired device gets the open workspaces
 * without their folders, this machine's browser everything and the doctor,
 * an unpaired browser the pairing screen (PairingGate, at the first 401).
 * No page of the daemon is written by the server any more (Lukas,
 * 2026-12-13): they are this UI's screens, under the page's one policy.
 */

/** The workspace an address names: `/w/<slug>/`, or `<slug>.localhost` — except kraftwerk.localhost, the daemon itself. */
function addressSlug(): string | undefined {
  if (workspaceInPath) return workspaceInPath;
  const m = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.localhost$/.exec(window.location.hostname);
  return m && m[1] !== "kraftwerk" ? m[1] : undefined;
}

type Mode = "loading" | "app" | "machine" | { notRunning: string };

/** What the server said this page is, with the page itself (`Server-Timing: kw-page`, src/server/static.ts); undefined where it said nothing (an older server, a proxy that drops it). */
function told(): Mode | undefined {
  const nav = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  const kind = nav?.serverTiming?.find((e) => e.name === "kw-page")?.description;
  if (kind === "workspace") return "app";
  if (kind === "machine") return "machine";
  if (kind === "not-running") {
    const slug = addressSlug();
    return slug ? { notRunning: slug } : "machine";
  }
  return undefined;
}

export function Boot() {
  const [mode, setMode] = useState<Mode>(() => told() ?? "loading");
  useEffect(() => {
    if (mode !== "loading") return;
    // Not told: ask. A workspace's address answers meta.get; where none is served, it is a 404 (the server's "name a
    // workspace", or "no workspace <slug> here"). Anything else — a refusal, no answer — is the workspace's UI's to say.
    void api.request("meta.get").then(
      (r) => {
        if (r.ok || r.status !== 404) return setMode("app");
        const slug = addressSlug();
        setMode(slug ? { notRunning: slug } : "machine");
      },
      () => setMode("app"),
    );
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (mode === "loading") return null;
  if (mode === "app") return <App />;
  if (mode === "machine") return <MachineApp />;
  return <NotRunning slug={mode.notRunning} />;
}

/** The machine's screens under the top bar: the way in at `/`, the doctor at `/doctor` (this machine only). */
function MachineApp() {
  const self = useApi("devices.self", {});
  const local = self?.trust === "local";
  const doctor = window.location.pathname === "/doctor";
  const activity = useApi("hub.activity", {}, { interval: 10_000 });
  const version = useServerVersion();
  const hash = useHashPath();
  const [creating, setCreating] = useState(false);
  // `#new` (the old page's) and `#/new` open the form for a new workspace.
  useEffect(() => {
    if (!doctor && local && (hash === "new" || hash === "/new")) setCreating(true);
  }, [doctor, local, hash]);
  useEffect(() => {
    document.title = doctor ? t("doctor — kraftwerk") : "kraftwerk";
  }, [doctor]);

  // The logo is this kraftwerk's pulse: it moves while something works in any of its workspaces.
  const atWork = (activity?.chats ?? []).filter((c) => c.state === "working").length;
  const says = atWork ? t("{n} at work", { n: atWork }) : t("all quiet");
  return (
    <>
      <Topbar
        logo={
          <a href="/" className="pulse grid size-8 flex-none place-items-center rounded-lg no-underline outline-offset-2" title={`Kraftwerk AI · ${says}`} aria-label={`Kraftwerk AI: ${says}`} data-at-work={atWork}>
            <Signal glyph="k" state={atWork ? "working" : "idle"} size={32} />
          </a>
        }
        place={
          <a href="/" className="rounded-xl px-2 py-1 text-md font-bold tracking-[0.02em] whitespace-nowrap text-fg no-underline transition-colors hover:bg-surface-2">
            {t("All workspaces")}
          </a>
        }
        tools={
          local && (
            <>
              {version && <Hint className="phone:hidden">kraftwerk {version}</Hint>}
              <a href="/doctor" className={buttonClass(doctor ? "secondary" : "quiet", "sm")} aria-current={doctor ? "page" : undefined}>
                {t("Doctor")}
              </a>
              {!doctor && (
                <Button size="sm" variant="primary" icon="add" onClick={() => setCreating(true)}>
                  {t("New workspace")}
                </Button>
              )}
            </>
          )
        }
      />
      <main className="px-5 py-6 phone:px-3">
        {doctor ? (
          local ? <DoctorScreen /> : self ? <EmptyState icon="lock">{t("The doctor is this machine's.")}</EmptyState> : <Loading />
        ) : (
          <MachineHome local={local} creating={creating} onCreating={setCreating} />
        )}
      </main>
    </>
  );
}

/**
 * The address of a workspace that is not running. On this machine a
 * workspace it knows by that slug is named, with where it lives and a button
 * that starts it (hub.open) and loads the address again; anyone else, and
 * any other slug, is told that nothing is here — no names (hub.known is this
 * machine's) — and shown the way in.
 */
function NotRunning({ slug }: { slug: string }) {
  const [known, setKnown] = useState<{ name: string; root: string; rootLabel: string } | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    void api.request("hub.known").then(
      (r) => {
        const w = r.ok ? r.data.workspaces.find((x) => x.slug === slug) : undefined;
        setKnown(w ? { name: w.name, root: w.root, rootLabel: w.rootLabel } : null);
      },
      () => setKnown(null),
    );
  }, [slug]);
  useEffect(() => {
    document.title = t("{name} — not running", { name: known?.name ?? "kraftwerk" });
  }, [known]);
  // <slug>.localhost names the workspace; the way in is the bare name.
  const { protocol, hostname, port } = window.location;
  const home = hostname.endsWith(".localhost") ? `${protocol}//localhost${port ? `:${port}` : ""}/` : "/";
  const start = async () => {
    if (!known) return;
    setBusy(true);
    setError("");
    const r = await api.request("hub.open", { body: { root: known.root } }).catch(() => null);
    if (r?.ok) {
      // Where the daemon put it — its slug may not be this address's (a clash, a record of its own) — at the place asked for.
      const to = new URL(workspaceHref({ url: r.data.url, slug: r.data.slug, here: true }), location.href);
      to.hash = location.hash;
      return to.href === location.href ? location.reload() : location.assign(to.href);
    }
    setBusy(false);
    setError((r && failure(r)) || t("could not start it"));
  };
  if (known === undefined) return null;
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[480px] flex-col justify-center px-4">
      <EmptyState
        icon={known ? "power_settings_new" : "travel_explore"}
        action={
          <div className="mt-2 flex flex-col items-center gap-3">
            {known && (
              <Button variant="primary" icon="play_arrow" busy={busy} onClick={() => void start()}>
                {busy ? t("starting…") : t("start it")}
              </Button>
            )}
            {error && <Notice tone="bad">{error}</Notice>}
            <a href={home} className="text-sm text-fg-2">
              {t("all workspaces")}
            </a>
          </div>
        }
      >
        {known ? (
          <div className="flex flex-col items-center gap-2">
            <Title size="lg">{known.name}</Title>
            <p className="m-0">{t("This workspace is not running: nothing is served at this address, and its routines do not fire.")}</p>
            <code className="text-xs">{known.rootLabel}</code>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2">
            <Title size="lg">kraftwerk</Title>
            <p className="m-0">{t("No workspace is running at this address.")}</p>
          </div>
        )}
      </EmptyState>
    </main>
  );
}
