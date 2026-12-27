import { createHash } from "node:crypto";
import { validateEvent } from "@tradeflow/contracts/events";
import { stringify } from "lossless-json";
import { modelKeys } from "../domain/normalize-model";

function withHash<T extends object>(fields: T) {
  return {
    ...fields,
    contentHash: createHash("sha256").update(JSON.stringify(fields)).digest("hex"),
  };
}

export function documentOf(input: unknown) {
  const e = validateEvent(input);
  if (e.eventType !== "AuctionSearchDocumentChanged") throw Error("INVALID_STREAM");

  const identity = { auctionId: e.auctionId, versionText: e.aggregateVersion };
  if (!e.data.visible) return withHash({ ...identity, visible: false as const });

  const d = e.data.document;

  return withHash({
    ...identity,
    visible: true as const,
    title: d.title,
    description: d.description,
    modelKeys: modelKeys(`${d.title}\n${d.description}`),
    categoryCode: d.categoryCode,
    sellerName: d.sellerName,
    city: d.city,
    status: d.status,
    publishedAt: d.publishedAt,
    startsAt: d.startsAt,
    endsAt: d.endsAt,
    startMinor: d.startMinor,
    currentMinor: d.currentMinor,
    effectiveMinor: d.currentMinor ?? d.startMinor,
    bidCount: d.bidCount,
  });
}

export type SearchDocument = ReturnType<typeof documentOf>;

export function bulkBody(docs: SearchDocument[]) {
  return docs
    .map((d) => {
      const action = stringify({
        index: { _id: d.auctionId, version: BigInt(d.versionText), version_type: "external" },
      });
      const data = d.visible
        ? {
            ...d,
            startMinor: BigInt(d.startMinor),
            currentMinor: d.currentMinor === null ? null : BigInt(d.currentMinor),
            effectiveMinor: BigInt(d.effectiveMinor),
          }
        : d;

      return `${action}\n${stringify(data)}\n`;
    })
    .join("");
}
