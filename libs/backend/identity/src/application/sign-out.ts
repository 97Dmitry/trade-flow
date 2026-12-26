import type { Sessions } from './ports';

export class SignOut {
  constructor(private readonly sessions: Sessions) {}

  execute(sessionId: string): Promise<void> {
    return this.sessions.revoke(sessionId);
  }
}
