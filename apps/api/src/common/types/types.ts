export type AuctionStatus = 'DRAFT' | 'PUBLISHED' | 'SOLD' | 'UNSOLD' | 'CANCELLED';
export type AuctionPhase =
  | 'DRAFT'
  | 'SCHEDULED'
  | 'LIVE'
  | 'SETTLING'
  | 'SOLD'
  | 'UNSOLD'
  | 'CANCELLED';
export type HoldStatus = 'ACTIVE' | 'RELEASED' | 'CAPTURED';
export type LedgerAccountType = 'AVAILABLE' | 'HELD' | 'ISSUANCE';
export type Currency = 'RUB';
export type MembershipRole = 'OWNER' | 'TRADER' | 'MANAGER' | 'VIEWER';
export type MembershipStatus = 'active' | 'revoked';
export type InvitationRole = 'MANAGER' | 'TRADER' | 'VIEWER';
export type JournalKind = 'HOLD' | 'RELEASE' | 'SETTLE' | 'DEMO_CREDIT';

export interface WalletAccount {
  id: string;
  type: 'AVAILABLE' | 'HELD';
}
