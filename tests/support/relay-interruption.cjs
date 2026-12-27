require("./database.cjs");
const { worker } = require("./apps.cjs");

const { KafkaRelay, brokerAccess } = worker("@tradeflow/platform");
const relay = new KafkaRelay(process.env.RELAY_DATABASE_URL, brokerAccess("relay"));

relay.confirm = async (delivery, ack) => {
  process.send({ id: delivery.event_id, offset: String(ack.offset), partition: ack.partition });
  await new Promise(() => {});
};

relay.flush(1, 1200).catch(() => process.exit(1));
