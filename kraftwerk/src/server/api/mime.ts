/** Content types by extension, for files served as themselves. */
export const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".pdf": "application/pdf",
  ".json": "application/json; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/**
 * Headers for a file from outside that is served as itself: a page, an SVG or XML renders without scripts,
 * in an origin of its own, so nothing in it can call the API as the person looking at it.
 * (Not on PDFs and media: a sandboxed document cannot show the browser's PDF viewer.)
 */
export const inert = (mime: string): Record<string, string> =>
  /^(text\/html|image\/svg|text\/xml|application\/xml)/.test(mime) ? { "content-security-policy": "sandbox" } : {};
