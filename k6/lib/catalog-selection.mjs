// Park–Miller: одинаковая перестановка для всех VU, отдельный поток для чтений.
function randomIndex(seed) {
  let state = seed;

  return (size) => {
    state = (state * 48271) % 2147483647;

    return Math.floor((state / 2147483647) * size);
  };
}

export function createCatalogSelector(ids, vu, vus, seed) {
  if (ids.length !== 10000 || new Set(ids).size !== ids.length)
    throw new Error("Expected 10000 distinct catalog IDs");
  if (vu < 0 || vu >= vus || vus > ids.length) throw new Error("Invalid catalog VU");

  const shuffled = ids.slice();
  const shuffle = randomIndex(seed);

  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = shuffle(i + 1);

    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  // Непересекающиеся подмножества позволяют суммировать локальные счётчики уникальных ID.
  const pool = shuffled.filter((_, i) => i % vus === vu);
  const pick = randomIndex(seed + 1 + vu);

  return (iteration) => {
    if ((vu + iteration) % 2) return { kind: "card", id: pool[pick(pool.length)] };

    return { kind: iteration % 5 === 0 ? "search" : "list" };
  };
}
