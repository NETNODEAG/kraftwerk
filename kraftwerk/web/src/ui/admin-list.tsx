import { t } from "../i18n";
import type { ReactNode } from "react";
import { Icon } from "../shared";
import { EmptyState, Loading } from "./feedback";
import { SearchField } from "./field";
import { Page, PageHeader, Panel } from "./layout";
import { Table } from "./table";

/**
 * An overview under Settings: every workflow, skill, app, board, routine,
 * bundle or project of the workspace as a table, with a filter and the
 * button that makes a new one. The screen filters and sorts; this draws the
 * page around its rows and says so when there is nothing to show.
 */
export function AdminList({
  icon,
  title,
  sub,
  filterLabel,
  q,
  onQ,
  tools,
  action,
  notice,
  loading,
  total,
  shown,
  empty,
  noMatch,
  name,
  columns,
  children,
}: {
  icon: string;
  title: string;
  sub?: string;
  /** The filter field's name for a screen reader: "filter apps". */
  filterLabel: string;
  q: string;
  onQ: (q: string) => void;
  /** Before the filter: another way to narrow the list ("show archived"). */
  tools?: ReactNode;
  /** The button that makes a new one. */
  action?: ReactNode;
  /** Between the head and the table: an error. */
  notice?: ReactNode;
  loading: boolean;
  /** How many there are, and how many of them the filter leaves. */
  total: number;
  shown: number;
  /** What it says when there are none at all, and when the filter leaves none. */
  empty: ReactNode;
  noMatch: ReactNode;
  /** The table's class, a hook for tests, and its column names. */
  name: string;
  columns: string[];
  /** The rows. */
  children: ReactNode;
}) {
  return (
    <Page className="max-w-[1160px] px-6 py-6">
      <PageHeader
        icon={<Icon name={icon} className="text-[28px] text-fg-2" />}
        title={title}
        sub={sub}
        actions={
          <>
            {tools}
            {total > 0 && <SearchField size="md" aria-label={filterLabel} placeholder={t("Filter")} value={q} onChange={(e) => onQ(e.target.value)} className="w-[200px]" />}
            {action}
          </>
        }
      />
      {notice}
      <Panel>
        {loading ? (
          <Loading />
        ) : total === 0 ? (
          <EmptyState icon={icon}>{empty}</EmptyState>
        ) : shown === 0 ? (
          <EmptyState>{noMatch}</EmptyState>
        ) : (
          <Table name={name} columns={columns}>
            {children}
          </Table>
        )}
      </Panel>
    </Page>
  );
}
