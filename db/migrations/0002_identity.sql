-- language=SQL
-- Stage 1: users, sessions, organizations, memberships, invitations, categories, wallets, ledger

-- Users
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email_normalized TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Sessions
CREATE TABLE sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_sessions_user_id ON sessions(user_id);
CREATE INDEX idx_sessions_token_hash ON sessions(token_hash);

-- Organizations
CREATE TABLE organizations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Memberships
CREATE TABLE memberships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE (org_id, user_id),
    role TEXT NOT NULL CHECK (role IN ('OWNER', 'MANAGER', 'TRADER', 'VIEWER')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_memberships_org_id ON memberships(org_id);
CREATE INDEX idx_memberships_user_id ON memberships(user_id);

-- Invitations
CREATE TABLE invitations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    email_normalized TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('MANAGER', 'TRADER', 'VIEWER')),
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    accepted_at TIMESTAMPTZ NULL,
    revoked_at TIMESTAMPTZ NULL,
    creator_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX idx_invitations_org_id ON invitations(org_id);
CREATE INDEX idx_invitations_token_hash ON invitations(token_hash);

-- Categories
CREATE TABLE categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL
);

INSERT INTO categories (code, label) VALUES
    ('equipment', 'Оборудование'),
    ('transport', 'Транспорт'),
    ('electronics', 'Электроника'),
    ('materials', 'Материалы'),
    ('other', 'Прочее')
ON CONFLICT (code) DO NOTHING;

-- Wallets
CREATE TABLE wallets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,
    currency TEXT NOT NULL DEFAULT 'RUB',
    available_minor BIGINT NOT NULL DEFAULT 0 CHECK (available_minor >= 0),
    held_minor BIGINT NOT NULL DEFAULT 0 CHECK (held_minor >= 0),
    version BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ledger accounts
CREATE TABLE ledger_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    type TEXT NOT NULL CHECK (type IN ('AVAILABLE', 'HELD', 'ISSUANCE')),
    currency TEXT NOT NULL DEFAULT 'RUB',
    owner_id UUID NULL, -- NULL for system issuance account; org_id for org accounts
    UNIQUE (type, owner_id)
);

-- Journal transactions
CREATE TABLE journal_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kind TEXT NOT NULL CHECK (kind IN ('DEMO_CREDIT', 'HOLD', 'RELEASE', 'SETTLE')),
    business_ref TEXT NOT NULL,
    auction_id UUID NULL,
    UNIQUE (kind, business_ref),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_journal_transactions_kind_ref ON journal_transactions(kind, business_ref);
CREATE INDEX idx_journal_transactions_auction_id ON journal_transactions(auction_id);

-- Journal entries
CREATE TABLE journal_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id UUID NOT NULL REFERENCES journal_transactions(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES ledger_accounts(id),
    signed_amount_minor BIGINT NOT NULL,
    line_no INTEGER NOT NULL,
    UNIQUE (transaction_id, line_no)
);

CREATE INDEX idx_journal_entries_transaction_id ON journal_entries(transaction_id);
CREATE INDEX idx_journal_entries_account_id ON journal_entries(account_id);

-- Trigger: each journal transaction must have exactly 2 non-zero lines summing to zero
CREATE OR REPLACE FUNCTION validate_journal_transaction() RETURNS TRIGGER AS $$
DECLARE
    line_count INTEGER;
    sum_amount BIGINT;
BEGIN
    -- Only validate on INSERT to journal_entries
    SELECT COUNT(*), COALESCE(SUM(signed_amount_minor), 0)
    INTO line_count, sum_amount
    FROM journal_entries
    WHERE transaction_id = NEW.transaction_id;

    IF line_count <> 2 THEN
        RAISE EXCEPTION 'Journal transaction must have exactly 2 lines, got %', line_count;
    END IF;

    IF sum_amount <> 0 THEN
        RAISE EXCEPTION 'Journal transaction lines must sum to zero, got %', sum_amount;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER validate_journal_transaction_trigger
    AFTER INSERT ON journal_entries
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION validate_journal_transaction();

-- Audit log
CREATE TABLE audit_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
    org_id UUID NULL REFERENCES organizations(id) ON DELETE SET NULL,
    request_id UUID NULL,
    action TEXT NOT NULL,
    entity_type TEXT NULL,
    entity_id UUID NULL,
    changes JSONB NULL,
    time TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_log_org_id_time ON audit_log(org_id, time);
CREATE INDEX idx_audit_log_action ON audit_log(action);

-- Idempotency keys (раздел 6.1)
CREATE TABLE idempotency_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    actor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    operation TEXT NOT NULL,
    key TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    http_status INTEGER NOT NULL,
    result_json JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (org_id, actor_id, operation, key)
);

CREATE INDEX idx_idempotency_keys_lookup ON idempotency_keys(org_id, actor_id, operation, key);
