import { withBase } from "./api";

export interface DeckAt {
  project?: string;
  name: string;
}

export const enc = encodeURIComponent;
export const queryOf = (project?: string): Record<string, string> | undefined => (project ? { project } : undefined);
export const deckHref = (at: DeckAt): string => (at.project ? `/projects/${enc(at.project)}/presentations/${enc(at.name)}` : `/presentations/${enc(at.name)}`);
export const exportHref = (at: DeckAt, format: "pptx" | "pdf" | "html"): string => withBase(`/api/presentations/${enc(at.name)}/export?format=${format}${at.project ? `&project=${enc(at.project)}` : ""}`);
export const assetOf = (at: DeckAt, version: string) => (src: string): string =>
  /^(https?:|data:|blob:|\/)/i.test(src) ? src : withBase(`/api/presentations/${enc(at.name)}/file?path=${enc(src.replace(/^\.\//, ""))}${at.project ? `&project=${enc(at.project)}` : ""}&v=${enc(version)}`);
/** A deck's list key: what its chat is paired with (`about.ts`). */
export const deckKey = (at: DeckAt): string => `presentations:${at.project ?? ""}:${at.name}`;
