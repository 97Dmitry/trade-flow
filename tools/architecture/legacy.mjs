// Только до появления libs/backend. Сохраняет ограничения исходного boundaries.test.cjs.
export function oldBoundary(from, to) {
  const [a] = from.split("/");
  const [b] = to.split("/");
  if (a === b) return;
  if (
    (a === "ledger" && b === "auction") ||
    (a === "auction" && b === "realtime") ||
    (a === "core" && !["common", "data-source.ts"].includes(b)) ||
    b === "tools"
  )
    return "запрещённое направление: используйте порт модуля";
  if (
    !to.includes("/") ||
    /^[^/]+\/index\.ts$/.test(to) ||
    (from.endsWith(".module.ts") && /^[^/]+\/[^/]+\.module\.ts$/.test(to)) ||
    /^(common\/(types|constants|page|cursor|receipt|filters\/http-exception.filter)|core\/(config|telemetry))(\/index)?\.ts$/.test(
      to,
    ) ||
    (from === "worker.ts" && to === "metrics/worker.ts") ||
    (from === "main.ts" && to === "metrics/http.ts")
  )
    return;

  return `используйте публичный API ${b}/index.ts`;
}
