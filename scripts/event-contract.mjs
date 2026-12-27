import { compile } from "json-schema-to-typescript";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const root = "libs/contracts";
const dir = "events/v1";
const read = (name) => JSON.parse(readFileSync(`${root}/${dir}/${name}`, "utf8"));

function output(file, data, directory = root) {
  const path = `${directory}/${file}`;
  if (process.argv.includes("--write")) writeFileSync(path, data);
  else
    assert(readFileSync(path, "utf8") === data, `Out of date: ${file}. Run pnpm events:generate`);
}

const { $schema, definitions, ...base } = read("envelope.schema.json");
const streams = {};
const variants = [];
const channels = {};
const operations = {};

for (const stream of ["auctions", "settlements", "search-documents", "notifications"]) {
  const messages = {};
  const topic = `tradeflow.${stream}.v1`;

  for (const name of readdirSync(`${root}/${dir}/${stream}`).sort()) {
    assert(name.endsWith(".schema.json"));
    const type = name.slice(0, -".schema.json".length);

    assert(!Object.hasOwn(streams, type));
    const data = JSON.parse(
      JSON.stringify(read(`${stream}/${name}`)).replaceAll("../envelope.schema.json#", "#"),
    );
    const index = variants.length;

    variants.push({
      title: type,
      ...base,
      properties: { ...base.properties, eventType: { const: type }, data },
    });
    streams[type] = stream;
    messages[type] = {
      name: type,
      payload: {
        schemaFormat: "application/schema+json;version=draft-07",
        schema: { $ref: `./${dir}/contract.generated.json#/oneOf/${index}` },
      },
      bindings: {
        kafka: {
          key: {
            type: "string",
            format: "uuid",
            description: stream === "notifications" ? "recipientUserId" : "auctionId",
          },
          bindingVersion: "0.5.0",
        },
      },
    };
  }

  assert(Object.keys(messages).length);
  channels[stream] = { address: topic, messages };
  operations[`publish-${stream}`] = { action: "send", channel: { $ref: `#/channels/${stream}` } };
}

const bundle = { $schema, definitions, oneOf: variants };
const header = "// Генерируется pnpm events:generate из events/v1.\n";
const ts = await compile(structuredClone(bundle), "IntegrationEvent", {
  bannerComment: "",
  additionalProperties: false,
  style: { singleQuote: false },
});

output(
  "src/event-schema.generated.ts",
  header +
    ts +
    `\nexport const streams = ${JSON.stringify(streams, null, 2)} as const;\n` +
    `export const schema = ${JSON.stringify(bundle)};\n`,
);
output(`${dir}/contract.generated.json`, JSON.stringify(bundle, null, 2) + "\n");
output(
  "schema.generated.json",
  JSON.stringify(bundle, null, 2) + "\n",
  "apps/analytics/internal/contracts",
);
// JSON — подмножество YAML 1.2. Все ссылки разрешаются локально.
output(
  "asyncapi.yaml",
  JSON.stringify(
    {
      asyncapi: "3.0.0",
      info: { title: "TradeFlow", version: "1.0.0" },
      defaultContentType: "application/json",
      channels,
      operations,
    },
    null,
    2,
  ) + "\n",
);
console.log(`${variants.length} схем, ${Object.keys(channels).length} потока`);
