import type { paths, components } from './api';
export type Schema = components['schemas'];
type Verb = 'get' | 'post' | 'patch' | 'delete';
type Route<M extends Verb> = {
  [P in keyof paths]: M extends keyof paths[P] ? P : never;
}[keyof paths];
type Operation<P extends keyof paths, M extends Verb> = M extends keyof paths[P]
  ? paths[P][M]
  : never;
type Json<T> = T extends { content: { 'application/json': infer V } }
  ? V
  : T extends { content: { 'text/csv': string } }
    ? string
    : never;
type Result<T> = T extends { responses: infer R } ? Json<R[Extract<keyof R, 200 | 201>]> : never;
type RequestOptions<T> = { signal?: AbortSignal; key?: string } & (T extends {
  parameters: { path: infer P extends Record<string, string> };
}
  ? { params: P }
  : { params?: never }) &
  (T extends { parameters: { query?: infer Q } } ? { query?: Q } : {}) &
  (T extends { requestBody: infer B } ? { body: Json<B> } : { body?: never });

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly data: Schema['Error'],
  ) {
    super(data.message);
  }
}
export function createClient(context: { csrfToken?: string; organizationId?: string } = {}) {
  return async function request<M extends Verb, P extends Route<M>>(
    method: M,
    path: P,
    options: RequestOptions<Operation<P, M>>,
  ): Promise<Result<Operation<P, M>>> {
    const url = new URL(
      '/api/v1' +
        path.replace(/\{(\w+)\}/g, (_, key) => {
          const params: Record<string, string> = { ...options.params };
          if (!params[key]) throw Error('Отсутствует параметр пути');
          return encodeURIComponent(params[key]);
        }),
      location.origin,
    );
    if ('query' in options)
      for (const [k, v] of Object.entries(options.query ?? {}))
        if (v !== undefined) url.searchParams.set(k, String(v));
    const headers = new Headers();
    if (context.organizationId) headers.set('X-Organization-Id', context.organizationId);
    if (method !== 'get' && context.csrfToken) headers.set('X-CSRF-Token', context.csrfToken);
    if (options.key) headers.set('Idempotency-Key', options.key);
    if (options.body !== undefined) headers.set('Content-Type', 'application/json');
    const response = await fetch(url, {
      method: method.toUpperCase(),
      headers,
      signal: options.signal,
      credentials: 'same-origin',
      cache: 'no-store',
      body: JSON.stringify(options.body),
    });
    if (response.ok && response.headers.get('content-type')?.startsWith('text/csv'))
      return (await response.text()) as Result<Operation<P, M>>;
    const data = await response.json();
    if (!response.ok) throw new ApiError(response.status, data);
    return data;
  };
}
