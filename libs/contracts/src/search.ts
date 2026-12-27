import { Ajv } from "ajv";
import formats from "ajv-formats";
import { schemas, type SearchQuery, type SearchResult } from "./search-schema.generated.js";

export type { SearchQuery, SearchResult, SearchError } from "./search-schema.generated.js";

function compile() {
  const ajv = new Ajv({ strict: true, ownProperties: true });

  formats.default(ajv);

  return {
    query: ajv.compile<SearchQuery>(schemas.SearchQuery),
    result: ajv.compile<SearchResult>(schemas.SearchResult),
  };
}

let validators: ReturnType<typeof compile> | undefined;

export function validQuery(input: unknown): input is SearchQuery {
  validators ??= compile();

  return (
    validators.query(input) &&
    !(input.preview && input.continuation) &&
    (input.sort !== "relevance" || !!input.q?.trim()) &&
    !(
      input.minPriceMinor &&
      input.maxPriceMinor &&
      BigInt(input.minPriceMinor) > BigInt(input.maxPriceMinor)
    )
  );
}

export function validResult(input: unknown): input is SearchResult {
  validators ??= compile();

  return (
    validators.result(input) &&
    new Set(input.items.map((i) => i.id)).size === input.items.length &&
    input.items.every((i) => BigInt(i.version) <= 9223372036854775807n)
  );
}
