import { MAX_PRICE_MINOR } from '../../common/constants';

/** Состояние под блокировкой. Все суммы — целые копейки, время — время БД. */
interface Terms {
  status: string;
  version: number;
  starts_at: Date | null;
  ends_at: Date | null;
  hard_ends_at: Date | null;
  start_minor: string | null;
  step_minor: string | null;
}

export function validPrice(value: unknown): value is string {
  return (
    typeof value === 'string' && /^[1-9]\d{0,14}$/.test(value) && BigInt(value) <= MAX_PRICE_MINOR
  );
}

export function minimum(start: string, step: string, price?: string) {
  const value = price ? BigInt(price) + BigInt(step) : BigInt(start);
  return value > MAX_PRICE_MINOR ? null : value.toString();
}

export type BidDecision =
  | { accepted: true; endsAt: Date }
  | {
      accepted: false;
      code:
        | 'BIDDING_CLOSED'
        | 'NOT_STARTED'
        | 'ALREADY_LEADING'
        | 'PRICE_LIMIT_REACHED'
        | 'INSUFFICIENT_FUNDS';
    }
  | {
      accepted: false;
      code: 'BID_TOO_LOW';
      details: { version: number; nextMinAmountMinor: string };
    };

export function decide(
  a: Terms,
  t: Date,
  amount: string,
  available: string,
  leading: boolean,
  price?: string,
): BidDecision {
  if (a.status !== 'PUBLISHED' || !a.ends_at || t >= a.ends_at)
    return { accepted: false, code: 'BIDDING_CLOSED' };
  if (!a.starts_at || !a.hard_ends_at || !a.start_minor || !a.step_minor)
    throw new Error('Incomplete published auction');
  if (t < a.starts_at) return { accepted: false, code: 'NOT_STARTED' };
  if (leading) return { accepted: false, code: 'ALREADY_LEADING' };
  const next = minimum(a.start_minor, a.step_minor, price);
  if (next === null) return { accepted: false, code: 'PRICE_LIMIT_REACHED' };
  if (BigInt(amount) < BigInt(next))
    return {
      accepted: false,
      code: 'BID_TOO_LOW',
      details: { version: a.version, nextMinAmountMinor: next },
    };
  if (BigInt(amount) > BigInt(available)) return { accepted: false, code: 'INSUFFICIENT_FUNDS' };
  return {
    accepted: true,
    endsAt: new Date(Math.min(+a.hard_ends_at, Math.max(+a.ends_at, +t + 30000))),
  };
}
