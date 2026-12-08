/**
 * Renders an inbound `text/html` body into a self-contained document that is
 * safe to drop into a sandboxed iframe.
 *
 * Defence in depth: this sanitizer removes active content, an embedded CSP
 * forbids scripts/forms/remote requests, and the caller also mounts the frame
 * without `allow-scripts`. Remote images are stripped down to a transparent
 * pixel unless the reader explicitly asks to load them, so tracking pixels do
 * not fire on open.
 */

const TRANSPARENT_PIXEL =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const BASE_STYLE = `
html, body { margin: 0; padding: 0; }
body {
  font: 14px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  color: #16181d; background: #ffffff; padding: 16px; word-break: break-word;
  -webkit-text-size-adjust: 100%;
}
img { max-width: 100%; height: auto; }
table { max-width: 100%; border-collapse: collapse; }
pre { white-space: pre-wrap; }
a { color: #1d4ed8; }
blockquote { margin: 0 0 0 12px; padding-left: 12px; border-left: 2px solid #d4d4d8; color: #52525b; }
`;

export interface RenderHtmlOptions {
  /** `cid:` content-id → URL that serves the inline part. */
  inlineImages?: Map<string, string>;
  /** When false, remote (http/https) images are replaced with a 1×1 pixel. */
  allowRemoteImages?: boolean;
}

function stripTags(html: string, tags: string[]): string {
  let output = html;
  for (const tag of tags) {
    output = output.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "gi"), "");
    output = output.replace(new RegExp(`<${tag}\\b[^>]*\\/?>`, "gi"), "");
  }
  return output;
}

function stripEventHandlers(html: string): string {
  return html.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
}

function neutralizeDangerousUrls(html: string): string {
  return html
    .replace(/(\b(?:href|src|action|formaction|poster)\s*=\s*)(?:"|')?\s*(?:javascript|vbscript|data:text\/html)[^"'>\s]*(?:"|')?/gi, '$1"#"')
    .replace(/(\bstyle\s*=\s*)(?:"|')([^"']*)(?:"|')/gi, (_match, prefix: string, style: string) => {
      const cleaned = style.replace(/(?:expression|javascript|behaviou?r)\s*[:(]/gi, "");
      return `${prefix}"${cleaned}"`;
    });
}

function rewriteInlineImages(html: string, inlineImages: Map<string, string>): string {
  if (inlineImages.size === 0) {
    return html.replace(/(\bsrc\s*=\s*)(?:"|')?\s*cid:[^"'>\s]+(?:"|')?/gi, '$1"' + TRANSPARENT_PIXEL + '"');
  }
  return html.replace(/(\bsrc\s*=\s*)(?:"|')?\s*cid:([^"'>\s]+)(?:"|')?/gi, (match, prefix: string, cid: string) => {
    const decoded = decodeURIComponent(cid).replace(/^<|>$/g, "");
    const url = inlineImages.get(decoded) ?? inlineImages.get(cid);
    // `&` must be escaped inside an attribute value or the query string breaks.
    return url ? `${prefix}"${url.replace(/&/g, "&amp;")}"` : `${prefix}"${TRANSPARENT_PIXEL}"`;
  });
}

function blockRemoteImages(html: string): string {
  return html
    .replace(
      /(\b(?:src|srcset)\s*=\s*)(?:"|')?\s*https?:\/\/[^"'>\s]+(?:"|')?/gi,
      '$1"' + TRANSPARENT_PIXEL + '"',
    )
    .replace(/(\bbackground\s*=\s*)(?:"|')?\s*https?:\/\/[^"'>\s]+(?:"|')?/gi, '$1"' + TRANSPARENT_PIXEL + '"')
    // CSS url(http…) inside style attributes would still hit img-src, but strip
    // it eagerly so the DOM never holds a live tracking URL.
    .replace(/url\(\s*(?:"|')?https?:\/\/[^)"']*(?:"|')?\s*\)/gi, "none");
}

function contentSecurityPolicy(allowRemoteImages: boolean): string {
  const imgSources = allowRemoteImages ? "'self' data: blob: https: http:" : "'self' data:";
  return [
    "default-src 'none'",
    `img-src ${imgSources}`,
    "style-src 'unsafe-inline' 'self'",
    "font-src 'self' data:",
    "media-src 'none'",
    "script-src 'none'",
    "connect-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
}

export function renderEmailHtml(raw: string, options: RenderHtmlOptions = {}): string {
  const allowRemoteImages = options.allowRemoteImages ?? false;
  const inlineImages = options.inlineImages ?? new Map<string, string>();

  const bodyMatch = raw.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  let body = bodyMatch?.[1] ?? raw;

  const styles = Array.from(raw.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi))
    .map((match) => match[1] ?? "")
    .join("\n");

  body = body.replace(/<\/?(?:html|head|body)\b[^>]*>/gi, "");
  body = stripTags(body, [
    "script",
    "iframe",
    "object",
    "embed",
    "applet",
    "link",
    "meta",
    "base",
    "form",
    "input",
    "textarea",
    "select",
    "button",
    "noscript",
  ]);
  body = stripEventHandlers(body);
  body = neutralizeDangerousUrls(body);
  body = rewriteInlineImages(body, inlineImages);
  if (!allowRemoteImages) body = blockRemoteImages(body);

  const csp = contentSecurityPolicy(allowRemoteImages);

  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${csp}">`,
    '<meta name="referrer" content="no-referrer">',
    '<meta name="color-scheme" content="light">',
    `<style>${BASE_STYLE}</style>`,
    styles ? `<style>${styles}</style>` : "",
    `</head><body>${body}</body></html>`,
  ].join("");
}
