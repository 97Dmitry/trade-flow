import { normalizeEmail, type Passwords, type UserProfile, type Users } from "./ports";

export interface Registration {
  email: string;
  displayName: string;
  password: string;
}

export class RegisterUser {
  constructor(
    private readonly users: Users,
    private readonly passwords: Passwords,
  ) {}

  async execute(input: Registration): Promise<UserProfile | null> {
    const user = await this.users.insert({
      email: normalizeEmail(input.email),
      displayName: input.displayName,
      passwordHash: await this.passwords.hash(input.password),
    });
    if (!user) return null;

    const { id, email, displayName, status } = user;

    return { id, email, displayName, status };
  }
}
