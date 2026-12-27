import assert from "node:assert/strict";
import test from "node:test";
import api from "./openapi.json" with { type: "json" };

test("F5: PATCH очищает только необязательные поля черновика", () => {
  const body = (op) => op.requestBody.content["application/json"].schema;
  const draft = body(api.paths["/auctions"].post);
  const patch = body(api.paths["/auctions/{id}"].patch);
  const clearable = [
    "description",
    "city",
    "categoryId",
    "quantity",
    "unit",
    "startMinor",
    "stepMinor",
    "durationSeconds",
  ];

  assert.deepEqual(patch.required, ["expectedVersion"]);
  assert.deepEqual(draft.required, ["title"]);
  assert.equal(patch.additionalProperties, false);
  assert.deepEqual(patch.properties.expectedVersion, { type: "integer" });

  for (const name of [...clearable, "title", "startsAt"]) {
    const field = draft.properties[name];

    assert.ok(field);
    assert.ok(!field.anyOf?.some((item) => item.type === "null"));
    assert.deepEqual(
      patch.properties[name],
      clearable.includes(name) ? { anyOf: [field, { type: "null" }] } : field,
      name,
    );
  }

  assert.deepEqual(patch.properties.startsAt.anyOf[1].enum, ["now"]);
});
