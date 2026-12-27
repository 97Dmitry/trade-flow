// Фиксированная разметка не зависит ни от токенизации, ни от полученной выдачи.
const { createHash } = require("node:crypto");

const families = [
  ["Коммутатор", "коммутаторы", "S350", "S-350"],
  ["Контроллер", "контроллеров", "K460", "K 460"],
  ["Ноутбук", "ноутбуки", "T480", "t480"],
  ["Принтер", "принтеров", "P205", "Р205"],
  ["Осциллограф", "осциллографы", "DS1054", "DS-1054"],
  ["Монитор", "мониторов", "U2412", "U 2412"],
  ["Инвертор", "инверторы", "Y321", "y321"],
  ["Сканер", "сканеров", "B230", "В230"],
  ["Терминал", "терминалы", "T620", "T-620"],
  ["Фрезер", "фрезеров", "X701", "X 701"],
  ["Сервер", "серверов", "R740", "R-740"],
  ["Маршрутизатор", "маршрутизаторы", "C9200", "C 9200"],
  ["Анализатор", "анализаторов", "B712", "В712"],
  ["Насос", "насосы", "P145", "p145"],
  ["Модем", "модемов", "M410", "М-410"],
  ["Компрессор", "компрессоры", "A620", "A 620"],
  ["Накопитель", "накопителей", "D407", "d407"],
  ["Генератор", "генераторы", "G801", "G-801"],
  ["Стабилизатор", "стабилизаторов", "T392", "Т 392"],
  ["Преобразователь", "преобразователи", "X560", "X560"],
];
const corpus = [],
  queries = [];

for (const [i, [noun, form, model, input]] of families.entries()) {
  const base = 50 * i;
  const id = (j) => `00000000-0320-4000-8000-${String(base + j + 1).padStart(12, "0")}`;

  for (let j = 0; j < 50; j++) {
    const prefix = j === 1 ? "Крепление" : noun;
    const code = j < 2 ? model : j === 2 ? model + "xd" : `Z${1000 + base + j}`;

    corpus.push({
      id: id(j),
      title: `${prefix} ${code}, партия ${j + 1}`,
      description:
        j === 1
          ? `Комплект поставки: крепление под ${noun.toLowerCase()}`
          : `Поставка со склада, номер заявки ${base + j + 1}`,
      city: j % 2 ? "Пермь" : "Казань",
    });
  }

  for (const [kind, q] of [
    ["words", form],
    ["model", input],
    ["both", `${form} ${input}`],
    ["empty", `${model}97`],
  ]) {
    const grades = {};

    if (kind !== "empty") {
      for (let j = 0; j < (kind === "words" ? 50 : 2); j++) grades[id(j)] = j === 1 ? 1 : 2;
    }

    queries.push({ kind, q, split: i < 10 ? "train" : "test", grades });
  }
}

const hash = createHash("sha256").update(JSON.stringify({ corpus, queries })).digest("hex");

const assignments = ["original", "mirror", "17", "43", "97"];

function variant(name) {
  if (!assignments.includes(name)) throw Error("Unknown UUID assignment");

  const ids = corpus.map((d) => d.id);

  if (name === "mirror") {
    for (let i = 0; i < ids.length; i += 50) [ids[i], ids[i + 1]] = [ids[i + 1], ids[i]];
  } else if (name !== "original") {
    let state = Number(name);

    for (let i = ids.length - 1; i > 0; i--) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      const j = Math.floor((state * (i + 1)) / 2 ** 32);

      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
  }

  const mapped = new Map(corpus.map((item, i) => [item.id, ids[i]]));
  const data = {
    corpus: corpus.map((item, i) => ({ ...item, id: ids[i] })),
    queries: queries.map(({ grades, ...query }) => ({
      ...query,
      grades: Object.fromEntries(
        Object.entries(grades).map(([id, grade]) => [mapped.get(id), grade]),
      ),
    })),
  };

  return { ...data, hash: createHash("sha256").update(JSON.stringify(data)).digest("hex") };
}

async function seed(f, documents = corpus) {
  // Тестовая БД проверена в platform-round. Никаких маршрутов загрузки в приложении.
  const [seller] = await f.rows(
    `SELECT seller_org_id, creator_id, category_id FROM auctions WHERE id = $1`,
    [f.auctionId],
  );

  await f.rows(
    `
      WITH published AS (
        INSERT INTO auctions (
          id,
          seller_org_id,
          creator_id,
          title,
          description,
          category_id,
          city,
          quantity,
          unit,
          start_minor,
          step_minor,
          duration_seconds,
          status,
          version,
          published_at,
          starts_at,
          initial_ends_at,
          ends_at,
          hard_ends_at
        )
        SELECT
          x.id,
          $2,
          $3,
          x.title,
          x.description,
          $4,
          x.city,
          1,
          'шт',
          10000,
          500,
          3600,
          'PUBLISHED',
          2,
          $5::timestamptz,
          $5::timestamptz,
          $5::timestamptz + interval '1 hour',
          $5::timestamptz + interval '1 hour',
          $5::timestamptz + interval '70 minutes'
        FROM jsonb_to_recordset($1) x (id uuid, title text, description text, city text)
        RETURNING id, version, published_at, ends_at, status, bid_count, start_minor
      )
      INSERT INTO outbox (stream, aggregate_id, version, occurred_at, payload)
      SELECT
        'auction',
        id,
        version,
        published_at,
        jsonb_build_object(
          'reason',
          'PUBLISHED',
          'status',
          status,
          'bidCount',
          bid_count,
          'amountMinor',
          start_minor::text,
          'endsAt',
          to_char(ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        )
      FROM published
    `,
    [
      JSON.stringify(documents),
      seller.seller_org_id,
      seller.creator_id,
      seller.category_id,
      new Date(f.start),
    ],
  );
}

module.exports = { corpus, queries, hash, seed, assignments, variant };
