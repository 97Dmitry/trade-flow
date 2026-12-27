const assert = require("node:assert/strict");
const { paths, components } = require("../../../libs/contracts/openapi.json");

function check(value, s, path) {
  if (s.$ref) return check(value, components.schemas[s.$ref.split("/").pop()], path);
  if (s.anyOf)
    return check(
      value,
      s.anyOf.find((v) => v.type === "null") && value === null ? { type: "null" } : s.anyOf[0],
      path,
    );
  if (s.type === "null") return assert.equal(value, null, path);

  if (s.type === "array") {
    assert.ok(Array.isArray(value), path);

    return value.forEach((item) => check(item, s.items, path + "[]"));
  }

  if (s.type === "integer") assert.ok(Number.isSafeInteger(value), path);
  else assert.equal(typeof value, s.type, path);

  if (s.type === "object") {
    assert.ok(value && !Array.isArray(value), path);
    for (const k of s.required ?? []) assert.ok(Object.hasOwn(value, k), path + "." + k);

    for (const k of Object.keys(value)) {
      if (s.properties?.[k]) check(value[k], s.properties[k], path + "." + k);
      else assert.notEqual(s.additionalProperties, false, `Лишнее поле: ${path}.${k}`);
    }
  }

  if (s.enum) assert.ok(s.enum.includes(value), path);
  if (s.pattern) assert.match(value, new RegExp(s.pattern), path);
  if (s.format === "date-time") assert.ok(Number.isFinite(Date.parse(value)), path);
  if (s.format === "uuid") assert.match(value, /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i, path);
}

exports.verify = (method, path, status, data) => {
  if (status >= 400) return check(data, components.schemas.Error, path);

  const template = Object.keys(paths).find((p) =>
    new RegExp("^" + p.replaceAll(".", "\\.").replace(/\{\w+\}/g, "[^/]+") + "$").test(
      path.split("?")[0],
    ),
  );
  const response = paths[template]?.[method.toLowerCase()]?.responses[status];

  assert.ok(response, `${method} ${path}: ${status}`);
  check(data, Object.values(response.content)[0].schema, path);
};
