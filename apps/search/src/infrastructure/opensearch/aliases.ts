import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { alias, physical } from "../../domain/generation";
import { SearchNode, SearchFailure } from "./client";

const spec = (name: string) =>
  JSON.parse(readFileSync(resolve(__dirname, `../../../index/${name}-v1.json`), "utf8"));

export async function bootstrap(node: SearchNode, env: NodeJS.ProcessEnv) {
  const generation = env.SEARCH_GENERATION!;
  const index = physical(generation);
  if (
    !env.SEARCH_READER_PASSWORD ||
    !env.SEARCH_WRITER_PASSWORD ||
    env.SEARCH_WRITER_PASSWORD === env.SEARCH_READER_PASSWORD
  )
    throw Error("INVALID_SEARCH_ROLES");

  const users = [
    {
      name: "tf_reader",
      password: env.SEARCH_READER_PASSWORD,
      indices: [alias, "tradeflow-auctions-v001-*"],
      actions: [
        "indices:data/read/search*",
        "indices:data/read/point_in_time/*",
        "indices:monitor/point_in_time/*",
      ],
    },
    {
      name: "tf_writer_" + generation,
      password: env.SEARCH_WRITER_PASSWORD,
      indices: [index],
      actions: ["indices:data/write/bulk*", "indices:data/write/index*", "indices:data/read/get*"],
    },
  ];

  for (const user of users) {
    const set = (path: string, data: object) =>
      node.request("PUT", `/_plugins/_security/api/${path}/${user.name}`, data);

    await set("roles", {
      cluster_permissions:
        user.name === "tf_reader"
          ? ["indices:data/read/point_in_time/*"]
          : ["indices:data/write/bulk"],
      index_permissions: [{ index_patterns: user.indices, allowed_actions: user.actions }],
    });
    await set("rolesmapping", { users: [user.name] });
    await set("internalusers", { password: user.password });
  }

  try {
    await node.request("PUT", "/" + index, {
      settings: spec("settings"),
      mappings: spec("mappings"),
    });
  } catch (err) {
    if (!(
      err instanceof SearchFailure && err.message.includes("resource_already_exists_exception")
    ))
      throw err;
  }

  return index;
}

export async function currentAlias(node: SearchNode) {
  try {
    const found = Object.keys(await node.request<object>("GET", `/_alias/${alias}`));
    if (found.length !== 1 || !/^tradeflow-auctions-v001-\d{6}$/.test(found[0]))
      throw Error("AMBIGUOUS_ALIAS");

    return found[0];
  } catch (e) {
    if (e instanceof SearchFailure && e.status === 404) return null;
    throw e;
  }
}

export async function switchAlias(
  node: SearchNode,
  generation: string | null,
  expected: string | null,
) {
  const target = generation ? physical(generation) : null;
  if ((await currentAlias(node)) !== expected) throw Error("ALIAS_MOVED");
  if (expected === target) return;

  const actions = [
    ...(expected ? [{ remove: { alias, index: expected, must_exist: true } }] : []),
    ...(target ? [{ add: { alias, index: target } }] : []),
  ];
  const change = await node.request<{ acknowledged: boolean }>("POST", "/_aliases", { actions });
  if (!change.acknowledged || (await currentAlias(node)) !== target)
    throw Error("ALIAS_NOT_CONFIRMED");
}
