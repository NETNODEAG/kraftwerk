import { useMemo, useState } from "react";
import { ReactFlow, Background, Controls, Handle, MarkerType, Position, type Edge, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { PhaseView, RunDetail } from "./types";
import { useIsDark } from "./editor";
import { RunStatus, runTone } from "./runs";
import { Elapsed, Icon, fmtCost, fmtDuration, fmtTokens } from "./shared";
import { cn, Dot, Eyebrow, Hint, Tag } from "./ui";

/*
 * A run as a flow diagram: one node per phase, in the order the run takes
 * them, laid out as rows that turn at the end (left to right, then back).
 * A click on a node shows that phase beside the diagram. Until you click,
 * the selection follows the run: the phase that is running, else the one
 * that failed, else the last one that ran.
 */

const COLS = 4;
const NODE_W = 232;
const NODE_H = 78;
const GAP_X = 64;
const GAP_Y = 54;

type PhaseNode = Node<{ p: PhaseView; n: number; selected: boolean }, "phase">;

function where(i: number): { row: number; col: number } {
  const row = Math.floor(i / COLS);
  const at = i % COLS;
  return { row, col: row % 2 === 0 ? at : COLS - 1 - at };
}

/** The phase the diagram shows when nobody picked one. */
function followed(phases: PhaseView[]): string | null {
  const running = phases.find((p) => p.status === "running");
  if (running) return running.phase;
  const failed = phases.find((p) => p.status === "failed" || p.status === "blocked");
  if (failed) return failed.phase;
  const ran = phases.filter((p) => p.status !== "pending");
  return (ran[ran.length - 1] ?? phases[0])?.phase ?? null;
}

function who(p: PhaseView): string {
  if (p.kind !== "agent") return "script";
  return [p.agent, p.model].filter(Boolean).join(" · ") || "agent";
}

const HANDLE = "!h-px !min-h-0 !w-px !min-w-0 !border-0 !bg-transparent !opacity-0";

function PhaseNodeView({ data }: NodeProps<PhaseNode>) {
  const { p, n, selected } = data;
  const failed = p.status === "failed" || p.status === "blocked";
  const passed = p.gates.filter((g) => g.passed).length;
  return (
    <div
      data-ui="flow-node"
      data-phase={p.phase}
      data-status={p.status}
      aria-current={selected || undefined}
      style={{ width: NODE_W, height: NODE_H }}
      className={cn(
        "flex cursor-pointer flex-col justify-center gap-1 rounded-card border bg-surface px-3.5 text-left transition-[border-color,box-shadow,opacity]",
        p.status === "running" ? "border-accent" : failed ? "border-bad" : p.status === "ok" ? "border-ok/60" : "border-line",
        (p.status === "pending" || p.status === "skipped") && !selected && "opacity-60",
        selected ? "shadow-[0_0_0_3px_var(--accent-soft)] ring-1 ring-accent" : "hover:border-line-strong",
      )}
    >
      <Handle id="t-l" type="target" position={Position.Left} className={HANDLE} isConnectable={false} />
      <Handle id="t-r" type="target" position={Position.Right} className={HANDLE} isConnectable={false} />
      <Handle id="t-t" type="target" position={Position.Top} className={HANDLE} isConnectable={false} />
      <Handle id="s-l" type="source" position={Position.Left} className={HANDLE} isConnectable={false} />
      <Handle id="s-r" type="source" position={Position.Right} className={HANDLE} isConnectable={false} />
      <Handle id="s-b" type="source" position={Position.Bottom} className={HANDLE} isConnectable={false} />
      <div className="flex items-center gap-2">
        <Dot tone={runTone(p.status)} title={p.status} />
        <span className="min-w-0 flex-1 truncate text-base font-medium text-fg">{p.phase}</span>
        <span className="font-mono text-2xs tabular-nums text-fg-2">{n}</span>
      </div>
      <div className="flex items-center gap-2 text-2xs text-fg-2">
        <span className={cn("min-w-0 flex-1 truncate", p.kind === "agent" && "text-accent")}>{who(p)}</span>
        {p.gates.length > 0 && (
          <span className={cn("font-mono tabular-nums", passed < p.gates.length ? "text-bad" : "text-ok")} title="checks passed">
            {passed}/{p.gates.length}
          </span>
        )}
        <span className="font-mono tabular-nums">
          {p.status === "running" ? <Elapsed since={p.startedAt} /> : p.status === "skipped" ? "skipped" : p.durationMs != null ? fmtDuration(p.durationMs) : ""}
        </span>
      </div>
    </div>
  );
}

const nodeTypes = { phase: PhaseNodeView };

export default function RunFlow({ run }: { run: RunDetail }) {
  const dark = useIsDark();
  const [picked, setPicked] = useState<string | null>(null);
  const selected = picked && run.phases.some((p) => p.phase === picked) ? picked : followed(run.phases);
  const phase = run.phases.find((p) => p.phase === selected);

  const nodes = useMemo<PhaseNode[]>(
    () =>
      run.phases.map((p, i) => {
        const { row, col } = where(i);
        return {
          id: p.phase,
          type: "phase",
          position: { x: col * (NODE_W + GAP_X), y: row * (NODE_H + GAP_Y) },
          width: NODE_W,
          height: NODE_H,
          data: { p, n: i + 1, selected: p.phase === selected },
          draggable: false,
          selectable: false,
        };
      }),
    [run.phases, selected],
  );

  const edges = useMemo<Edge[]>(
    () =>
      run.phases.slice(1).map((to, k) => {
        const from = run.phases[k];
        const a = where(k);
        const b = where(k + 1);
        const turn = a.row !== b.row;
        const right = a.row % 2 === 0;
        const live = to.status === "running";
        const done = from.status === "ok" && to.status !== "pending";
        const colour = live ? "var(--accent)" : done ? "var(--ok)" : "var(--line-strong)";
        return {
          id: `${from.phase}→${to.phase}`,
          source: from.phase,
          target: to.phase,
          sourceHandle: turn ? "s-b" : right ? "s-r" : "s-l",
          targetHandle: turn ? "t-t" : right ? "t-l" : "t-r",
          type: "smoothstep",
          animated: live,
          selectable: false,
          focusable: false,
          style: { stroke: colour, strokeWidth: 1.5, strokeDasharray: live || done ? undefined : "4 4" },
          markerEnd: { type: MarkerType.ArrowClosed, color: colour, width: 16, height: 16 },
        };
      }),
    [run.phases],
  );

  if (run.phases.length === 0) return <Hint className="px-[18px] py-4">no phases yet</Hint>;

  const rows = Math.ceil(run.phases.length / COLS);
  const height = Math.min(640, Math.max(260, rows * (NODE_H + GAP_Y) + 90));

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_380px] max-[1100px]:grid-cols-1" data-ui="run-flow">
      <div style={{ height }} className="min-w-0">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          forceColorMode={dark ? "dark" : "light"}
          fitView
          fitViewOptions={{ padding: 0.12, maxZoom: 1 }}
          minZoom={0.3}
          maxZoom={1.5}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          zoomOnScroll={false}
          preventScrolling={false}
          proOptions={{ hideAttribution: true }}
          onNodeClick={(_, n) => setPicked(n.id)}
          style={{ background: "transparent" }}
        >
          <Background gap={22} size={1} color="var(--line)" />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
      <aside
        data-ui="flow-detail"
        style={{ maxHeight: height }}
        className="overflow-auto border-l border-line max-[1100px]:max-h-none! max-[1100px]:border-t max-[1100px]:border-l-0"
      >
        {phase ? <PhaseDetail p={phase} n={run.phases.indexOf(phase) + 1} of={run.phases.length} following={!picked} /> : <Hint className="px-[18px] py-4">select a phase</Hint>}
      </aside>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <Eyebrow className="mb-px block">{label}</Eyebrow>
      <div className="font-mono text-sm tabular-nums text-fg">{children}</div>
    </div>
  );
}

const OUT = "m-0 max-h-56 overflow-auto rounded-control bg-surface-2 px-3 py-2 font-mono text-[11.5px] leading-[1.5] break-words whitespace-pre-wrap text-fg-2";

function PhaseDetail({ p, n, of, following }: { p: PhaseView; n: number; of: number; following: boolean }) {
  return (
    <div className="flex flex-col gap-3.5 px-[18px] py-4">
      <div>
        <div className="mb-1.5 flex items-center gap-2 text-2xs text-fg-2">
          <span className="font-mono tabular-nums">
            phase {n} / {of}
          </span>
          {following && p.status === "running" && <span>· following the run</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Dot tone={runTone(p.status)} title={p.status} />
          <span className="text-lg font-semibold text-fg">{p.phase}</span>
          <RunStatus status={p.status} />
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {p.kind === "agent" ? (
            <Tag tone="accent">
              {p.agent}
              {p.model ? ` · ${p.model}` : ""}
              {p.protocol ? ` · ${p.protocol}` : ""}
            </Tag>
          ) : (
            <Tag>script</Tag>
          )}
          {p.harness && <Tag>{p.harness}</Tag>}
        </div>
      </div>

      {p.status === "pending" ? (
        <Hint>Not started yet.</Hint>
      ) : (
        <div className="flex flex-wrap gap-x-6 gap-y-3">
          <Fact label="duration">{p.status === "running" ? <Elapsed since={p.startedAt} /> : p.durationMs != null ? fmtDuration(p.durationMs) : "–"}</Fact>
          {p.attempts > 1 && <Fact label="attempts">{p.attempts}</Fact>}
          {p.kind === "agent" && p.tokensIn != null && (
            <Fact label="tokens in / out">
              {fmtTokens(p.tokensIn)} / {fmtTokens(p.tokensOut)}
            </Fact>
          )}
          {p.costUsd != null && p.costUsd > 0 && <Fact label="cost">{fmtCost(p.costUsd)}</Fact>}
        </div>
      )}

      {p.status === "running" && p.lastActivity && (
        <div>
          <Eyebrow className="mb-1 block">doing now</Eyebrow>
          <div className="font-mono text-[11.5px] [overflow-wrap:anywhere] text-accent">▸ {p.lastActivity}</div>
        </div>
      )}
      {p.summary && (
        <div>
          <Eyebrow className="mb-1 block">result</Eyebrow>
          <div className="text-[13px] leading-normal [overflow-wrap:anywhere] text-fg">{p.summary}</div>
        </div>
      )}

      {p.gates.length > 0 && (
        <div>
          <Eyebrow className="mb-1.5 block">checks</Eyebrow>
          <div className="flex flex-col gap-1.5">
            {p.gates.map((g) => (
              <div key={g.gate}>
                <span
                  className={cn(
                    "inline-flex max-w-full items-center gap-[5px] rounded-lg px-2.5 py-0.5 font-mono text-2xs [overflow-wrap:anywhere]",
                    g.passed ? "bg-ok-soft text-ok" : "bg-bad-soft text-on-bad-soft",
                  )}
                >
                  <Icon name={g.passed ? "check" : "close"} className="ms-sm" /> {g.gate}
                </span>
                {!g.passed && g.failure && <div className="mt-1 text-xs text-bad">{g.failure}</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      {p.stdout && (
        <div>
          <Eyebrow className="mb-1 block">output</Eyebrow>
          <pre className={OUT}>{p.stdout}</pre>
        </div>
      )}
      {p.stderr && (
        <div>
          <Eyebrow className="mb-1 block">errors</Eyebrow>
          <pre className={OUT}>{p.stderr}</pre>
        </div>
      )}
    </div>
  );
}
