// Decides how an attachment_url may be rendered. Attachments come from other
// users, so a link is only clickable when it is plainly safe:
//   "image" — an inline data:image/png|jpeg|gif|webp upload
//   "file"  — any other data: upload (offered as a download, never navigated to)
//   "link"  — an http(s) URL
//   null    — anything else (javascript:, vbscript:, malformed…) is not rendered as a link
export function attachmentKind(url) {
  if (!url || typeof url !== "string") return null;
  if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(url)) return "image";
  if (/^data:[^,]*;base64,/i.test(url)) return "file";
  try {
    const { protocol } = new URL(url);
    if (protocol === "http:" || protocol === "https:") return "link";
  } catch {
    // not a valid URL
  }
  return null;
}
