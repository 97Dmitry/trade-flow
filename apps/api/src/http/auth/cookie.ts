export const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
export const localDemo =
  process.env.TRADEFLOW_MODE === "demo" &&
  allowedOrigins.length > 0 &&
  allowedOrigins.every((o) => /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(o));
const name = localDemo ? "tf_demo_session" : "__Host-session_id";

export function cookie(token: string) {
  return `${name}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? 43200 : 0}${localDemo ? "" : "; Secure"}`;
}

export function sessionToken(header?: string) {
  const matches = header
    ?.split(";")
    .map((v) => v.trim())
    .filter((v) => v.startsWith(name + "="));
  const token = matches?.length === 1 ? matches[0].slice(name.length + 1) : "";

  return /^[0-9a-f]{64}$/.test(token) ? token : undefined;
}
