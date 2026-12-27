// Сгенерировано командой pnpm api:generate. Изменяйте scripts/contract.mjs.
export interface components { schemas: {
  Error: { "code": string; "message": string; "requestId": string; "details"?: Record<string, unknown> };
  Session: { "id": string; "email": string; "displayName": string; "csrfToken": string };
  Organization: { "id": string; "name": string; "role": "OWNER" | "MANAGER" | "TRADER" | "VIEWER"; "status": string };
  Invitation: { "id": string; "email": string; "role": "MANAGER" | "TRADER" | "VIEWER"; "expiresAt": string };
  Category: { "id": string; "code": string; "label": string };
  Auction: { "id": string; "title": string; "description": string | null; "categoryId": string | null; "city": string | null; "quantity": number | null; "unit": string | null; "startMinor": string | null; "stepMinor": string | null; "durationSeconds": number | null; "phase": "DRAFT" | "SCHEDULED" | "LIVE" | "SETTLING" | "CANCELLED" | "SOLD" | "UNSOLD"; "status": "DRAFT" | "PUBLISHED" | "CANCELLED" | "SOLD" | "UNSOLD"; "version": number; "bidCount": number; "amountMinor": string | null; "nextMinAmountMinor": string | null; "startsAt": string | null; "publishedAt": string | null; "endsAt": string | null; "initialEndsAt": string | null; "hardEndsAt": string | null; "settledAt": string | null; "serverTime": string; "cancellationReason": string | null };
  Listing: { "id": string; "title": string; "description": string | null; "categoryId": string | null; "city": string | null; "quantity": number | null; "unit": string | null; "startMinor": string | null; "stepMinor": string | null; "durationSeconds": number | null; "phase": "DRAFT" | "SCHEDULED" | "LIVE" | "SETTLING" | "CANCELLED" | "SOLD" | "UNSOLD"; "status": "DRAFT" | "PUBLISHED" | "CANCELLED" | "SOLD" | "UNSOLD"; "version": number; "bidCount": number; "amountMinor": string | null; "nextMinAmountMinor": string | null; "startsAt": string | null; "publishedAt": string | null; "endsAt": string | null; "initialEndsAt": string | null; "hardEndsAt": string | null; "settledAt": string | null; "serverTime": string; "cancellationReason": string | null; "sellerName": string; "category": string | null };
  Bid: { "id": string; "alias": string; "ordinal": number; "amountMinor": string; "acceptedAt": string; "isMine": boolean };
  Card: { "id": string; "title": string; "description": string | null; "categoryId": string | null; "city": string | null; "quantity": number | null; "unit": string | null; "startMinor": string | null; "stepMinor": string | null; "durationSeconds": number | null; "phase": "DRAFT" | "SCHEDULED" | "LIVE" | "SETTLING" | "CANCELLED" | "SOLD" | "UNSOLD"; "status": "DRAFT" | "PUBLISHED" | "CANCELLED" | "SOLD" | "UNSOLD"; "version": number; "bidCount": number; "amountMinor": string | null; "nextMinAmountMinor": string | null; "startsAt": string | null; "publishedAt": string | null; "endsAt": string | null; "initialEndsAt": string | null; "hardEndsAt": string | null; "settledAt": string | null; "serverTime": string; "cancellationReason": string | null; "sellerName": string; "category": string | null; "isSeller": boolean; "isLeading": boolean; "participation": "LEADING" | "OUTBID" | "WON" | "LOST" | null; "canBid": boolean; "canCancel": boolean; "canEdit": boolean; "bids": { "items": Array<components["schemas"]["Bid"]>; "nextCursor": string | null } };
  Receipt: { "auctionId": string; "bidId": string; "amountMinor": string; "ordinal": number; "version": number; "acceptedAt": string; "endsAt": string; "nextMinAmountMinor": string | null };
  Wallet: { "availableMinor": string; "heldMinor": string; "totalMinor": string; "version": string; "currency": "RUB" };
  Entry: { "id": string; "transactionId": string; "auctionId": string | null; "kind": "HOLD" | "RELEASE" | "SETTLE" | "DEMO_CREDIT"; "account": "AVAILABLE" | "HELD"; "signedAmountMinor": string; "createdAt": string };
  Hold: { "id": string; "auctionId": string; "amountMinor": string; "createdAt": string };
  WorkspaceLot: { "id": string; "title": string; "phase": "DRAFT" | "SCHEDULED" | "LIVE" | "SETTLING" | "CANCELLED" | "SOLD" | "UNSOLD"; "amountMinor": string | null; "endsAt": string | null; "participation": "LEADING" | "OUTBID" | "WON" | "LOST" | null };
  Deal: { "auctionId": string; "counterparty": string; "amountMinor": string; "settledAt": string; "transactionId": string | null };
  Notification: { "id": string; "kind": string; "resourceId": string | null; "createdAt": string; "readAt": string | null };
  Audit: { "id": string; "actorId": string | null; "action": string; "entityType": string; "entityId": string; "createdAt": string; "changes": Record<string, unknown> };
  Report: { "orgId": string; "period": { "from": string | null; "to": string | null }; "sales": { "count": number; "sumMinor": string }; "purchases": { "count": number; "sumMinor": string }; "winRatePercent": number | null; "activeHoldsMinor": string };
  Catalog: { "items": Array<components["schemas"]["Listing"]>; "nextCursor": string | null; "source"?: "postgres" | "opensearch"; "degradation"?: "SEARCH_UNAVAILABLE" | "SEARCH_STALE" | null };
  AnalyticsSummary: { "data": { "sales": { "count": number; "sumMinor": string }; "purchases": { "count": number; "sumMinor": string }; "wonLots": number; "participatedSoldLots": number; "winRatePercent": number | null; "winRateStatus"?: "confirmed" | "none" | "incomplete" }; "meta": { "generation": string; "computedAt": string; "measuredAt": string | null; "lastVerifiedAt": string | null; "freshness": "caught_up" | "lagging" | "incomplete" | "unknown"; "gaps": Array<"RANGE_LOST" | "QUARANTINE" | "MISSING_DEADLINE" | "TELEMETRY_UNAVAILABLE" | "PROJECTION_MISMATCH" | "INCOMPLETE_HISTORY"> } };
  Turnover: { "data": { "items": Array<{ "date": string; "category": string; "count": number; "sumMinor": string }> }; "meta": { "generation": string; "computedAt": string; "measuredAt": string | null; "lastVerifiedAt": string | null; "freshness": "caught_up" | "lagging" | "incomplete" | "unknown"; "gaps": Array<"RANGE_LOST" | "QUARANTINE" | "MISSING_DEADLINE" | "TELEMETRY_UNAVAILABLE" | "PROJECTION_MISMATCH" | "INCOMPLETE_HISTORY"> } };
  Activity: { "data": { "buyer": { "lots": number; "hours": Array<{ "day": string; "hour": number; "bids": number; "lots": number }> }; "seller": { "bids": number; "lots": number; "participants": number; "extendedLots": number; "known": number; "missing": number; "nearDeadline": number; "nearDeadlinePercent": number | null; "distribution": Array<{ "bids": number; "lots": number }> } }; "meta": { "generation": string; "computedAt": string; "measuredAt": string | null; "lastVerifiedAt": string | null; "freshness": "caught_up" | "lagging" | "incomplete" | "unknown"; "gaps": Array<"RANGE_LOST" | "QUARANTINE" | "MISSING_DEADLINE" | "TELEMETRY_UNAVAILABLE" | "PROJECTION_MISMATCH" | "INCOMPLETE_HISTORY"> } };
  PriceHistory: { "data": { "items": Array<{ "ordinal": number; "amountMinor": string; "acceptedAt": string; "endsAt": string }>; "nextCursor": string | null }; "meta": { "generation": string; "computedAt": string; "measuredAt": string | null; "lastVerifiedAt": string | null; "freshness": "caught_up" | "lagging" | "incomplete" | "unknown"; "gaps": Array<"RANGE_LOST" | "QUARANTINE" | "MISSING_DEADLINE" | "TELEMETRY_UNAVAILABLE" | "PROJECTION_MISMATCH" | "INCOMPLETE_HISTORY"> } };
} }
export interface paths {
  "/health/live": {
    get: { parameters: {  }; responses: { 200: { content: { "application/json": { "status": string; "time": string } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/health/ready": {
    get: { parameters: {  }; responses: { 200: { content: { "application/json": { "status": string; "time": string; "database": string; "redis": string } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/auth/register": {
    post: { parameters: { header: { "Origin": string } }; requestBody: { content: { "application/json": { "email": string; "password": string; "displayName": string } } }; responses: { 201: { content: { "application/json": { "id": string; "email": string; "displayName": string; "status": string } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/auth/login": {
    post: { parameters: { header: { "Origin": string } }; requestBody: { content: { "application/json": { "email": string; "password": string } } }; responses: { 200: { content: { "application/json": components["schemas"]["Session"] } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/auth/logout": {
    post: { parameters: { header: { "Origin": string; "X-CSRF-Token": string } }; responses: { 200: { content: { "application/json": { "ok": boolean } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/me": {
    get: { parameters: {  }; responses: { 200: { content: { "application/json": components["schemas"]["Session"] } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/organizations": {
    post: { parameters: { header: { "Origin": string; "X-CSRF-Token": string; "Idempotency-Key"?: string } }; requestBody: { content: { "application/json": { "name": string } } }; responses: { 201: { content: { "application/json": { "id": string; "name": string; "status": string } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/organizations/mine": {
    get: { parameters: { query?: { "cursor"?: string; "limit"?: number } }; responses: { 200: { content: { "application/json": { "items": Array<components["schemas"]["Organization"]>; "nextCursor": string | null } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/members": {
    get: { parameters: { query?: { "cursor"?: string; "limit"?: number }; header: { "X-Organization-Id": string } }; responses: { 200: { content: { "application/json": { "items": Array<{ "id": string; "orgId": string; "orgName": string; "userId": string; "userEmail": string; "userDisplayName": string; "role": "OWNER" | "MANAGER" | "TRADER" | "VIEWER"; "status": string }>; "nextCursor": string | null } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/members/{userId}": {
    patch: { parameters: { path: { "userId": string }; header: { "X-Organization-Id": string; "Origin": string; "X-CSRF-Token": string } }; requestBody: { content: { "application/json": { "role": "MANAGER" | "TRADER" | "VIEWER" } } }; responses: { 200: { content: { "application/json": { "id": string; "userId": string; "role": "OWNER" | "MANAGER" | "TRADER" | "VIEWER"; "status": string } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
    delete: { parameters: { path: { "userId": string }; header: { "X-Organization-Id": string; "Origin": string; "X-CSRF-Token": string } }; responses: { 200: { content: { "application/json": { "ok": boolean } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/invitations": {
    post: { parameters: { header: { "X-Organization-Id": string; "Origin": string; "X-CSRF-Token": string; "Idempotency-Key"?: string } }; requestBody: { content: { "application/json": { "email": string; "role": "MANAGER" | "TRADER" | "VIEWER" } } }; responses: { 201: { content: { "application/json": { "invitationId": string; "token": string; "message": string } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
    get: { parameters: { query?: { "cursor"?: string; "limit"?: number }; header: { "X-Organization-Id": string } }; responses: { 200: { content: { "application/json": { "items": Array<components["schemas"]["Invitation"]>; "nextCursor": string | null } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/invitations/accept": {
    post: { parameters: { header: { "Origin": string; "X-CSRF-Token": string } }; requestBody: { content: { "application/json": { "token": string } } }; responses: { 200: { content: { "application/json": { "orgId": string; "orgName": string; "role": "MANAGER" | "TRADER" | "VIEWER" } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/invitations/{id}": {
    delete: { parameters: { path: { "id": string }; header: { "X-Organization-Id": string; "Origin": string; "X-CSRF-Token": string } }; responses: { 200: { content: { "application/json": { "ok": boolean } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/categories": {
    get: { parameters: { header: { "X-Organization-Id": string } }; responses: { 200: { content: { "application/json": { "items": Array<components["schemas"]["Category"]>; "nextCursor": string | null } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/auctions": {
    get: { parameters: { query?: { "cursor"?: string; "limit"?: number; "visibleIds"?: string; "q"?: string; "category"?: string; "city"?: string; "phase"?: "SCHEDULED" | "LIVE" | "SETTLING"; "minPriceMinor"?: string; "maxPriceMinor"?: string; "sort"?: "price_asc" | "price_desc" | "newest" | "ending_soon" | "relevance" }; header: { "X-Organization-Id": string } }; responses: { 200: { content: { "application/json": components["schemas"]["Catalog"] } }; 409: { content: { "application/json": components["schemas"]["Error"] } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
    post: { parameters: { header: { "X-Organization-Id": string; "Origin": string; "X-CSRF-Token": string; "Idempotency-Key": string } }; requestBody: { content: { "application/json": { "title": string; "description"?: string; "categoryId"?: string; "city"?: string; "quantity"?: number; "unit"?: string; "startMinor"?: string; "stepMinor"?: string; "durationSeconds"?: number; "startsAt"?: string | "now" } } }; responses: { 201: { content: { "application/json": components["schemas"]["Auction"] } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/auctions/{id}": {
    patch: { parameters: { path: { "id": string }; header: { "X-Organization-Id": string; "Origin": string; "X-CSRF-Token": string; "Idempotency-Key"?: string } }; requestBody: { content: { "application/json": { "title"?: string; "description"?: string | null; "categoryId"?: string | null; "city"?: string | null; "quantity"?: number | null; "unit"?: string | null; "startMinor"?: string | null; "stepMinor"?: string | null; "durationSeconds"?: number | null; "startsAt"?: string | "now"; "expectedVersion": number } } }; responses: { 200: { content: { "application/json": components["schemas"]["Auction"] } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
    get: { parameters: { path: { "id": string }; header: { "X-Organization-Id": string } }; responses: { 200: { content: { "application/json": components["schemas"]["Card"] } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/auctions/{id}/publish": {
    post: { parameters: { path: { "id": string }; header: { "X-Organization-Id": string; "Origin": string; "X-CSRF-Token": string; "Idempotency-Key": string } }; requestBody: { content: { "application/json": { "expectedVersion": number } } }; responses: { 200: { content: { "application/json": components["schemas"]["Auction"] } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/auctions/{id}/cancel": {
    post: { parameters: { path: { "id": string }; header: { "X-Organization-Id": string; "Origin": string; "X-CSRF-Token": string; "Idempotency-Key": string } }; requestBody: { content: { "application/json": { "expectedVersion": number; "reason": string } } }; responses: { 200: { content: { "application/json": components["schemas"]["Auction"] } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/auctions/{id}/bids": {
    get: { parameters: { path: { "id": string }; query?: { "cursor"?: string; "limit"?: number }; header: { "X-Organization-Id": string } }; responses: { 200: { content: { "application/json": { "items": Array<components["schemas"]["Bid"]>; "nextCursor": string | null } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
    post: { parameters: { path: { "id": string }; header: { "X-Organization-Id": string; "Origin": string; "X-CSRF-Token": string; "Idempotency-Key": string } }; requestBody: { content: { "application/json": { "amountMinor": string } } }; responses: { 201: { content: { "application/json": components["schemas"]["Receipt"] } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/me/auctions": {
    get: { parameters: { query?: { "cursor"?: string; "limit"?: number; "phase"?: "DRAFT" | "SCHEDULED" | "LIVE" | "SETTLING" | "CANCELLED" | "SOLD" | "UNSOLD" }; header: { "X-Organization-Id": string } }; responses: { 200: { content: { "application/json": { "items": Array<components["schemas"]["WorkspaceLot"]>; "nextCursor": string | null } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/me/participations": {
    get: { parameters: { query?: { "cursor"?: string; "limit"?: number; "phase"?: "DRAFT" | "SCHEDULED" | "LIVE" | "SETTLING" | "CANCELLED" | "SOLD" | "UNSOLD"; "participation"?: "LEADING" | "OUTBID" | "WON" | "LOST" }; header: { "X-Organization-Id": string } }; responses: { 200: { content: { "application/json": { "items": Array<components["schemas"]["WorkspaceLot"]>; "nextCursor": string | null } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/deals/{auctionId}": {
    get: { parameters: { path: { "auctionId": string }; header: { "X-Organization-Id": string } }; responses: { 200: { content: { "application/json": components["schemas"]["Deal"] } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/wallet": {
    get: { parameters: { header: { "X-Organization-Id": string } }; responses: { 200: { content: { "application/json": components["schemas"]["Wallet"] } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/wallet/holds": {
    get: { parameters: { query?: { "cursor"?: string; "limit"?: number }; header: { "X-Organization-Id": string } }; responses: { 200: { content: { "application/json": { "items": Array<components["schemas"]["Hold"]>; "nextCursor": string | null } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/wallet/entries": {
    get: { parameters: { query?: { "cursor"?: string; "limit"?: number; "from"?: string; "to"?: string; "kind"?: "HOLD" | "RELEASE" | "SETTLE" | "DEMO_CREDIT"; "auctionId"?: string }; header: { "X-Organization-Id": string } }; responses: { 200: { content: { "application/json": { "items": Array<components["schemas"]["Entry"]>; "nextCursor": string | null } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/wallet/entries.csv": {
    get: { parameters: { query?: { "from"?: string; "to"?: string; "kind"?: "HOLD" | "RELEASE" | "SETTLE" | "DEMO_CREDIT"; "auctionId"?: string }; header: { "X-Organization-Id": string } }; responses: { 200: { content: { "text/csv": string } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/notifications": {
    get: { parameters: { query?: { "cursor"?: string; "limit"?: number; "unread"?: boolean }; header: { "X-Organization-Id": string } }; responses: { 200: { content: { "application/json": { "items": Array<components["schemas"]["Notification"]>; "nextCursor": string | null } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/notifications/{id}/read": {
    patch: { parameters: { path: { "id": string }; header: { "X-Organization-Id": string; "Origin": string; "X-CSRF-Token": string } }; responses: { 200: { content: { "application/json": { "status": string } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/audit": {
    get: { parameters: { query?: { "from"?: string; "to"?: string; "cursor"?: string; "limit"?: number; "action"?: string }; header: { "X-Organization-Id": string } }; responses: { 200: { content: { "application/json": { "items": Array<components["schemas"]["Audit"]>; "nextCursor": string | null } } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/reports/summary": {
    get: { parameters: { query?: { "from"?: string; "to"?: string }; header: { "X-Organization-Id": string } }; responses: { 200: { content: { "application/json": components["schemas"]["Report"] } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/reports/summary.csv": {
    get: { parameters: { query?: { "from"?: string; "to"?: string }; header: { "X-Organization-Id": string } }; responses: { 200: { content: { "text/csv": string } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/analytics/summary": {
    get: { parameters: { query: { "from": string; "to": string }; header: { "X-Organization-Id": string } }; responses: { 200: { content: { "application/json": components["schemas"]["AnalyticsSummary"] } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/analytics/turnover": {
    get: { parameters: { query: { "from": string; "to": string; "side": "buy" | "sell"; "bucket": "day" | "month"; "groupBy"?: "none" | "category" }; header: { "X-Organization-Id": string } }; responses: { 200: { content: { "application/json": components["schemas"]["Turnover"] } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/analytics/activity": {
    get: { parameters: { query: { "from": string; "to": string }; header: { "X-Organization-Id": string } }; responses: { 200: { content: { "application/json": components["schemas"]["Activity"] } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
  "/analytics/auctions/{id}/price-history": {
    get: { parameters: { path: { "id": string }; query?: { "cursor"?: string; "limit"?: number }; header: { "X-Organization-Id": string } }; responses: { 200: { content: { "application/json": components["schemas"]["PriceHistory"] } }; default: { content: { "application/json": components["schemas"]["Error"] } } } };
  };
}
