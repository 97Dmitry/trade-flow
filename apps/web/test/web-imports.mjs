import { registerHooks } from "node:module";

// Тесты запускают исходники без сборщика Next.js и проверяют настоящие входы shared.
const lib = new URL("../src/shared/lib/index.ts", import.meta.url).href;

export function webImports(extra = {}) {
  const aliases = {
    "@/shared/api": "../src/shared/api/index.ts",
    "@/shared/lib": lib,
    ...extra,
  };

  return registerHooks({
    resolve(name, context, next) {
      if (Object.hasOwn(aliases, name)) {
        return next(new URL(aliases[name], import.meta.url).href, context);
      }

      if (context.parentURL === lib && name.startsWith("./")) return next(`${name}.ts`, context);

      return next(name, context);
    },
  });
}
