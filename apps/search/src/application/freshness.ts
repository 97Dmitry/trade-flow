type State = {
  generation: string;
  measuredAt: string;
  freshness: "caught_up" | "lagging";
};

export class Freshness {
  private until = 0;
  private cached?: State;
  private pending?: Promise<State>;
  private lagSince?: number;

  constructor(
    private readonly load: () => Promise<unknown>,
    private readonly now = Date.now,
    private readonly observe: (age: number) => void = () => {},
  ) {}

  read(): Promise<State> {
    if (this.cached && this.now() < this.until) return Promise.resolve(this.cached);

    return (this.pending ??= this.measure().finally(() => {
      this.pending = undefined;
    }));
  }

  private async measure(): Promise<State> {
    const data = (await this.load()) as State & {
      lastVerifiedAt: string;
      gaps: unknown[];
      oldestPendingSeconds: number;
    };
    const now = this.now();
    const age = now - Date.parse(data?.measuredAt);
    if (data?.freshness === "caught_up") this.lagSince = undefined;
    else this.lagSince ??= now;
    this.observe(Math.max((now - (this.lagSince ?? now)) / 1000, data?.oldestPendingSeconds ?? 0));
    if (
      !/^g\d{4,6}$/.test(data?.generation) ||
      !Number.isFinite(Date.parse(data.lastVerifiedAt)) ||
      !Array.isArray(data.gaps) ||
      data.gaps.length !== 0 ||
      !Number.isFinite(age) ||
      age < -1000 ||
      age > 5000 ||
      !Number.isFinite(data.oldestPendingSeconds) ||
      data.oldestPendingSeconds < 0 ||
      data.oldestPendingSeconds > 5 ||
      !["caught_up", "lagging"].includes(data.freshness)
    )
      throw Error("SEARCH_STALE");

    const remaining = Math.min(
      5000 - age,
      5000 - data.oldestPendingSeconds * 1000,
      5000 - (now - (this.lagSince ?? now)),
    );
    if (remaining < 0) throw Error("SEARCH_STALE");

    const { generation, measuredAt, freshness } = data;

    this.until = now + Math.min(250, remaining);

    return (this.cached = { generation, measuredAt, freshness });
  }
}
