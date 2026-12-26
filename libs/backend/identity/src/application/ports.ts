export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  status: 'active' | 'inactive';
}

export interface NewUser {
  id?: string;
  email: string;
  displayName: string;
  passwordHash: string;
}

export interface Users {
  insert(input: NewUser): Promise<UserProfile | null>;
  credentials(email: string): Promise<(UserProfile & { passwordHash: string }) | null>;
}

export interface Passwords {
  hash(password: string): Promise<string>;
  verify(password: string, hash: string): Promise<boolean>;
}

export interface SessionPayload {
  sessionId: string;
  userId: string;
  token: string;
  csrfToken: string;
}

export interface ActiveSession {
  sessionId: string;
  userId: string;
  csrfToken: string;
  email: string;
  displayName: string;
}

export interface SessionContext {
  previousToken?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface Sessions {
  rotate(userId: string, ttlHours: number, context: SessionContext): Promise<SessionPayload | null>;
  resolve(token: string): Promise<ActiveSession | null>;
  revoke(sessionId: string): Promise<void>;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
