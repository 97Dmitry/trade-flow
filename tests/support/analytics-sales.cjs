const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { validateEvent } = require("./apps.cjs").api("@tradeflow/contracts/events");

function duplicateSale(events) {
  const ids = new Map();

  return JSON.parse(JSON.stringify(events), (key, value) => {
    if (!value || !["eventId", "auctionId", "bidId", "dealId", "winningBidId"].includes(key))
      return value;
    if (!ids.has(value)) ids.set(value, randomUUID());

    return ids.get(value);
  });
}

// Каждое поколение получает только одну версию ставки. Различаются ровно
// участник и продавец проигравшей ставки, остальные связи сохранены.
function sellerHistory(f, first) {
  const [x, y, z] = f.accounts.slice(0, 3).map((a) => a.orgId);

  assert.equal(new Set([x, y, z]).size, 3);
  const clean = duplicateSale(first);

  for (const { eventType, data } of clean) {
    if (data.snapshot) data.snapshot.sellerOrgId = y;
    if (eventType === "BidAccepted") data.bidderOrgId = data.ordinal === 2 ? x : z;

    if (eventType === "DealSettled") {
      data.sellerOrgId = y;
      data.buyerOrgId = z;
    }
  }

  const damaged = structuredClone(clean);
  const { data } = damaged.find((e) => e.data.ordinal === 2);

  data.bidderOrgId = y;
  data.snapshot.sellerOrgId = x;
  for (const event of [...first, ...clean, ...damaged]) validateEvent(event);
  assert.equal(
    new Set([...first, ...damaged].map((e) => e.eventId)).size,
    first.length + damaged.length,
  );

  return { clean, damaged };
}

module.exports = { duplicateSale, sellerHistory };
