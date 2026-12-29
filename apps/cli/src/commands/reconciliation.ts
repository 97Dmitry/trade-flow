import type { SpawnSyncReturns } from "node:child_process";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function detail(key: unknown): boolean {
  if (typeof key !== "string" || key.length > 96 || !/^[a-z0-9_:-]+$/.test(key)) return false;

  const parts = key.split(":");
  if (parts.length === 2)
    return ["bid", "lot", "deal", "report"].includes(parts[0]) && uuid.test(parts[1]);
  if (parts.length !== 4 || parts[0] !== "control") return false;

  const [, kind, bucket, id] = parts;
  const day = kind === "turnover" && bucket.length === 7 ? `${bucket}-01` : bucket;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith("0000")) return false;

  const date = new Date(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return false;

  return (
    (kind === "activity" && uuid.test(id)) || (kind === "turnover" && /^[a-z0-9_-]{1,64}$/.test(id))
  );
}

function parse(raw: string) {
  try {
    return JSON.parse(raw);
  } catch {
    throw Error("ANALYTICS_PROTOCOL");
  }
}

// Only the compact JSON emitted by control is valid on its diagnostic channel.
export function reconciliation(
  r: SpawnSyncReturns<string>,
  report = (line: string) => console.error(line),
) {
  const failure = (r.error as NodeJS.ErrnoException | undefined)?.code;
  if (failure === "ETIMEDOUT") throw Error("ANALYTICS_TIMEOUT");
  if (failure === "ENOBUFS") throw Error("ANALYTICS_PROTOCOL");
  if (r.error || r.signal || r.status === null) throw Error("ANALYTICS_UNAVAILABLE");

  if (r.status === 0) {
    if (r.stderr || Buffer.byteLength(r.stdout) > 32 << 20) throw Error("ANALYTICS_PROTOCOL");

    const data = parse(r.stdout);
    if (!data?.counts || !data.proof) throw Error("ANALYTICS_PROTOCOL");

    return data;
  }

  if (r.status !== 1 || r.stdout || !r.stderr || Buffer.byteLength(r.stderr) > 2048)
    throw Error("ANALYTICS_PROTOCOL");

  const line = r.stderr.endsWith("\n") ? r.stderr.slice(0, -1) : r.stderr;
  const data = parse(line);
  if (!data || JSON.stringify(data) !== line) throw Error("ANALYTICS_PROTOCOL");

  const { code, conflicts, gaps, details, truncated } = data;
  if (
    Object.keys(data).length === 1 &&
    ["ANALYTICS_TIMEOUT", "ANALYTICS_UNAVAILABLE", "ANALYTICS_UNPROVEN_SOURCE"].includes(code)
  )
    throw Error(code);

  if (
    code !== "ANALYTICS_MISMATCH" ||
    Object.keys(data).length !== 5 ||
    ![conflicts, gaps].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    !Array.isArray(details) ||
    details.length > 8 ||
    typeof truncated !== "boolean" ||
    (truncated && details.length !== 8) ||
    (!details.length && !conflicts && !gaps) ||
    !details.every((key, i) => detail(key) && (!i || key > details[i - 1]))
  )
    throw Error("ANALYTICS_PROTOCOL");

  report(JSON.stringify({ code, conflicts, gaps, details, truncated }));
  throw Error("ANALYTICS_MISMATCH");
}
