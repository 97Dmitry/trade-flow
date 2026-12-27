// Загружается только в одноразовом дочернем процессе интеграционного теста.
if (process.env.NODE_ENV !== "test" || !process.send) throw Error("Test process required");

const {
  BulkWriter,
} = require("../../../apps/search/dist/infrastructure/opensearch/bulk-writer.js");

const write = BulkWriter.prototype.write;

BulkWriter.prototype.write = async function (batch) {
  await write.call(this, batch);
  process.kill(process.pid, "SIGKILL");
};
