import { createServer } from "node:http";
import { once } from "node:events";
import type { INestApplicationContext } from "@nestjs/common";
import { ResolveSession } from "@tradeflow/identity";
import { Server, type Socket } from "socket.io";
import type { devtoolsConfig } from "../safety/devtools";
import { creditWallet, type Owner } from "./credit";
import { parseSettings, presets } from "./settings";
import { authorized, Simulation } from "./simulation";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function authenticate(app: INestApplicationContext, socket: Socket): Promise<Owner | null> {
  const { cookie } = socket.handshake.headers;
  const tokens = cookie
    ?.split(";")
    .map((s) => s.trim())
    .filter((s) => s.startsWith("tf_demo_session="));
  const token = tokens?.length === 1 ? tokens[0].slice("tf_demo_session=".length) : "";
  const { orgId, userId, csrfToken } = socket.handshake.auth;
  if (!/^[a-f0-9]{64}$/.test(token) || typeof orgId !== "string" || !uuid.test(orgId)) return null;

  const session = await app.get(ResolveSession).execute(token);
  if (!session || session.userId !== userId || session.csrfToken !== csrfToken) return null;

  const owner = { orgId, actorId: session.userId, sessionId: session.sessionId };

  return (await authorized(owner)) ? owner : null;
}

async function execute(
  app: INestApplicationContext,
  simulation: Simulation,
  socket: Socket,
  input: unknown,
) {
  const owner = await authenticate(app, socket);
  if (!owner) return { ok: false, code: "FORBIDDEN" };

  const invalid = { ok: false, code: "INVALID_COMMAND" };
  if (!input || typeof input !== "object" || !("type" in input)) return invalid;

  if (input.type === "credit") {
    if (
      Object.keys(input).length !== 2 ||
      !("key" in input) ||
      typeof input.key !== "string" ||
      !uuid.test(input.key)
    )
      return invalid;

    return { ok: true, ...(await creditWallet(app, owner, input.key)) };
  }

  if (input.type === "start") {
    const custom = "settings" in input;
    if (Object.keys(input).length !== (custom ? 2 : 1)) return invalid;

    const settings = custom ? parseSettings(input.settings) : presets.active;
    if (!settings) return invalid;
    if (!simulation.start(owner, settings)) return { ok: false, code: "BUSY" };

    return { ok: true, ...simulation.status(owner) };
  }

  if (Object.keys(input).length !== 1) return invalid;

  switch (input.type) {
    case "stop":
      if (!(await simulation.stop(owner))) return { ok: false, code: "BUSY" };
      break;
    case "status":
      break;
    default:
      return invalid;
  }

  return { ok: true, ...simulation.status(owner) };
}

export async function serve(
  app: INestApplicationContext,
  config: ReturnType<typeof devtoolsConfig>,
) {
  const http = createServer((_, res) => res.writeHead(404).end());
  const io = new Server(http, {
    path: "/socket.io/devtools",
    serveClient: false,
    transports: ["websocket"],
    maxHttpBufferSize: 4096,
    allowRequest: (req, done) => done(null, req.headers.origin === config.origin),
  });
  const simulation = new Simulation(app);

  io.use(async (socket, next) => {
    const owner = await authenticate(app, socket).catch(() => null);

    next(owner ? undefined : new Error("FORBIDDEN"));
  });
  io.on("connection", (socket) => {
    socket.on("command", async (input: unknown, reply: unknown) => {
      if (typeof reply !== "function") return;

      const result = await execute(app, simulation, socket, input).catch(() => ({
        ok: false,
        code: "UNAVAILABLE",
      }));

      reply(result);
    });
  });
  http.listen(config.port, config.host);
  await once(http, "listening");
  await new Promise<void>((resolve) => {
    process.once("SIGTERM", resolve);
    process.once("SIGINT", resolve);
  });
  await io.close();
  await simulation.stop();
}
