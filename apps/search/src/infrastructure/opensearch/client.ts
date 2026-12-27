import { readFileSync } from "node:fs";
import { Client } from "@opensearch-project/opensearch";

export class SearchFailure extends Error {
  constructor(
    readonly status: number,
    code: string = "UNAVAILABLE",
  ) {
    super(`OPENSEARCH_${status}_${code}`);
  }
}

export class SearchNode {
  private readonly client: Client;

  constructor(env: NodeJS.ProcessEnv = process.env) {
    const { SEARCH_NODE: node, SEARCH_CA, SEARCH_USER: username, SEARCH_PASSWORD: password } = env;
    if (!node || !username || !password || !SEARCH_CA || new URL(node).protocol !== "https:")
      throw Error("INVALID_SEARCH_NODE");
    this.client = new Client({
      node,
      ssl: { ca: readFileSync(SEARCH_CA), rejectUnauthorized: true },
      auth: { username, password },
      maxRetries: 0,
      requestTimeout: 5000,
    });
  }

  async request<T = unknown>(
    method: string,
    path: string,
    body?: object | string,
    signal?: AbortSignal,
  ): Promise<T> {
    signal?.throwIfAborted();
    const bulk = typeof body === "string";
    const r = this.client.transport.request(
      { method, path, body },
      {
        headers: bulk ? { "content-type": "application/x-ndjson" } : {},
        requestTimeout: signal ? 1400 : 10000,
      },
    );

    // abort() returns the rejected request. Only await it below; returning it
    // to EventTarget would also raise an uncaught exception in the reader.
    const cancel = () => {
      r.abort();
    };

    signal?.addEventListener("abort", cancel, { once: true });

    try {
      return (await r).body as T;
    } catch (err) {
      const e = err as { statusCode?: number; body?: { error?: { type?: string } } };
      const type = e.body?.error?.type;
      // Never log the client's request descriptor: it includes auth and user text.
      throw new SearchFailure(e.statusCode ?? 0, type && /^[a-z_]+$/.test(type) ? type : undefined);
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  }

  close() {
    return this.client.close();
  }
}
