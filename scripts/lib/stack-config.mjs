import { randomBytes } from "node:crypto";

export function brokerSecrets() {
  const roles = [
    "broker",
    "ddl",
    "relay",
    "analytics",
    "search",
    "notifications",
    "operator",
    "inspector",
  ];

  return {
    TF_CLUSTER_ID: randomBytes(16).toString("base64url"),
    ...Object.fromEntries(
      roles.map((role) => [`TF_${role.toUpperCase()}_PASSWORD`, randomBytes(24).toString("hex")]),
    ),
  };
}
