import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { buildDraftPatch } from "../src/features/edit-auction/model/build-draft-patch.ts";

const original = {
  title: "Партия серверов",
  description: "Оборудование со склада",
  city: "Москва",
  categoryId: "electronics",
  quantity: 12,
  unit: "шт",
  startMinor: "9990",
  stepMinor: "100",
  durationSeconds: 120,
  startsAt: "2027-03-21T12:00:15.123Z",
};
const patch = (changes, version = 4) =>
  buildDraftPatch(original, { ...original, ...changes }, version);

test("F5: поля редактора конвертируются в частичный PATCH без округления даты и цены", async () => {
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === "@/shared/lib/money") {
        return next(new URL("../src/shared/lib/money.ts", import.meta.url).href, context);
      }

      return next(name, context);
    },
  });

  try {
    const { draftFields, draftValues } =
      await import("../src/widgets/lot-editor/model/draft-fields.ts");
    const fields = draftFields(original);
    const fromForm = (changes) =>
      buildDraftPatch(draftValues(fields), draftValues({ ...fields, ...changes }), 6);

    assert.deepEqual(fromForm({ start: "99.9", city: " Москва " }), { expectedVersion: 6 });
    assert.deepEqual(
      fromForm({
        description: "",
        city: " ",
        categoryId: "",
        quantity: "",
        duration: "",
        step: "",
      }),
      {
        expectedVersion: 6,
        description: null,
        city: null,
        categoryId: null,
        quantity: null,
        durationSeconds: null,
        stepMinor: null,
      },
    );
    assert.deepEqual(fromForm({ startsAt: "", start: "123,45", duration: "180" }), {
      expectedVersion: 6,
      startsAt: "now",
      startMinor: "12345",
      durationSeconds: 180,
    });
    assert.throws(() => fromForm({ start: "0" }));
    assert.throws(() => fromForm({ step: "0.001" }));
    assert.throws(() => fromForm({ title: "    " }));
  } finally {
    hooks.deregister();
  }
});

test("F5: очистка полей отправляет null только для изменённых значений", () => {
  const cleared = { city: null, description: null, categoryId: null, quantity: null };

  assert.deepEqual(patch(cleared), { expectedVersion: 4, ...cleared });

  for (const key of ["unit", "startMinor", "stepMinor", "durationSeconds"]) {
    assert.deepEqual(patch({ [key]: null }), { expectedVersion: 4, [key]: null });
  }

  assert.deepEqual(buildDraftPatch({ ...original, city: null }, { ...original, city: null }, 4), {
    expectedVersion: 4,
  });
});

test("F5: новая версия после конфликта не добавляет чужие поля в PATCH", () => {
  assert.deepEqual(patch({ title: "Другая партия" }, 7), {
    expectedVersion: 7,
    title: "Другая партия",
  });
  assert.deepEqual(patch({ durationSeconds: 604800 }), {
    expectedVersion: 4,
    durationSeconds: 604800,
  });
});

test("F5: сброс даты задаёт now, планирование заменяет now точной датой", () => {
  assert.deepEqual(patch({ startsAt: "now" }), { expectedVersion: 4, startsAt: "now" });
  const immediate = { ...original, startsAt: "now" };

  assert.deepEqual(buildDraftPatch(immediate, original, 5), {
    expectedVersion: 5,
    startsAt: original.startsAt,
  });
  assert.deepEqual(buildDraftPatch(immediate, immediate, 5), { expectedVersion: 5 });
});

test("F5: нельзя очистить название, версию, startsAt или передать неверную длительность", () => {
  for (const title of [null, "", "     ", "Тест"]) assert.throws(() => patch({ title }));
  for (const durationSeconds of [119, 120.5, 604801])
    assert.throws(() => patch({ durationSeconds }));
  assert.throws(() => patch({ startsAt: null }));
  assert.throws(() => patch({ startsAt: "завтра" }));
  assert.throws(() => patch({}, null));
});
