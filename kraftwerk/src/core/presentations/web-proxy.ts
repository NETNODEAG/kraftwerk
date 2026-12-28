import dns from "node:dns/promises";
import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";

/**
 * The way out for the browser that draws a deck (browser.ts): a forward
 * proxy on loopback that connects to the web and to nothing else. A deck is
 * written by agents, its slides frame pages and load pictures, and the
 * drawing is a file someone downloads — so whatever the browser asks for
 * must not be this machine or its network, where a request from here is
 * "this machine" (the daemon, a router's admin page, a cloud's metadata
 * address).
 *
 * Judging the address a slide names is not enough, and was what stood here
 * before: a name can mean this machine without looking like it
 * (`localhost.`, `[::ffff:7f00:1]`, a public name whose record points at
 * 127.0.0.1), and a page on the web can answer with a redirect to it — the
 * browser follows, and nothing of ours saw the second address. Here every
 * connection the browser makes, each hop of a redirect included, is one this
 * proxy makes for it: the name is resolved here, every address it has must
 * be the web's, and the connection goes to the address that was judged — not
 * to the name again, so a record that changes between the look and the
 * connection changes nothing.
 */

/** This machine and its network, by address: loopback, private and link-local ranges, what carries an IPv4 address inside, multicast. */
const OWN = new net.BlockList();
for (const [prefix, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const)
  OWN.addSubnet(prefix, bits, "ipv4");
for (const [prefix, bits] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["2001::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const)
  OWN.addSubnet(prefix, bits, "ipv6");

/** Whether `ip` (a literal, no brackets) is this machine or its network. An IPv4 address written as IPv6 (`::ffff:7f00:1`) is the IPv4 one. */
export function ownAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return OWN.check(ip, "ipv4");
  if (family === 6) return OWN.check(ip, "ipv6");
  return true; // not an address: nothing to connect to
}

export interface WebProxyOptions {
  /** A name's addresses (default: the system's resolver). */
  lookup?: (host: string) => Promise<{ address: string; family: number }[]>;
  /** Whether an address is not the web's (default: `ownAddress`). Tests stand a local server in for the web. */
  own?: (ip: string) => boolean;
}

export interface WebProxy {
  /** `http://127.0.0.1:<port>`, as a browser's proxy setting takes it. */
  url: string;
  close(): Promise<void>;
}

const bare = (host: string): string => host.replace(/^\[|\]$/g, "").replace(/\.$/, "");

/** Start the proxy on a free loopback port. */
export async function startWebProxy(opts: WebProxyOptions = {}): Promise<WebProxy> {
  const own = opts.own ?? ownAddress;
  const lookup = opts.lookup ?? ((host: string) => dns.lookup(host, { all: true, verbatim: true }));

  /** The address to connect to for `host`, or null when it is not the web's — any one of its addresses is enough to refuse. */
  const webAddress = async (host: string): Promise<{ address: string; family: number } | null> => {
    const name = bare(host);
    if (!name) return null;
    const literal = net.isIP(name);
    const found = literal ? [{ address: name, family: literal }] : await lookup(name).catch(() => []);
    if (!found.length || found.some((a) => own(a.address))) return null;
    return found[0];
  };

  const sockets = new Set<Duplex>();
  const track = <S extends Duplex>(s: S): S => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
    return s;
  };

  // http://…: the browser sends the whole address; the request is made again from here.
  const server = http.createServer((req, res) => {
    void (async () => {
      let target: URL;
      try {
        target = new URL(req.url ?? "");
      } catch {
        res.writeHead(400);
        return void res.end();
      }
      if (target.protocol !== "http:") {
        res.writeHead(400);
        return void res.end();
      }
      const to = await webAddress(target.hostname);
      if (!to) {
        res.writeHead(403, { "content-type": "text/plain" });
        return void res.end("not the web");
      }
      const headers: http.OutgoingHttpHeaders = { ...req.headers, host: target.host };
      delete headers["proxy-connection"];
      delete headers["proxy-authorization"];
      const out = http.request({ host: to.address, family: to.family, port: target.port || 80, method: req.method, path: target.pathname + target.search, headers, setHost: false }, (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      });
      out.on("error", () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      req.pipe(out);
    })().catch(() => res.destroy());
  });

  // https://… (and a socket): CONNECT host:port, then bytes both ways. The proxy sees where, not what.
  server.on("connect", (req, client: Duplex, head: Buffer) => {
    track(client);
    client.on("error", () => {});
    void (async () => {
      const m = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(req.url ?? "");
      const to = m ? await webAddress(m[1]) : null;
      if (!m || !to) return void client.end("HTTP/1.1 403 Forbidden\r\nconnection: close\r\n\r\n");
      const up = track(net.connect({ host: to.address, family: to.family, port: Number(m[2]) }));
      up.setTimeout(15_000, () => up.destroy(new Error("no answer")));
      up.on("connect", () => {
        up.setTimeout(0);
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) up.write(head);
        up.pipe(client);
        client.pipe(up);
      });
      up.on("error", () => client.destroy());
      client.on("close", () => up.destroy());
    })().catch(() => client.destroy());
  });
  server.on("connection", (s) => track(s));

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
}
