// Загружается только в дочернем reader одноразового стенда. Считаем попытку
// непосредственно перед транспортом. URL, токены и ID снимков в лог не попадают.
const { search } = require("../../support/apps.cjs");

const { SearchNode } = search("./dist/infrastructure/opensearch");
const request = SearchNode.prototype.request;

SearchNode.prototype.request = function (method, path, ...args) {
  if (method === "POST" && path.includes("/_search/point_in_time?")) console.log("TF-PIT-OPEN");

  return request.call(this, method, path, ...args);
};
