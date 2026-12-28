import { api } from "./api";
import type { FileEntry } from "./types";

/**
 * A file handed on from the browser: to the system's share menu, or to the clipboard. What each can take
 * decides whether its button is there (files.tsx).
 */

/** What Chrome shares, by extension, under the type it wants to see (its share_service_impl.cc). Safari takes any file. */
const SHARED: Record<string, string> = {
  avif: "image/avif", bmp: "image/bmp", css: "text/css", csv: "text/csv", flac: "audio/flac", gif: "image/gif", htm: "text/html", html: "text/html",
  ico: "image/x-icon", jpeg: "image/jpeg", jpg: "image/jpeg", m4a: "audio/x-m4a", m4v: "video/mp4", mp3: "audio/mpeg", mp4: "video/mp4", mpeg: "video/mpeg", mpg: "video/mpeg",
  oga: "audio/ogg", ogg: "audio/ogg", ogv: "video/ogg", opus: "audio/ogg", pdf: "application/pdf", png: "image/png", svg: "image/svg+xml", text: "text/plain",
  tif: "image/tiff", tiff: "image/tiff", txt: "text/plain", wav: "audio/wav", weba: "audio/webm", webm: "video/webm", webp: "image/webp",
};
/** The file is read into the page first; beyond this the download is the better way. */
const SHARE_MAX = 50 * 1024 * 1024;
const TEXT_MAX = 2_000_000;

const extOf = (name: string): string => (name.includes(".") ? name.split(".").pop()!.toLowerCase() : "");
const mimeOf = (e: FileEntry): string => (e.mime ?? "").split(";")[0].trim();
const shareType = (e: FileEntry): string => SHARED[extOf(e.name)] ?? mimeOf(e);
const chromium = (): boolean =>
  !!(navigator as { userAgentData?: { brands?: { brand: string }[] } }).userAgentData?.brands?.some((b) => b.brand === "Chromium");

/** Whether the system's share menu takes this file. Chrome's `canShare` does not say no to a type it then refuses, hence the list. */
export function canShare(e: FileEntry): boolean {
  if (e.type !== "file" || (e.size ?? 0) > SHARE_MAX || typeof navigator.canShare !== "function") return false;
  if (chromium() && !(extOf(e.name) in SHARED)) return false;
  return navigator.canShare({ files: [new File([], e.name, { type: shareType(e) })] });
}

async function read(url: string): Promise<Blob> {
  // oxlint-disable-next-line kw/typed-api -- a file's bytes, not an answer of the API
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? r.statusText);
  return r.blob();
}

/** The file as the share menu gets it. */
export const shareFile = async (e: FileEntry, url: string): Promise<File> => new File([await read(url)], e.name, { type: shareType(e) });

/**
 * How this browser copies the file: "file" — the daemon puts the file itself on this Mac's clipboard (`here`,
 * the listing's `clipboard`); elsewhere the browser can only put a picture or a text there. Null: not at all.
 */
export type CopyAs = "file" | "picture" | "text";
export function copyAs(e: FileEntry, here: boolean): CopyAs | null {
  if (e.type !== "file") return null;
  if (here) return "file";
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return null;
  const mime = mimeOf(e);
  if (/^image\/(png|jpeg|gif|webp|avif|svg\+xml)$/.test(mime)) return "picture";
  return /^text\/|json|yaml|xml$/.test(mime) && !/officedocument/.test(mime) && (e.size ?? 0) <= TEXT_MAX ? "text" : null;
}

/** Any picture the browser shows, as the PNG its clipboard takes. */
async function asPng(url: string): Promise<Blob> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext("2d")!.drawImage(img, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("no picture"))), "image/png"));
}

export async function copyFile(e: FileEntry, scope: string, url: string, as: CopyAs): Promise<void> {
  if (as === "file") {
    const r = await api.request("files.copy", { body: { scope, path: e.path } });
    if (!r.ok) throw new Error(r.error);
    return;
  }
  // The content is handed over as a promise: Safari takes it only from within the click.
  const item: Record<string, Promise<Blob>> =
    as === "picture"
      ? { "image/png": e.mime === "image/png" ? read(url).then((b) => new Blob([b], { type: "image/png" })) : asPng(url) }
      : { "text/plain": read(url).then(async (b) => new Blob([await b.text()], { type: "text/plain" })) };
  await navigator.clipboard.write([new ClipboardItem(item)]);
}
