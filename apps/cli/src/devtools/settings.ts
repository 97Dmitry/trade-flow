const active = {
  count: 12,
  minutes: 30,
  bidding: true,
  publishing: true,
  bidMinSeconds: 2,
  bidMaxSeconds: 5,
  lotMinSeconds: 25,
  lotMaxSeconds: 50,
  minStartMinor: "350000",
  maxStartMinor: "16000000",
  minDurationMinutes: 3,
  maxDurationMinutes: 8,
  ownerShare: 60,
  bidsPerLot: 12,
  maxSteps: 3,
  maxBidMinor: "1000000000",
};

export type Settings = typeof active;
export const presets = {
  calm: {
    ...active,
    count: 4,
    bidMinSeconds: 10,
    bidMaxSeconds: 25,
    lotMinSeconds: 90,
    lotMaxSeconds: 150,
    minDurationMinutes: 6,
    maxDurationMinutes: 15,
    bidsPerLot: 6,
    maxSteps: 1,
  },
  active,
  rush: {
    ...active,
    count: 50,
    bidMinSeconds: 1,
    bidMaxSeconds: 2,
    lotMinSeconds: 8,
    lotMaxSeconds: 18,
    minDurationMinutes: 2,
    maxDurationMinutes: 5,
    ownerShare: 50,
    bidsPerLot: 24,
    maxSteps: 5,
  },
};

function integer(n: unknown, min: number, max: number) {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= min && n <= max;
}

function amount(value: unknown, max: bigint) {
  return typeof value === "string" && /^[1-9]\d{2,9}$/.test(value) && BigInt(value) <= max;
}

export function parseSettings(input: unknown): Settings | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;

  const keys = Object.keys(active);
  if (Object.keys(input).length !== keys.length || !keys.every((key) => Object.hasOwn(input, key)))
    return null;

  const s = input as Settings;
  if (
    !integer(s.count, 1, 100) ||
    !integer(s.minutes, 1, 30) ||
    typeof s.bidding !== "boolean" ||
    typeof s.publishing !== "boolean" ||
    !(s.bidding || s.publishing) ||
    !integer(s.bidMinSeconds, 1, 300) ||
    !integer(s.bidMaxSeconds, s.bidMinSeconds, 300) ||
    !integer(s.lotMinSeconds, 5, 900) ||
    !integer(s.lotMaxSeconds, s.lotMinSeconds, 900) ||
    !integer(s.minDurationMinutes, 2, 120) ||
    !integer(s.maxDurationMinutes, s.minDurationMinutes, 120) ||
    !integer(s.ownerShare, 0, 100) ||
    !integer(s.bidsPerLot, 1, 30) ||
    !integer(s.maxSteps, 1, 5) ||
    !amount(s.minStartMinor, 1_000_000_000n) ||
    !amount(s.maxStartMinor, 1_000_000_000n) ||
    BigInt(s.minStartMinor) > BigInt(s.maxStartMinor) ||
    !amount(s.maxBidMinor, 5_000_000_000n)
  )
    return null;

  return { ...s };
}
