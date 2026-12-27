const assert = require("node:assert/strict");
const { test } = require("node:test");
const { corpus, queries, hash, variant } = require("./corpus.cjs");

test("SE-09: при перестановке UUID оценки и выборка остаются с документом", () => {
  const hashes = new Set();

  assert.equal(hash, "a3c6ca9daa667b679e03c06d34f3fd21b8646fd6cb2891eba6922f2efcfba0c6");

  for (const name of ["original", "mirror", "17", "43", "97"]) {
    const data = variant(name);

    hashes.add(data.hash);
    assert.deepEqual(variant(name), data);
    assert.deepEqual(new Set(data.corpus.map((x) => x.id)), new Set(corpus.map((x) => x.id)));
    assert.equal(data.corpus.length, 1000);
    assert.equal(data.queries.length, 80);

    for (const [i, doc] of data.corpus.entries()) {
      assert.deepEqual(doc, { ...corpus[i], id: doc.id });

      if (name === "mirror") {
        const paired = i % 50 < 2;

        assert.equal(doc.id, corpus[paired ? i ^ 1 : i].id);
      }
    }

    for (const [i, { grades, ...query }] of queries.entries()) {
      const { grades: actual, ...same } = data.queries[i];

      assert.deepEqual(same, query);
      for (const [j, doc] of corpus.entries())
        assert.equal(actual[data.corpus[j].id], grades[doc.id]);
    }
  }

  assert.equal(hashes.size, 5);
  assert.deepEqual(
    [...hashes],
    [
      hash,
      "365d7a58624fae51397eda2e0075fcea663f1ed33cd09b5d4da29bbeb52675c8",
      "01b5c67b1d37fa4d43a0e824b112e181db000d3fad26b3556d0da298b66c06c6",
      "baf258ee0b56104948af85a28e6ff1b3666be1f1a1343d9d6668687e23520e11",
      "74f13e9596905e6c984cd4ae1090a300c20019f8c3153d89b9006cadc6b37784",
    ],
  );
  assert.equal(variant("original").hash, hash);
  assert.throws(() => variant("98"));
});
