// Substitutions apply only inside a bounded equipment code with digits.
const letters: Record<string, string> = {
  А: "A",
  В: "B",
  Е: "E",
  К: "K",
  М: "M",
  Н: "H",
  О: "O",
  Р: "R",
  С: "C",
  Т: "T",
  У: "Y",
  Х: "X",
};
const code =
  /(?<![\p{L}\p{N}])([A-Z]{1,5}|[АВЕКМНОРСТУХ])[ -]?([0-9]{2,12}[A-Z]{0,5})(?![\p{L}\p{N}])/gu;

export function analyzeCodes(text: string) {
  const keys = new Set<string>();
  const rest = text
    .toUpperCase()
    .replace(code, (_, prefix: string, suffix: string) => {
      const raw = prefix + suffix;

      keys.add(raw);
      keys.add(raw.replace(/[АВЕКМНОРСТУХ]/gu, (c) => letters[c]));

      return " ";
    })
    .trim();

  return { keys: [...keys], rest };
}

export function modelKeys(text: string) {
  return analyzeCodes(text).keys;
}
