import { useEffect, useState } from "react";
import { Signal, SIGNAL_GLYPHS, type SignalGlyph, type SignalGrid, type SignalState } from "./signal";
import { Button, Checkbox, cn, Hint, PageHeader, Panel } from "./ui";
import { t } from "./i18n";

/**
 * #/signal: the lab of the signal (signal.tsx). Every glyph, every state
 * large and at the sizes a tile really has, and rows like the app's lists —
 * so a glyph or a state can be judged before it goes anywhere. Not linked
 * anywhere.
 */

const STATES: { state: SignalState; name: string; means: string }[] = [
  { state: "idle", name: t("At rest"), means: t("Nothing is going on: the glyph, dimmed. (The logo's K is always lit.)") },
  { state: "thinking", name: t("Thinking"), means: t("The model thinks. A chat: the three dots of someone about to answer.") },
  { state: "working", name: t("Working"), means: t("Something runs — a tool, a run, a routine: a tail of light goes round the edge.") },
  { state: "writing", name: t("Writing"), means: t("An answer is being written: lines are typed and scroll.") },
  { state: "progress", name: t("Progress"), means: t("A known share is done (a run's steps): the glyph fills up.") },
  { state: "waiting", name: t("Needs you"), means: t("An approval or a question is open.") },
  { state: "queued", name: t("About to"), means: t("Its turn comes: a routine that fires in a few minutes.") },
  { state: "done", name: t("Done"), means: t("Finished: a check, then back to rest.") },
  { state: "failed", name: t("Failed"), means: t("It broke: a cross.") },
  { state: "changed", name: t("Just changed"), means: t("Made or changed a moment ago: light sweeps across and leaves the glyph lit.") },
  { state: "off", name: t("Off"), means: t("No dot lit.") },
];
/** The states that play once: replayed every few seconds, so they can be watched. */
const ONCE = new Set<SignalState>(["done", "failed", "changed"]);

const NAMES: Record<SignalGlyph, string> = {
  k: "Kraftwerk AI",
  chats: t("Chat"),
  workflows: t("Workflow"),
  skills: t("Skill"),
  routines: t("Routine"),
  boards: t("Board"),
  runs: t("Run"),
  tasks: t("Task"),
  presentations: t("Slides"),
  whiteboards: t("Whiteboard"),
  vibeables: t("App"),
  knowledge: t("Knowledge"),
  repos: t("Repository"),
  contacts: t("Contact"),
  places: t("Place"),
  events: t("Event"),
  home: t("Home"),
};

const SIZES = [16, 20, 24, 28, 32, 40];

/** A list row as the app has them: one line, the thing's signal before its name — without a tile at rest, in its tile while something goes on. */
function Row({ glyph, state, progress, bad, title, sub, when, colours }: { glyph: SignalGlyph; state: SignalState; progress?: number; bad?: boolean; title: string; sub: string; when: string; colours: boolean }) {
  return (
    <div className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-surface-2" title={`${title} — ${sub}`}>
      {state === "idle" ? (
        <Signal glyph={glyph} state="idle" size={24} bare tone={bad ? "bad" : "ink"} className="text-fg-2" />
      ) : (
        <Signal glyph={glyph} state={state} size={24} progress={progress} colours={colours} />
      )}
      <span className={cn("min-w-0 flex-1 truncate text-sm text-fg", bad && "text-on-bad-soft")}>{title}</span>
      <span className="flex-none text-2xs text-fg-2">{when}</span>
    </div>
  );
}

export function SignalLab() {
  const [glyph, setGlyph] = useState<SignalGlyph>("chats");
  const [colours, setColours] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [progress, setProgress] = useState(0.4);
  const [auto, setAuto] = useState(true);
  // Remounts the signals that play once: they play again.
  const [round, setRound] = useState(0);

  // A run that goes through its steps, over and over.
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => setProgress((p) => (p >= 1 ? 0 : Math.min(1, p + 0.1))), 700);
    return () => clearInterval(id);
  }, [auto]);
  useEffect(() => {
    const id = setInterval(() => setRound((r) => r + 1), 4200);
    return () => clearInterval(id);
  }, []);

  const step = Math.max(1, Math.round(progress * 10));
  return (
    <div className="signal-lab mx-auto flex max-w-[1180px] flex-col gap-4 p-6">
      <PageHeader
        title={t("Signal study")}
        actions={
          <Button size="sm" icon="replay" onClick={() => setRound((r) => r + 1)}>
            {t("Replay")}
          </Button>
        }
      />
      <Hint>{t("One dot matrix as a window into a thing: its glyph at rest, and what goes on in it. The K is the logo's.")}</Hint>

      <Panel title={t("Glyphs · one per kind of thing, and the logo")}>
        {/* signal-glyph: one glyph of the study; the tests count them and pick one. */}
        <div className="grid grid-cols-5 gap-px bg-line max-[900px]:grid-cols-3" role="group" aria-label={t("Glyphs")}>
          {SIGNAL_GLYPHS.map((g) => (
            <button
              key={g}
              type="button"
              aria-pressed={glyph === g}
              className={cn("signal-glyph flex cursor-pointer items-center gap-3 bg-surface p-3 text-left hover:bg-surface-2", glyph === g && "bg-accent-soft hover:bg-accent-soft")}
              data-glyph={g}
              onClick={() => setGlyph(g)}
            >
              <Signal glyph={g} state="idle" size={64} label={t("{name}, at rest", { name: NAMES[g] })} />
              <span className="flex min-w-0 flex-col gap-1.5">
                <span className="truncate text-sm font-medium text-fg">{NAMES[g]}</span>
                <span className="flex items-end gap-1.5">
                  <Signal glyph={g} state="idle" size={28} />
                  <Signal glyph={g} state="working" size={28} speed={speed} />
                  <Signal glyph={g} state="idle" size={20} />
                </span>
              </span>
            </button>
          ))}
        </div>
      </Panel>

      <Panel title={t("Controls")}>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 p-4 text-sm">
          <Checkbox checked={colours} onChange={setColours} hint={t("Green for done, red for failed; off: amber only")}>
            {t("Status colours")}
          </Checkbox>
          <label className="flex items-center gap-2">
            {t("Speed")}
            <input type="range" min={0.25} max={2} step={0.25} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label={t("Speed")} />
            <span className="w-8 tabular-nums text-fg-2">{speed}×</span>
          </label>
          <label className="flex items-center gap-2">
            {t("Progress")}
            <input type="range" min={0} max={1} step={0.05} value={progress} onChange={(e) => (setAuto(false), setProgress(Number(e.target.value)))} aria-label={t("Progress")} />
            <span className="w-9 tabular-nums text-fg-2">{Math.round(progress * 100)}%</span>
          </label>
          <Checkbox checked={auto} onChange={setAuto}>
            {t("Let the progress run")}
          </Checkbox>
        </div>
      </Panel>

      <Panel title={`${t("States")} · ${NAMES[glyph]}`}>
        <div className="grid grid-cols-2 gap-px bg-line max-[900px]:grid-cols-1">
          {STATES.map(({ state, name, means }) => (
            // signal-state: one state of the study; the tests count them.
            <div key={`${state}-${ONCE.has(state) ? round : 0}`} className="signal-state flex items-center gap-4 bg-surface p-4" data-state={state}>
              <Signal glyph={glyph} state={state} grid={16} size={112} progress={progress} colours={colours} speed={speed} label={`${NAMES[glyph]}, ${name}`} />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div>
                  <div className="text-sm font-semibold text-fg">{name}</div>
                  <div className="text-xs text-fg-2">{means}</div>
                </div>
                <div className="flex items-end gap-2" title={t("At {sizes} px", { sizes: SIZES.join(", ") })}>
                  {SIZES.map((size) => (
                    <Signal key={size} glyph={glyph} state={state} size={size} progress={progress} colours={colours} speed={speed} />
                  ))}
                  {/* The study's other grid, for comparison. */}
                  <span className="ml-3 text-2xs text-fg-2">8 × 8</span>
                  {([28, 40] as const).map((size) => (
                    <Signal key={size} glyph={glyph} grid={8 as SignalGrid} state={state} size={size} progress={progress} colours={colours} speed={speed} />
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      </Panel>

      <div className="grid grid-cols-2 gap-4 max-[900px]:grid-cols-1">
        <Panel title={t("In a list · what is going on")}>
          <div className="flex flex-col p-2">
            <Row colours={colours} glyph="chats" state="thinking" title="Draft the Q3 review deck" sub="Chat · Ralv" when="thinking" />
            <Row colours={colours} glyph="chats" state="working" title="Fix the failing checkout test" sub="Chat · Dev" when="working" />
            <Row colours={colours} glyph="chats" state="writing" title="What changed in pricing?" sub="Chat · Ralv" when="writing" />
            <Row colours={colours} glyph="chats" state="waiting" title="Clean up the old branches" sub="Chat · Dev" when="needs approval" />
            <Row colours={colours} glyph="runs" state="progress" progress={progress} title="weekly-report" sub="Workflow run · the Q3 numbers" when={`step ${step} of 10`} />
            <Row colours={colours} glyph="workflows" state="working" title="weekly-report" sub="Workflow · a run is under way" when="2h" />
            <Row colours={colours} glyph="routines" state="queued" title="server-check" sub="Routine · Ops" when="next in 4 min" />
            <Row colours={colours} glyph="routines" state="working" title="morning-brief" sub="Routine · Ralv · running now" when="now" />
            <Row key={`done-${round}`} colours={colours} glyph="runs" state="done" title="helpdesk-triage" sub="Workflow run · 12 tickets" when="Ran just now" />
            <Row key={`failed-${round}`} colours={colours} glyph="runs" state="failed" title="nightly-backup" sub="Workflow run" when="Failed just now" />
            <Row key={`deck-${round}`} colours={colours} glyph="presentations" state="changed" title="Town hall 2026" sub="Slides · the agent just changed it" when="now" />
            <Row key={`know-${round}`} colours={colours} glyph="knowledge" state="changed" title="customer-support" sub="Knowledge bundle · 13 concepts" when="now" />
          </div>
        </Panel>
        <Panel title={t("In a list · at rest")}>
          <div className="flex flex-col p-2">
            <Row colours={colours} glyph="chats" state="idle" title="Kickoff notes" sub="Chat · Ralv" when="3h" />
            <Row colours={colours} glyph="workflows" state="idle" title="helpdesk-triage" sub="Workflow" when="1d" />
            <Row colours={colours} glyph="skills" state="idle" title="/server-report" sub="Skill · a weekly report on every server" when="2d" />
            <Row colours={colours} glyph="routines" state="idle" title="daily-ceo-report" sub="Routine · Tim" when="next 07:00" />
            <Row colours={colours} glyph="boards" state="idle" title="Relaunch" sub="Board" when="4h" />
            <Row colours={colours} glyph="tasks" state="idle" title="Write the launch post" sub="Task · #12 · Relaunch · Doing" when="5h" />
            <Row colours={colours} glyph="vibeables" state="idle" title="pricing-calculator" sub="App" when="2d" />
            <Row colours={colours} glyph="repos" state="idle" title="website" sub="Repository · main · clean" when="6h" />
            <Row colours={colours} glyph="contacts" state="idle" title="Anna Keller" sub="Contact" when="1w" />
            <Row colours={colours} glyph="places" state="idle" title="Basecamp Cabin" sub="Place" when="1w" />
            <Row colours={colours} glyph="events" state="idle" title="Town hall" sub="Event" when="3d" />
            <Row colours={colours} glyph="routines" state="idle" bad title="nightly-backup" sub="Routine · Ops · last run failed" when="next 02:00" />
          </div>
        </Panel>
      </div>

      <Panel title={t("As the logo · always named Kraftwerk AI")}>
        <div className="flex flex-wrap items-center gap-10 rounded-b-card p-8" style={{ background: "#ffd1ab" }}>
          <Signal state="idle" grid={8} size={200} label={t("Kraftwerk AI, 8 by 8")} />
          <Signal state="idle" grid={16} size={200} label={t("Kraftwerk AI, 16 by 16")} />
          <Signal state="thinking" grid={16} size={200} speed={speed} label={t("Kraftwerk AI, thinking")} />
          <span className="flex items-center gap-3 text-2xl font-semibold" style={{ color: "#221c2b" }}>
            <Signal state="working" grid={16} size={44} speed={speed} />
            Kraftwerk AI
          </span>
        </div>
      </Panel>
    </div>
  );
}
