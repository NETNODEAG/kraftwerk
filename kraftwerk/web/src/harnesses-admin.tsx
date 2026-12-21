import { useState } from "react";
import { api, ApiRequestError, useApi, type ApiResult } from "./api";
import { fmtAgo, Icon } from "./shared";
import { Button, Hint, Notice, Page, PageHeader, Panel, Select, Tag, TextField, Loading } from "./ui";
import { t, tr } from "./i18n";

type Harness = ApiResult<"harnesses.list">["harnesses"][number];
type Kind = Harness["accepts"][number]["kind"];
type Scope = NonNullable<Harness["credential"]>["scope"];

const KIND: Record<Kind, string> = { api_key: t("API key"), subscription_token: t("subscription token") };

/** The stored credential in one line: what it is, how it ends, and where it applies (each a whole sentence). */
function storedLine(kind: Kind, scope: Scope, ending: string): string {
  if (kind === "api_key") return scope === "machine" ? t("API key ending in {ending}, for every workspace on this machine", { ending }) : t("API key ending in {ending}, for this workspace", { ending });
  return scope === "machine" ? t("subscription token ending in {ending}, for every workspace on this machine", { ending }) : t("subscription token ending in {ending}, for this workspace", { ending });
}

/** The remove button's tooltip, by what is stored and where. */
function forgetTitle(kind: Kind, scope: Scope): string {
  if (kind === "api_key") return scope === "machine" ? t("forget the API key stored for every workspace on this machine") : t("forget the API key stored for this workspace");
  return scope === "machine" ? t("forget the subscription token stored for every workspace on this machine") : t("forget the subscription token stored for this workspace");
}

/** What a harness will sign in with, in one line — and whether that is a problem. */
function signIn(h: Harness): { tone: "ok" | "neutral" | "bad"; text: string } {
  if (h.cloudKey) return { tone: "ok", text: t("{name}, kept in Kraftwerk Cloud", { name: h.cloudKey }) };
  if (h.credential) return { tone: "ok", text: storedLine(h.credential.kind, h.credential.scope, h.credential.ending) };
  if (h.env.length) return { tone: "ok", text: t("{vars} from the shell or the workspace's .env", { vars: h.env.join(", ") }) };
  if (h.login === "present") return { tone: "ok", text: t("its own login on this machine") };
  if (h.login === "absent") return { tone: "bad", text: t("nothing: no key, no token, and its CLI is not logged in here") };
  return { tone: "neutral", text: t("its own login on this machine, if there is one — a chat on it says who") };
}

/**
 * The harnesses agents run on, on one page (#/settings/harnesses): which
 * can be used on this machine and what each signs in with — an API key, a
 * subscription's token, or the CLI's own login. A key entered here stays
 * on this machine (never in the workspace's files) and is shown by its
 * last four characters only.
 */
export function HarnessesAdmin() {
  const [refresh, setRefresh] = useState(0);
  const data = useApi("harnesses.list", {}, { interval: 15_000, refresh });
  const all = data?.harnesses ?? [];
  const usable = all.filter((h) => h.available).length;

  return (
    <Page className="max-w-[860px] px-6 py-6">
      <PageHeader
        icon={<Icon name="key" className="text-[28px] text-fg-2" />}
        title={t("Harnesses")}
        sub={data ? t("{usable} of {total} usable here · keys stay on this machine", { usable, total: all.length }) : undefined}
      />
      {!data ? (
        <Panel>
          <Loading />
        </Panel>
      ) : (
        <div className="flex flex-col gap-4">
          {all.map((h) => (
            <HarnessCard key={h.id} h={h} inCloud={data.keysInCloud} onChanged={() => setRefresh((n) => n + 1)} />
          ))}
        </div>
      )}
    </Page>
  );
}

function HarnessCard({ h, inCloud, onChanged }: { h: Harness; inCloud: boolean; onChanged: () => void }) {
  const s = signIn(h);
  return (
    <Panel
      title={h.label}
      actions={
        <>
          {h.adapter && <Tag title={t("its adapter comes with kraftwerk: chats and agents with protocol: acp")}>{t("bundled {version}", { version: h.adapter.version })}</Tag>}
          {h.cli && <Tag title={h.cli.path}>{t("{command} on the PATH", { command: h.cli.command })}</Tag>}
          {!h.available && <Tag tone="bad">{t("not installed")}</Tag>}
        </>
      }
    >
      <div className="flex flex-col gap-3 px-[18px] py-3.5" data-harness={h.id}>
        {!h.available && (
          <Notice tone="bad">
            {tr("Not usable on this machine: install its CLI (<1>{needs}</1>) and log in with it.", { needs: h.needs ?? "" }, <code />)}
          </Notice>
        )}
        <div className="flex flex-col gap-1">
          <span className="text-2xs tracking-[0.5px] text-fg-2 uppercase">{t("signs in with")}</span>
          <span className="flex flex-wrap items-center gap-2 text-sm">
            <Tag tone={s.tone}>{h.cloudKey ? "Kraftwerk Cloud" : h.credential ? KIND[h.credential.kind] : h.env.length ? t("environment") : h.login === "absent" ? t("not signed in") : t("CLI login")}</Tag>
            <span>{s.text}</span>
            {h.credential && !h.cloudKey && <span className="text-fg-2">· {t("set {ago}", { ago: fmtAgo(new Date(h.credential.setAt).toISOString()) })}</span>}
          </span>
          {h.seen && (
            <span className="text-xs text-fg-2">
              {h.seen.kind === "none"
                ? t("Last chat ({ago}): not signed in", { ago: fmtAgo(new Date(h.seen.at).toISOString()) })
                : t("Last chat ({ago}): {who}", { ago: fmtAgo(new Date(h.seen.at).toISOString()), who: [h.seen.email ?? h.seen.label, h.seen.organization, h.seen.plan].filter(Boolean).join(" · ") })}
              {h.seen.detail ? ` — ${h.seen.detail}` : ""}
            </span>
          )}
        </div>
        {h.accepts.length > 0 && inCloud ? <CloudKeysHint h={h} onChanged={onChanged} /> : h.accepts.length > 0 ? <CredentialForm h={h} onChanged={onChanged} /> : <Hint>{t("It signs in with its own CLI only; there is nothing to store for it here.")}</Hint>}
      </div>
    </Panel>
  );
}

/** In a sandbox whose keys the cloud keeps: none is entered here, one stored here before can still go. */
function CloudKeysHint({ h, onChanged }: { h: Harness; onChanged: () => void }) {
  const [error, setError] = useState("");
  const forget = (scope: Scope): void => {
    setError("");
    api.call("harnesses.removeCredential", { id: h.id, query: { scope } }).then(onChanged, () => setError(t("could not save")));
  };
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3">
      <Hint>{t("This workspace's keys are kept encrypted in Kraftwerk Cloud: an owner sets them in the team's API keys tab there.")}</Hint>
      {h.credential && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>{t("A key from before is still stored unencrypted on this machine.")}</span>
          <Button type="button" onClick={() => forget(h.credential!.scope)} title={forgetTitle(h.credential.kind, h.credential.scope)}>{t("remove")}</Button>
        </div>
      )}
      {error && <Notice tone="bad">{error}</Notice>}
    </div>
  );
}

function CredentialForm({ h, onChanged }: { h: Harness; onChanged: () => void }) {
  const [kind, setKind] = useState<Kind>(h.credential?.kind ?? h.accepts[0].kind);
  const [scope, setScope] = useState<Scope>(h.credential?.scope ?? "workspace");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const spec = h.accepts.find((a) => a.kind === kind) ?? h.accepts[0];

  async function run(fn: () => Promise<unknown>): Promise<void> {
    setBusy(true);
    setError("");
    try {
      await fn();
      setValue("");
      onChanged();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : t("could not save"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-2 border-t border-line pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) void run(() => api.call("harnesses.setCredential", { id: h.id, body: { kind, value, scope } }));
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        {h.accepts.length > 1 && (
          <Select aria-label={t("what to store")} value={kind} onChange={(e) => setKind(e.target.value as Kind)} className="w-auto">
            {h.accepts.map((a) => (
              <option key={a.kind} value={a.kind}>{a.label}</option>
            ))}
          </Select>
        )}
        <TextField
          type="password"
          autoComplete="off"
          spellCheck={false}
          aria-label={t("{what} for {harness}", { what: spec.label, harness: h.label })}
          placeholder={h.credential ? t("paste a new one") : t("paste the {what}", { what: spec.label })}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="min-w-[220px] flex-1 font-mono"
        />
        <Select aria-label={t("where it applies")} value={scope} onChange={(e) => setScope(e.target.value as Scope)} className="w-auto">
          <option value="workspace">{t("this workspace")}</option>
          <option value="machine">{t("every workspace here")}</option>
        </Select>
        <Button variant="primary" type="submit" disabled={busy || !value.trim()}>{h.credential ? t("replace") : t("save")}</Button>
        {h.credential && (
          <Button
            type="button"
            disabled={busy}
            onClick={() => void run(() => api.call("harnesses.removeCredential", { id: h.id, query: { scope: h.credential!.scope } }))}
            title={forgetTitle(h.credential.kind, h.credential.scope)}
          >
            {t("remove")}
          </Button>
        )}
      </div>
      <Hint>{spec.hint} {t("It is kept on this machine, outside the workspace's files, and used by the next chat or run.")}</Hint>
      {error && <Notice tone="bad">{error}</Notice>}
    </form>
  );
}
