import { useEffect } from "react";
import { link } from "./about";
import { sendFirst, startChat } from "./chat-card";
import { FocusFrame, findChatAbout, useFocusChat } from "./focus-page";
import { navigate } from "./shared";
import { WorkflowView, type WorkflowTab } from "./workflow-view";
import { Loading } from "./ui";
import { t } from "./i18n";

/**
 * A workflow's page (#/workflows/<slug>) is its focus mode: its own view
 * (`WorkflowView`: the request box and the board, the designer, the runs)
 * with the chat about it beside it. The list of workflows is a view of the
 * workpane (rail.tsx), where a bare #/workflows leads.
 */
export function WorkflowsScreen({ slug, tab }: { slug?: string; tab: WorkflowTab }) {
  useEffect(() => {
    if (!slug) navigate("/?view=workflows", { replace: true, leave: true });
  }, [slug]);
  if (!slug) return <Loading />;
  return <OneWorkflow key={slug} slug={slug} tab={tab} />;
}

function OneWorkflow({ slug, tab }: { slug: string; tab: WorkflowTab }) {
  const thing = `workflows:${slug}`;
  const chat = useFocusChat(thing);
  const about = `This chat is about the workflow "${slug}" (workflow:${slug}).`;
  /** Say something to the agent beside the workflow; the first time, that starts its chat. Throws what went wrong. */
  const tell = async (text: string): Promise<void> => {
    const id = chat.id ?? (chat.loading ? await findChatAbout(thing) : undefined);
    if (id) {
      const failed = await sendFirst(id, text);
      if (failed) throw new Error(failed);
      chat.pick(id);
    } else {
      const r = await startChat({ text: `${about}\n\n${text}` });
      if ("error" in r) throw new Error(r.error);
      void link(r.id, thing);
      chat.pick(r.id);
    }
    chat.setOpen(true);
  };
  return (
    <FocusFrame
      thing={thing}
      chat={chat}
      label={t("Workflow {slug}", { slug })}
      about={about}
      empty={t("Say what to change in this workflow or ask how it works: “add a review step”, “why did the last run fail?”.")}
    >
      <WorkflowView slug={slug} tab={tab} tell={tell} />
    </FocusFrame>
  );
}
