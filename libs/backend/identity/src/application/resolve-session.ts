import type { ActiveSession, Sessions } from "./ports";

export class ResolveSession {
  constructor(private readonly sessions: Sessions) {}

  execute(token: string): Promise<ActiveSession | null> {
    return this.sessions.resolve(token);
  }
}
