import type { ComponentProps, ReactNode } from "react";
import { Button } from "./button";
import { cn } from "./cn";
import { EmptyState, Loading } from "./feedback";
import { SearchField } from "./field";
import { PaneEnd } from "./layout";
import { Tabs } from "./tabs";

/**
 * A view of the workpane that lists the things of a kind: the projects, the agents, the workflows, the routines, the
 * skills, what was made, what happened. The pane's head has their name; this puts how many there are beside it and,
 * at the head's end, the search and what makes a new one. Under it the filters, then the rows (`ListRow`), or what
 * is said while there are none.
 */
export function ListPage<T extends string>({
  view,
  className,
  count,
  search,
  actions,
  filters,
  notice,
  loading,
  empty,
  icon,
  label,
  role = "group",
  more,
  foot,
  children,
}: {
  /** The view's name in the address (`view=projects`); the tests find the page by it. */
  view: string;
  className?: string;
  /** How many there are, beside the name. */
  count?: number;
  search?: { value: string; onChange: (q: string) => void; label: string; placeholder?: string };
  /** The end of the pane's head: what makes a new one. */
  actions?: ReactNode;
  filters?: { label: string; value: T; onChange: (id: T) => void; items: ComponentProps<typeof Tabs<T>>["items"] };
  /** Over the rows: an error. */
  notice?: ReactNode;
  loading?: boolean;
  /** What it says where there is nothing to list; the rows show while this is not given. */
  empty?: ReactNode;
  /** The mark over `empty`. */
  icon?: string;
  /** The rows' name for a screen reader, and what they are together. */
  label: string;
  role?: "group" | "list";
  /** The rest of a long list, asked for by its last line. */
  more?: { label: string; onClick: () => void } | false;
  /** Under the rows. */
  foot?: ReactNode;
  children?: ReactNode;
}) {
  return (
    // places-view: the tests find a list by it and its data-view.
    <div data-view={view} className={cn("places-view mx-auto w-full max-w-[900px] px-7 pt-5 pb-10 phone:px-3", className)}>
      <PaneEnd after={count !== undefined && <span className="text-xs tabular-nums text-fg-2">{count}</span>}>
        {search && <SearchField className="w-[200px] max-w-full" value={search.value} aria-label={search.label} placeholder={search.placeholder} onChange={(e) => search.onChange(e.target.value)} />}
        {actions}
      </PaneEnd>
      {filters && <Tabs bare className="mb-2 border-b border-line" {...filters} />}
      {notice}
      {loading ? (
        <Loading />
      ) : empty ? (
        <EmptyState icon={icon} className={filters && "py-8"}>
          {empty}
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-0.5" role={role} aria-label={label}>
          {children}
          {more && (
            // list-more: the tests ask for the rest by it.
            <Button variant="quiet" size="sm" className="list-more mt-2 self-start" onClick={more.onClick}>
              {more.label}
            </Button>
          )}
        </div>
      )}
      {foot}
    </div>
  );
}
