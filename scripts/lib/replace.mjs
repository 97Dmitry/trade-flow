import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";

export function replacementArgs(args) {
  const { values } = parseArgs({
    args,
    options: {
      generation: { type: "string" },
      preview: { type: "boolean" },
      revise: { type: "boolean" },
      apply: { type: "boolean" },
      abandon: { type: "boolean" },
      operation: { type: "string" },
      plan: { type: "string" },
    },
  });
  const actions = ["preview", "revise", "apply", "abandon"].filter((a) => values[a]);
  if (!values.generation || actions.length !== 1)
    throw Error("Укажите --generation и одно из --preview, --revise, --apply, --abandon");

  return {
    to: values.generation,
    action: actions[0],
    id: values.operation ?? (values.preview ? randomUUID() : undefined),
    hash: values.plan,
  };
}

// pending сохраняется до обращения к оператору и удаляется только после
// подтверждения PostgreSQL и восстановления фактического маршрута чтения.
export function replace(s, consumer, { to, id, hash, action }, restart) {
  const state = s[consumer];
  const { pending, active, known } = state;
  const search = consumer === "search";
  const withdraw = search && action === "abandon" && hash === undefined;
  const preview = action === "preview";
  const from = pending ? pending.from : active;
  if (
    !known.includes(to) ||
    !["preview", "revise", "apply", "abandon"].includes(action) ||
    (action === "revise" && (!search || !pending || !from || to === from)) ||
    (search && pending && from !== active) ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id ?? "") ||
    (preview ? hash !== undefined : !withdraw && !/^[0-9a-f]{64}$/.test(hash ?? "")) ||
    (withdraw && !pending) ||
    (pending && (pending.id !== id || pending.to !== to || pending.hash !== hash || preview)) ||
    (from !== null && !known.includes(from))
  )
    throw Error("Проверьте поколение, UUID операции, отпечаток плана и незавершённое намерение");

  const run = (step) =>
    JSON.parse(
      s.compose(
        [
          "run",
          "--rm",
          "-T",
          "--no-deps",
          `${consumer}-verify`,
          `events:check-${consumer}`,
          "--generation",
          to,
          "--activate",
          "--operation",
          id,
          ...(search ? ["--from", from ?? "none"] : []),
          ...(withdraw ? ["--withdraw"] : ["--live", "--replace", step]),
          ...(hash ? ["--plan", hash] : []),
        ],
        true,
      ),
    );

  if (preview) {
    console.log("UUID операции:", id);
    const plan = run("preview");

    console.log(JSON.stringify(plan));

    return plan;
  }

  if (action === "revise") {
    const plan = run(action);
    if (
      plan.id !== id ||
      plan.from !== `tf.local.search.${from}` ||
      plan.to !== `tf.local.search.${to}` ||
      plan.next !== "apply" ||
      plan.previousHash !== hash ||
      !/^[0-9a-f]{64}$/.test(plan.hash) ||
      plan.hash === hash ||
      plan.revision !== (pending.revision ?? 1) + 1
    )
      throw Error("Проверьте новую ревизию и предыдущее намерение");

    state.pending = { ...pending, hash: plan.hash, revision: plan.revision };
    s.save();
    console.log(JSON.stringify(plan));

    return plan;
  }

  if (action === "apply" && !pending && active !== to) {
    const plan = run("preview");
    const source = plan.from?.split(".").at(-1);
    if (
      plan.id !== id ||
      plan.hash !== hash ||
      plan.to !== `tf.local.${consumer}.${to}` ||
      !known.includes(source) ||
      plan.from !== `tf.local.${consumer}.${source}` ||
      ((search || from !== null) && source !== from)
    )
      throw Error("План или исходное поколение изменились");
    state.pending = { id, from: source, to, hash };
    s.save();
  }

  if (!search && action === "apply" && active !== to) {
    state.active = null;
    s.save();
    restart(s);
  }

  const result = run(action);
  if (result.id !== id || result.phase !== (action === "apply" ? "committed" : "abandoned"))
    throw Error("Повторите ту же операцию: исход не подтверждён");

  if (action === "apply") {
    state.active = to;

    if (search) state.previous = null;
    else {
      s.save();
      restart(s);
    }
  }

  delete state.pending;
  s.save();
  console.log(JSON.stringify(result));

  return result;
}
