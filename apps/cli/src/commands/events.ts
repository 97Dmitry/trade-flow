import { brokerAccess } from "@tradeflow/platform";
import { bootstrapTopics } from "@tradeflow/platform/cli";

export async function runEvents(command: string, args: string[]) {
  if (command === "events:bootstrap" && !args.length)
    return bootstrapTopics(brokerAccess("ddl"), Number(process.env.TF_RF ?? "1"));

  throw Error("INVALID_EVENT_COMMAND");
}
