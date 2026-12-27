export function withOrganization(path: string, orgId?: string) {
  const origin = "https://local.invalid";
  const url = new URL(path, origin);
  if (!path.startsWith("/") || path.startsWith("//") || url.origin !== origin)
    throw new TypeError("Expected local path");
  if (orgId) url.searchParams.set("org", orgId);

  return url.pathname + url.search + url.hash;
}

export function restoreChoice(orgs: readonly { id: string }[], stored: string | null) {
  if (stored) return orgs.find((o) => o.id === stored)?.id;

  return orgs.length === 1 ? orgs[0].id : undefined;
}
