import { t } from "../i18n";
import type { ReactNode } from "react";
import { Link } from "../shared";
import { cn } from "./cn";

/*
 * A table of things, one per row: the admin's lists under Settings
 * (workflows, skills, apps, boards, routines, knowledge, projects). Set it
 * in a <Panel>; it scrolls sideways on a narrow screen.
 */

/** The table and its head. `name` is its class, a hook for tests ("workflows-admin"). An empty column name is a column of actions. */
export function Table({ name, columns, children }: { name?: string; columns: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className={cn(name, "w-full border-collapse text-sm")}>
        <thead>
          <tr className="text-left text-2xs tracking-[0.5px] text-fg-2 uppercase [&>th]:px-[18px] [&>th]:py-2.5 [&>th]:font-medium">
            {columns.map((c, i) => (c ? <th key={i}>{c}</th> : <th key={i} aria-label={t("actions")} />))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** A row. `dim` greys out what is paused or archived; data-* attributes name the row for tests. */
export function Tr({ dim, children, ...data }: { dim?: boolean; children: ReactNode } & { [k: `data-${string}`]: string | undefined }) {
  return (
    <tr className={cn("border-t border-line align-top [&>td]:px-[18px] [&>td]:py-3", dim && "opacity-60")} {...data}>
      {children}
    </tr>
  );
}

/** A row's first cell: the thing's name as a link to it, tags beside the name, a grey line under it. */
export function TitleCell({
  href,
  title,
  tags,
  sub,
  subTitle,
  wide,
}: {
  href: string;
  title: ReactNode;
  tags?: ReactNode;
  sub?: ReactNode;
  /** Tooltip of the line under the name; with it the line is cut to one line (a path). */
  subTitle?: string;
  wide?: boolean;
}) {
  return (
    <td className={wide ? "max-w-[420px]" : "max-w-[340px]"}>
      <Link href={href} className="flex min-w-0 flex-col gap-0.5 text-fg no-underline hover:text-accent">
        <span className="flex items-center gap-2 font-medium">
          {title} {tags}
        </span>
        {sub && (
          <span className={cn("text-xs text-fg-2", subTitle ? "truncate" : "line-clamp-2")} title={subTitle}>
            {sub}
          </span>
        )}
      </Link>
    </td>
  );
}

/** Agents as links, one per line: who uses a skill, an app, a bundle. Nothing while they load, a dash when there are none. */
export function AgentLinks({ agents }: { agents?: Array<{ slug: string; name: string; emoji?: string }> }) {
  if (!agents) return null;
  if (agents.length === 0) return <>—</>;
  return (
    <>
      {agents.map((a) => (
        <div key={a.slug}>
          <Link href={`/agents/${encodeURIComponent(a.slug)}`}>
            {a.emoji || "🤖"} {a.name}
          </Link>
        </div>
      ))}
    </>
  );
}
