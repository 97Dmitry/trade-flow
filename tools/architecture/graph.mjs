export function cycles(edges, fail) {
  const visited = new Set();

  function visit(id, path) {
    if (visited.has(id)) return;
    visited.add(id);

    for (const { to, file, name } of edges.get(id) ?? []) {
      if (path.includes(to)) {
        const cycle = [...path.slice(path.indexOf(to)), to].join(" → ");

        fail(file, name, `цикл ${cycle}: уберите обратную связь через порт владельца`);
      } else visit(to, [...path, to]);
    }
  }

  for (const id of edges.keys()) visit(id, [id]);
}

// Внутренний index.ts задаёт вход только для опубликованных модулей.
// У соседних служебных файлов (например, cli.ts) может быть отдельный граф загрузки.
export function barrelPaths(files, fail) {
  const entries = new Map();

  for (const [file, info] of files) {
    if (info.id === "web" || !info.path.endsWith("/index.ts")) continue;

    const dir = file.slice(0, -"index.ts".length);

    for (const target of info.exports) {
      if (target.startsWith(dir)) entries.set(target, { dir, file });
    }
  }

  for (const [file, info] of files) {
    for (const target of info.links) {
      const entry = entries.get(target);
      if (entry && info.id === files.get(target).id && !file.startsWith(entry.dir))
        fail(file, target, `импорт в обход публичного входа: используйте ${entry.file}`);
    }
  }
}

// Идём от реальных клиентских входов, включая импорты через несколько barrel-файлов.
export function browserPaths(files, fail) {
  const queue = [];
  const parent = new Map();

  for (const [file, info] of files) {
    if (
      info.client ||
      (info.id === "web" && info.exports.some((target) => files.get(target).client))
    ) {
      queue.push(file);
      parent.set(file, null);
    }
  }

  for (const file of queue) {
    const info = files.get(file);

    if (info.server) {
      const path = [file];
      while (parent.get(path[0])) path.unshift(parent.get(path[0]));
      fail(
        path[0],
        [...path.slice(1), info.server].join(" → "),
        "серверная зависимость в браузере: выделите безопасный client.ts",
      );
      continue;
    }

    for (const next of info.links) {
      if (!parent.has(next)) {
        parent.set(next, file);
        queue.push(next);
      }
    }
  }
}
