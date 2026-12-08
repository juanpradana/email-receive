import type { Mailbox } from "./mailbox.js";
import { ApiError, getAttachmentDownloadUrl, getRawMessageUrl } from "./api.js";

/**
 * Trigger a browser download for an authenticated API route.
 *
 * A plain `<a href>` cannot carry the Authorization header, so authenticated
 * binary endpoints (attachment + raw RFC 822) are fetched with the header and
 * handed to the browser as an object URL. The temp URL is always revoked.
 */
async function download(mailbox: Mailbox, url: string, filename: string): Promise<void> {
  const headers = new Headers();
  if (mailbox.apiKey) headers.set("authorization", `Bearer ${mailbox.apiKey}`);

  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new ApiError(res.status, "download_failed", `Download failed (HTTP ${res.status})`);
  }

  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    // Give the browser a tick to start the download before revoking.
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
}

export async function downloadAttachment(
  mailbox: Mailbox,
  messageId: string,
  attachmentId: string,
  filename: string
): Promise<void> {
  await download(mailbox, getAttachmentDownloadUrl(mailbox, messageId, attachmentId), filename || "attachment");
}

export async function downloadRawMessage(mailbox: Mailbox, messageId: string, filename?: string): Promise<void> {
  await download(mailbox, getRawMessageUrl(mailbox, messageId), filename || `${messageId}.eml`);
}

/** Copy text to the clipboard, with a legacy fallback for non-secure contexts. */
export async function copyToClipboard(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // fall through to the textarea fallback
  }

  try {
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}
