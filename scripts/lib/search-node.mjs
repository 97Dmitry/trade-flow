import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, unlinkSync, chmodSync } from "node:fs";
import { resolve } from "node:path";

export const image =
  "opensearchproject/opensearch:3.5.0@sha256:dbb01641baadae5104e18acd888bf05e8fdd9af3567fd30624a76ba3e5a31dec";
const root = "/usr/share/opensearch/config";

export function mounts(directory) {
  return [
    `${resolve("infra/opensearch/opensearch.yml")}:${root}/opensearch.yml:ro`,
    `${resolve("infra/opensearch/roles_mapping.yml")}:${root}/opensearch-security/roles_mapping.yml:ro`,
    `${directory}/users.yml:${root}/opensearch-security/internal_users.yml:ro`,
    ...["ca.pem", "node.pem", "node-key.pem"].map(
      (name) => `${directory}/${name}:${root}/${name}:ro`,
    ),
  ];
}

// Private test PKI. The CA key is never mounted and is removed after issuance.
export function initialize(directory, password) {
  mkdirSync(directory, { mode: 0o700 });
  const run = (...args) => execFileSync("openssl", args, { cwd: directory, stdio: "pipe" });

  run(
    "req",
    "-x509",
    "-newkey",
    "rsa:3072",
    "-nodes",
    "-days",
    "365",
    "-keyout",
    "ca.key",
    "-out",
    "ca.pem",
    "-subj",
    "/CN=TF Local CA",
  );

  try {
    run(
      "req",
      "-new",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      "node-key.pem",
      "-out",
      "node.csr",
      "-subj",
      "/CN=opensearch",
      "-addext",
      "subjectAltName=DNS:opensearch,DNS:localhost,IP:127.0.0.1",
      "-addext",
      "extendedKeyUsage=serverAuth,clientAuth",
    );
    run(
      "x509",
      "-req",
      "-in",
      "node.csr",
      "-CA",
      "ca.pem",
      "-CAkey",
      "ca.key",
      "-CAcreateserial",
      "-days",
      "180",
      "-copy_extensions",
      "copy",
      "-out",
      "node.pem",
    );
  } finally {
    unlinkSync(resolve(directory, "ca.key"));
  }

  const encrypted = execFileSync(
    "docker",
    [
      "run",
      "--rm",
      "--network",
      "none",
      "--cap-drop=ALL",
      "--entrypoint",
      "bash",
      "-e",
      "BOOTSTRAP",
      image,
      "-c",
      'plugins/opensearch-security/tools/hash.sh -p "$BOOTSTRAP"',
    ],
    {
      env: { PATH: process.env.PATH, HOME: process.env.HOME, BOOTSTRAP: password },
      encoding: "utf8",
      stdio: "pipe",
    },
  )
    .trim()
    .split("\n")
    .at(-1);
  if (!/^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(encrypted)) throw Error("Invalid password hash");
  writeFileSync(
    resolve(directory, "users.yml"),
    `_meta:\n  type: internalusers\n  config_version: 2\ntf_provision:\n  hash: "${encrypted}"\n  reserved: true\n  backend_roles: []\n`,
    { mode: 0o600 },
  );
  for (const name of ["ca.pem", "node.pem", "node-key.pem"])
    chmodSync(resolve(directory, name), 0o600);
}
