import { useEffect } from "react";
import { FocusPage } from "./focus-page";
import { navigate } from "./shared";
import { WorkflowView, type WorkflowTab } from "./workflow-view";
import { Loading } from "./ui";
import { t } from "./i18n";

/**
 * A workflow's page (#/workflows/<slug>) is its focus mode: its own view
 * (`WorkflowView`: the request box and the board, details, runs) with the
 * chat about it beside it. The list of workflows is the workspace's list
 * and the admin's (#/settings/workflows), where a bare #/workflows leads.
 */
export function WorkflowsScreen({ slug, tab }: { slug?: string; tab: WorkflowTab }) {
  useEffect(() => {
    if (!slug) navigate("/settings/workflows", { replace: true });
  }, [slug]);
  if (!slug) return <Loading />;
  return (
    <FocusPage
      key={slug}
      thing={`workflows:${slug}`}
      label={t("Workflow {slug}", { slug })}
      about={`This chat is about the workflow "${slug}" (workflow:${slug}).`}
      empty={t("Say what to change in this workflow or ask how it works: “add a review step”, “why did the last run fail?”.")}
    >
      <WorkflowView key={slug} slug={slug} tab={tab} />
    </FocusPage>
  );
}
