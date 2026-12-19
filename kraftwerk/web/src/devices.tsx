import { useMemo, useState, type ReactNode } from "react";
import qrcode from "qrcode-generator";
import { api, failure, useApi, usePairingNeeded } from "./api";
import { fmtAgo, Icon } from "./shared";
import { Button, EmptyState, Field, FormStack, Notice, Panel, PanelRow, PanelRows, TextField, Title } from "./ui";
import { locale, t, tn, tr } from "./i18n";

/**
 * Paired devices in the web UI: the pairing screen a browser on the network
 * gets until it is paired (PairingGate), and the settings panel where this
 * machine lists, pairs and unpairs devices (DevicesPanel). Pairing sets an
 * HttpOnly cookie, so after a reload the browser is a device like any other.
 */

/** A guess at the device's name for the list: "iPhone · Safari". Editable before pairing. */
function deviceGuess(): string {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : t("device");
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return browser ? `${os} · ${browser}` : os;
}

function PairScreen() {
  const [code, setCode] = useState("");
  const [name, setName] = useState(deviceGuess);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pair = async () => {
    setBusy(true);
    setError("");
    const r = await api.request("devices.pair", { body: { code, name } }).catch(() => null);
    if (r?.ok) return location.reload();
    setBusy(false);
    setError(r ? failure(r) : t("could not reach kraftwerk"));
  };
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[420px] flex-col justify-center gap-5 px-4">
      <div className="flex flex-col gap-2">
        <Icon name="phonelink_lock" className="text-[32px] text-fg-2" />
        <Title size="lg">{t("Pair this device")}</Title>
        <p className="m-0 text-sm leading-relaxed text-fg-2">
          {tr(
            "This kraftwerk runs on another machine. On that machine, run <1/> or open settings → devices, and enter the code here. You pair once; it stays paired until it is removed there.",
            null,
            <code>kraftwerk devices pair</code>
          )}
        </p>
      </div>
      <form
        className="flex flex-col gap-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          void pair();
        }}
      >
        <Field label={t("pairing code")}>
          <TextField
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="ABCD-EF23"
            autoFocus
            autoComplete="one-time-code"
            autoCapitalize="characters"
            aria-label={t("pairing code")}
            className="font-mono tracking-widest"
          />
        </Field>
        <Field label={t("name of this device")} hint={t("how it shows in the list of paired devices")}>
          <TextField value={name} onChange={(e) => setName(e.target.value)} aria-label={t("device name")} />
        </Field>
        {error && <Notice tone="bad">{error}</Notice>}
        <Button variant="primary" type="submit" busy={busy} disabled={!code.trim()}>
          {t("pair")}
        </Button>
      </form>
    </main>
  );
}

/** The app, or the pairing screen once the server said this browser is not paired. */
export function PairingGate({ children }: { children: ReactNode }) {
  return usePairingNeeded() ? <PairScreen /> : <>{children}</>;
}

/** A QR code for `text`, drawn in the text colour so it reads in light and dark. */
function QrCode({ text, size = 176 }: { text: string; size?: number }) {
  const path = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    let d = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
    return { d, n: n + 8 };
  }, [text]);
  return (
    <svg viewBox={`0 0 ${path.n} ${path.n}`} width={size} height={size} role="img" aria-label={t("pairing QR code")} className="rounded-lg bg-white text-black" shapeRendering="crispEdges">
      <path d={path.d} fill="currentColor" />
    </svg>
  );
}

/**
 * Remote access: the daemon holds a socket to the relay, and paired devices
 * reach this machine from anywhere through it, end to end encrypted.
 */
function RemoteAccess({ onError }: { onError: (e: string) => void }) {
  const relay = useApi("devices.relay", {}, { interval: 10_000 });
  const [busy, setBusy] = useState(false);
  if (!relay) return null;
  const toggle = async () => {
    setBusy(true);
    const r = await api.request("devices.setRelay", { body: { enabled: !relay.enabled } }).catch(() => null);
    setBusy(false);
    if (r && !r.ok) onError(failure(r));
  };
  const state = !relay.enabled
    ? t("off — no device can reach this machine")
    : !relay.daemon
      ? t("on — the daemon connects it (this kraftwerk is not the daemon: `kraftwerk daemon`)")
      : relay.state === "connected"
        ? relay.clients
          ? tn(relay.clients, "connected · {n} device now", "connected · {n} devices now")
          : t("connected")
        : relay.state === "error"
          ? t("not connected: {error}", { error: relay.error ?? t("unknown error") })
          : t("connecting…");
  return (
    <PanelRows>
      <PanelRow
        icon={relay.enabled ? "public" : "public_off"}
        title={t("reach this machine from anywhere")}
        data-relay={relay.enabled ? relay.state : "off"}
        action={
          <Button size="sm" busy={busy} variant={relay.enabled ? undefined : "primary"} onClick={() => void toggle()}>
            {relay.enabled ? t("turn off") : t("turn on")}
          </Button>
        }
      >
        <span className="text-xs text-fg-2">
          {relay.enabled && relay.fingerprint
            ? tr("{state} · machine key <1/> — through the kraftwerk relay, end to end encrypted: it cannot read along", { state }, <code>{relay.fingerprint}</code>)
            : t("{state} — through the kraftwerk relay, end to end encrypted: it cannot read along", { state })}
        </span>
      </PanelRow>
    </PanelRows>
  );
}

/** Settings → devices, on the machine kraftwerk runs on: who is paired, pair one more, unpair. */
export function DevicesPanel() {
  const self = useApi("devices.self", {}, { interval: 60_000 });
  const local = self?.trust === "local";
  const list = useApi("devices.list", local ? {} : null, { interval: 15_000 });
  const [pairing, setPairing] = useState<{ code: string; expiresAt: string; remote?: string } | null>(null);
  const [error, setError] = useState("");

  if (!self) return null;
  // On a paired device the panel says what this browser is, nothing more.
  if (!local) {
    return (
      <Panel title={t("devices")}>
        <PanelRows>
          <PanelRow icon="phonelink_lock" title={t("this browser is paired as “{name}”", { name: self.device?.name ?? "" })}>
            <span className="text-xs text-fg-2">{t("devices are managed on the machine kraftwerk runs on")}</span>
          </PanelRow>
        </PanelRows>
      </Panel>
    );
  }

  const newCode = async () => {
    setError("");
    const r = await api.request("devices.code").catch(() => null);
    if (r?.ok) setPairing(r.data);
    else setError(r ? failure(r) : t("could not make a code"));
  };
  const revoke = async (id: string, name: string) => {
    if (!window.confirm(t("Unpair “{name}”? It loses access at once.", { name }))) return;
    const r = await api.request("devices.revoke", { id }).catch(() => null);
    if (r && !r.ok) setError(failure(r));
  };

  return (
    <Panel title={t("devices")} actions={<Button size="sm" icon="add_link" onClick={() => void newCode()}>{t("pair a device")}</Button>}>
      {pairing && (
        <FormStack className="border-b border-line">
          <div className="flex flex-wrap items-baseline gap-3">
            <span className="font-mono text-xl font-semibold tracking-widest text-fg" aria-label={t("pairing code")}>{pairing.code}</span>
            <span className="text-xs text-fg-2">{t("once, until {time}", { time: new Date(pairing.expiresAt).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }) })}</span>
          </div>
          {pairing.remote && (
            <div className="flex flex-wrap items-center gap-4">
              <QrCode text={pairing.remote} />
              <span className="max-w-[28ch] text-sm text-fg-2">
                {tr(
                  "From anywhere: scan this with the phone's camera, or open <1>the pairing link</1> on it. It carries the code — treat it like a password.",
                  null,
                  <a href={pairing.remote} target="_blank" rel="noreferrer" />
                )}
              </span>
            </div>
          )}
          {!pairing.remote && (
            <span className="text-sm text-fg-2">
              {t("For a link and a QR code that pair a device from anywhere, turn on “reach this machine from anywhere” below, then pair again.")}
            </span>
          )}
        </FormStack>
      )}
      <RemoteAccess onError={setError} />
      {error && <div className="px-[18px] pt-3"><Notice tone="bad">{error}</Notice></div>}
      {list && list.devices.length === 0 && !pairing && <EmptyState icon="devices">{t("no paired devices — a phone or another computer can use this kraftwerk once paired")}</EmptyState>}
      {list && list.devices.length > 0 && (
        <PanelRows>
          {list.devices.map((d) => (
            <PanelRow
              key={d.id}
              icon="devices"
              title={d.name}
              data-device={d.id}
              action={<Button size="sm" variant="danger" icon="link_off" onClick={() => void revoke(d.id, d.name)} aria-label={t("unpair {name}", { name: d.name })}>{t("unpair")}</Button>}
            >
              <span className="text-xs text-fg-2">
                {t("paired {ago}", { ago: fmtAgo(d.createdAt) })} · {d.lastSeenAt ? t("last seen {ago}", { ago: fmtAgo(d.lastSeenAt) }) : t("not used yet")}
              </span>
            </PanelRow>
          ))}
        </PanelRows>
      )}
    </Panel>
  );
}
