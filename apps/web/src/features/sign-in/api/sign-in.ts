import type { Api } from '@/shared/api';

export function signIn(api: Api, body: { email: string; password: string }) {
  return api('post', '/auth/login', { body });
}
