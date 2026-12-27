import type { MembershipRole } from "@tradeflow/organization";

type Access = "probe" | "metrics" | "anonymous" | "account" | "member" | readonly MembershipRole[];
const owner = ["OWNER"] as const;
const manage = ["OWNER", "MANAGER"] as const;
const trade = ["OWNER", "TRADER"] as const;

/** Минимальные полномочия маршрута. Права на конкретный объект проверяет команда или запрос. */
export const routeAccess: Readonly<Record<string, Access | undefined>> = {
  "GET /health/live": "probe",
  "GET /health/ready": "probe",
  "GET /metrics": "metrics",
  "POST /auth/register": "anonymous",
  "POST /auth/login": "anonymous",
  "POST /auth/logout": "account",
  "GET /me": "account",
  "POST /organizations": "account",
  "GET /organizations/mine": "account",
  "GET /members": owner,
  "PATCH /members/:userId": owner,
  "DELETE /members/:userId": owner,
  "POST /invitations": owner,
  "GET /invitations": owner,
  "POST /invitations/accept": "account",
  "DELETE /invitations/:id": owner,
  "GET /categories": "member",
  "GET /auctions": "member",
  "POST /auctions": manage,
  "GET /auctions/:id": "member",
  "PATCH /auctions/:id": manage,
  "POST /auctions/:id/publish": manage,
  "POST /auctions/:id/cancel": manage,
  "GET /auctions/:id/bids": "member",
  "POST /auctions/:id/bids": trade,
  "GET /me/auctions": "member",
  "GET /me/participations": "member",
  "GET /deals/:auctionId": "member",
  "GET /wallet": trade,
  "GET /wallet/holds": trade,
  "GET /wallet/entries": owner,
  "GET /wallet/entries.csv": owner,
  "GET /notifications": "member",
  "PATCH /notifications/:id/read": "member",
  "GET /audit": owner,
  "GET /reports/summary": owner,
  "GET /reports/summary.csv": owner,
  "GET /analytics/summary": owner,
  "GET /analytics/turnover": owner,
  "GET /analytics/activity": owner,
  "GET /analytics/auctions/:id/price-history": owner,
};
