// Точка остановки существует только в дочернем процессе изолированного теста.
const { consume, PgInbox } = require("../../apps/notifications-delivery/dist/infrastructure");

const record = PgInbox.prototype.record;

PgInbox.prototype.record = async function (event) {
  const created = await record.call(this, event);

  process.send({ id: event.eventId, created });
  await new Promise(() => {});
};

const url = process.env.DELIVERY_DATABASE_URL;

void consume(url, new PgInbox(url), new AbortController().signal);
