import {
  normalizeEmail,
  type ActiveSession,
  type Passwords,
  type SessionContext,
  type Sessions,
  type Users,
} from "./ports";

export interface SignInInput extends SessionContext {
  email: string;
  password: string;
}

export class SignIn {
  constructor(
    private readonly users: Users,
    private readonly passwords: Passwords,
    private readonly sessions: Sessions,
  ) {}

  async execute(input: SignInInput): Promise<(ActiveSession & { token: string }) | null> {
    const user = await this.users.credentials(normalizeEmail(input.email));

    if (!user || user.status !== "active") {
      await this.passwords.hash(input.password);

      return null;
    }

    if (!(await this.passwords.verify(input.password, user.passwordHash))) return null;

    const { previousToken, ipAddress, userAgent } = input;
    const session = await this.sessions.rotate(user.id, 12, {
      previousToken,
      ipAddress,
      userAgent,
    });
    if (!session) return null;

    return { ...session, email: user.email, displayName: user.displayName };
  }
}
