-- language=SQL
-- Stage 2: auctions, auction_participants, bids, holds

-- Auctions
CREATE TABLE auctions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    seller_org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    creator_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (length(title) BETWEEN 5 AND 140),
    description TEXT NOT NULL CHECK (length(description) BETWEEN 20 AND 5000),
    category_id UUID NOT NULL REFERENCES categories(id),
    city TEXT NOT NULL CHECK (length(city) BETWEEN 2 AND 80),
    quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 1000000),
    unit TEXT NOT NULL CHECK (length(unit) BETWEEN 1 AND 20),
    start_minor BIGINT NOT NULL CHECK (start_minor > 0),
    step_minor BIGINT NOT NULL CHECK (step_minor > 0),
    duration_seconds INTEGER NOT NULL CHECK (duration_seconds BETWEEN 120 AND 604800),
    status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'SOLD', 'UNSOLD', 'CANCELLED', 'SETTLING')),
    published_at TIMESTAMPTZ NULL,
    starts_at TIMESTAMPTZ NULL,
    initial_ends_at TIMESTAMPTZ NULL,
    ends_at TIMESTAMPTZ NULL,
    hard_ends_at TIMESTAMPTZ NULL,
    leading_bid_id UUID NULL,
    bid_count INTEGER NOT NULL DEFAULT 0 CHECK (bid_count >= 0),
    version INTEGER NOT NULL DEFAULT 1,
    cancellation_reason TEXT NULL CHECK (length(cancellation_reason) BETWEEN 5 AND 500),
    settled_at TIMESTAMPTZ NULL,
    next_retry_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_auctions_status_ends_at ON auctions(status, ends_at) WHERE status = 'PUBLISHED';
CREATE INDEX idx_auctions_seller_org_id ON auctions(seller_org_id, created_at DESC);
CREATE INDEX idx_auctions_created_at ON auctions(created_at DESC);

-- Full-text search by title and description
CREATE INDEX idx_auctions_search ON auctions USING GIN (
    to_tsvector('russian', coalesce(title, '') || ' ' || coalesce(description, ''))
);

-- Auction participants
CREATE TABLE auction_participants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auction_id UUID NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    alias_no INTEGER NOT NULL CHECK (alias_no > 0),
    UNIQUE (auction_id, org_id),
    UNIQUE (auction_id, alias_no)
);

CREATE INDEX idx_auction_participants_auction_id ON auction_participants(auction_id);
CREATE INDEX idx_auction_participants_org_id ON auction_participants(org_id);

-- Bids
CREATE TABLE bids (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auction_id UUID NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
    bidder_org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    actor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
    ordinal INTEGER NOT NULL,
    accepted_at TIMESTAMPTZ NOT NULL,
    previous_ends_at TIMESTAMPTZ NOT NULL,
    new_ends_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (auction_id, ordinal)
);

CREATE INDEX idx_bids_auction_ordinal ON bids(auction_id, ordinal DESC);
CREATE INDEX idx_bids_bidder_org ON bids(bidder_org_id, created_at DESC);

-- Holds
CREATE TABLE holds (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auction_id UUID NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
    bid_id UUID NOT NULL UNIQUE REFERENCES bids(id) ON DELETE CASCADE,
    wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RELEASED', 'CAPTURED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at TIMESTAMPTZ NULL
);

CREATE INDEX idx_holds_wallet_active ON holds(wallet_id) WHERE status = 'ACTIVE';
CREATE INDEX idx_holds_auction_active ON holds(auction_id) WHERE status = 'ACTIVE';
CREATE INDEX idx_holds_bid_id ON holds(bid_id);
CREATE UNIQUE INDEX idx_holds_auction_active_one ON holds(auction_id) WHERE status = 'ACTIVE';

-- Foreign key: leading_bid_id must belong to the auction
ALTER TABLE auctions
    ADD CONSTRAINT fk_auctions_leading_bid
    FOREIGN KEY (leading_bid_id) REFERENCES bids(id);

-- Deferred trigger to validate leading_bid_id belongs to the same auction
CREATE OR REPLACE FUNCTION validate_leading_bid() RETURNS TRIGGER AS $$
DECLARE
    bid_auction_id UUID;
BEGIN
    IF NEW.leading_bid_id IS NOT NULL THEN
        SELECT auction_id INTO bid_auction_id FROM bids WHERE id = NEW.leading_bid_id;
        IF bid_auction_id IS NULL OR bid_auction_id <> NEW.id THEN
            RAISE EXCEPTION 'Leading bid must belong to the same auction';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER validate_leading_bid_trigger
    AFTER INSERT OR UPDATE OF leading_bid_id ON auctions
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION validate_leading_bid();
