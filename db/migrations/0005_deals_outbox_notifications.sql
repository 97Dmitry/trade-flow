-- language=SQL
-- Stage 3: deals, outbox, notifications

-- Deals (сделки при закрытии аукциона)
CREATE TABLE deals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auction_id UUID NOT NULL UNIQUE REFERENCES auctions(id) ON DELETE CASCADE,
    winning_bid_id UUID NOT NULL UNIQUE REFERENCES bids(id) ON DELETE CASCADE,
    seller_org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    buyer_org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
    journal_transaction_id UUID NOT NULL UNIQUE REFERENCES journal_transactions(id) ON DELETE CASCADE,
    settled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_deals_auction_id ON deals(auction_id);
CREATE INDEX idx_deals_buyer_org_id ON deals(buyer_org_id);
CREATE INDEX idx_deals_seller_org_id ON deals(seller_org_id);

-- Outbox (события для публикации в браузер и между процессами)
CREATE TABLE outbox (
    event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    stream TEXT NOT NULL,
    aggregate_id UUID NOT NULL,
    version INTEGER NOT NULL,
    payload JSONB NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    lease_until TIMESTAMPTZ NULL,
    lease_token UUID NULL,
    published_at TIMESTAMPTZ NULL,
    last_error TEXT NULL
);

CREATE INDEX idx_outbox_unpublished ON outbox(aggregate_id, occurred_at) WHERE published_at IS NULL;
CREATE INDEX idx_outbox_next_attempt ON outbox(next_attempt_at) WHERE published_at IS NULL;

-- Notifications (персональные уведомления пользователей)
CREATE TABLE notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    recipient_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    source_event_id UUID NULL,
    kind TEXT NOT NULL,
    resource_id UUID NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    read_at TIMESTAMPTZ NULL
);

CREATE INDEX idx_notifications_recipient_unread ON notifications(recipient_user_id, org_id, read_at) WHERE read_at IS NULL;
CREATE UNIQUE INDEX idx_notifications_unique ON notifications(recipient_user_id, org_id, source_event_id, kind) WHERE source_event_id IS NOT NULL;
