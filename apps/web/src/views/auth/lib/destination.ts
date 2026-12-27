export function destination(current: URL) {
  const next = current.searchParams.get("next");
  if (!next?.startsWith("/") || next.startsWith("//") || /[\\\t\r\n]/.test(next)) return "/market";

  const url = new URL(next, current.origin);
  if (url.origin !== current.origin || url.username || url.password) return "/market";
  url.hash = url.pathname === "/invite" ? current.hash : "";

  return url.href;
}
