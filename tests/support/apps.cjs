const { createRequire } = require("node:module");
const { resolve } = require("node:path");

const fromApp = (name) => createRequire(resolve(__dirname, "../../apps", name, "package.json"));

exports.api = fromApp("api");
exports.web = fromApp("web");
exports.search = fromApp("search");
exports.worker = fromApp("worker");
exports.cli = fromApp("cli");
