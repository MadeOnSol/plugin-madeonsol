/**
 * MadeOnSol API client.
 * Two auth modes: MadeOnSol API key (`msk_`, recommended) or x402 micropayments.
 *
 * v1.0 breaking change: RapidAPI auth has been removed (marketplace retired 2026-04-19).
 * Get a free `msk_` key at https://madeonsol.com/pricing.
 */

import { VERSION } from "./version.js";

const DEFAULT_BASE = "https://madeonsol.com";

/**
 * Build a query string from optional params, dropping anything unset.
 *
 * An omitted argument must not reach the wire: the routes use strict Zod
 * schemas, so `?tier=` (empty) is rejected with a 400 rather than read as
 * "not supplied".
 */
function buildQs(params?: Record<string, string | number | boolean | undefined>): string {
  if (!params) return "";
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

type AuthMode = "madeonsol" | "x402" | "none";

export interface MadeOnSolClientOptions {
  baseUrl?: string;
  /** MadeOnSol API key — get one free at https://madeonsol.com/pricing. Preferred. */
  apiKey?: string;
  /** x402 payment-enabled fetch (for AI agents with SVM_PRIVATE_KEY). */
  fetchFn?: typeof fetch;
  /** Skip the "no apiKey or fetchFn" console warning (the plugin's init logs its own). */
  quiet?: boolean;
}

export interface RateLimitInfo {
  limit?: string;
  remaining?: string;
  reset?: string;
  requestId?: string;
}

/** Net buy/sell flow for a token over a rolling window. Returned by `getTokenFlow`. */
export interface TokenFlow {
  mint: string;
  window: "1h" | "24h";
  from: number;
  unique_wallets: number;
  unique_buyers: number;
  unique_sellers: number;
  buy_count: number;
  sell_count: number;
  total_trades: number;
  buy_sol: number;
  sell_sol: number;
  net_sol: number;
  trades_per_wallet: number;
  /** v1.19.4 — trade-coverage disclosure; when `in_scope` is false the zero counts mean "not covered", not "no activity". */
  coverage?: TradeCoverage;
}

/**
 * Deployer self-activity block on `getTokenRisk` (v1.19). Create-tx self-buy snapshot +
 * dev-sell rollup + a LIVE on-chain holdings check ("is the dev wallet empty NOW").
 * `null` on the parent means the mint has no deployer-pipeline row — absent, not clean.
 */
export interface TokenRiskDev {
  wallet: string | null;
  launchpad: string | null;
  deployed_at: string | null;
  /** Create-tx self-buy snapshot — null on rows pre-dating the rollup or launchlab. */
  buy_sol: number | null;
  buy_tokens: number | null;
  buy_supply_pct: number | null;
  /** Post-create buys on the dev's own mint (catches the same-second-separate-tx dev buy). */
  bought_tokens_after: number | null;
  sold_tokens: number | null;
  sold_sol: number | null;
  first_sell_at: string | null;
  last_sell_at: string | null;
  /** Live on-chain holdings (cached RPC read); null = RPC unavailable right now. */
  holdings_tokens: number | null;
  /** Holdings as % of supply — pump.fun 1B denominator; null for other launchpads. */
  holdings_supply_pct: number | null;
  /** Is the dev wallet empty NOW (<1 token)? null when holdings unknown. */
  wallet_empty: boolean | null;
  /** DEPRECATED boolean view of transfer_status: true = "suspected" (never verified), false = "none_detected", null = "unknown". */
  transferred_out: boolean | null;
  /** Audit 2026-09-21 — suspected | none_detected | unknown. */
  transfer_status?: "suspected" | "none_detected" | "unknown";
  transfer_reason?: string;
  holdings_observed_at?: string | null;
  activity_rollup_through?: string | null;
}

/**
 * Trade-coverage honesty block (v1.19.4). The trade tape starts 2026-04-12
 * (`history_start`, unix sec) and is launchpad-pipeline scoped (`scope`).
 * `in_scope`: `true` = persisted trades exist for the mint/wallet · `false` =
 * outside the write-gate (read zeros as "not covered", NOT "no activity") ·
 * `null` = probe unavailable. `note` explains the gap when `in_scope` is
 * `false`/`null`. Absent on older cached responses.
 */
export type TradeCoverage = {
  history_start: number;
  scope: string;
  in_scope?: boolean | null;
  note?: string;
  /** Audit 2026-09-21 — presence (data_observed) vs current-gate eligibility vs completeness. */
  data_observed?: boolean | null;
  eligibility?: "eligible" | "lapsed" | "excluded" | "unknown" | "admitted_previously" | "not_applicable" | null;
  eligibility_basis?: string | null;
  completeness?: "not_verified";
  /** Server 2026-09-30 — buys under min_sol SOL (under min_stable_usd in USDC/USDT) are not stored; SOL-receiving sells are kept at any size. Streams, prices and candles are not subject to it. */
  size_floor?: { min_sol: number; min_stable_usd: number; applies_to: string };
};

/** Transparent 0–100 risk score (higher = riskier): risk evidence for your own policy, not a verdict. Returned by `getTokenRisk`. */
export interface TokenRisk {
  mint: string;
  risk_score: number;
  band: string;
  /** status: ok | warn | danger | unknown | not_assessed (the last two carry 0 points and never pass). */
  factors?: Array<{ key?: string; label: string; status: "ok" | "warn" | "danger" | "unknown" | "not_assessed" | (string & {}); points?: number; detail: string }>;
  inputs?: Record<string, unknown>;
  /** v1.19 — deployer self-activity block (null = no deployer-pipeline row). Single-mint endpoint only. */
  dev?: TokenRiskDev | null;
  /** v1.19.4 — trade-coverage disclosure (single-mint endpoint). Its `note` names the split: trade-derived sub-fields are pipeline-scoped, on-chain sub-fields are unaffected. */
  coverage?: TradeCoverage;
  /** Audit 2026-09-21 (score_version "v2") — "incomplete" = the score is a lower bound; band is never "safe" then. */
  assessment?: { status: "complete" | "incomplete"; unknown_inputs: string[]; not_assessed: string[]; explanations?: Record<string, string> & { band_cap?: string } };
  dev_status?: "ok" | "not_found" | "unavailable";
  score_version?: string;
  as_of?: string;
}

/** One bundle-cohort wallet. ULTRA callers additionally get `kol_name`, `win_rate`, `bot_confidence`, `tokens_held`. */
export interface TokenBundleWallet {
  rank: number;
  wallet: string;
  held_ratio: number | null;
  has_sold: boolean;
  atomic: boolean;
  is_kol: boolean;
  kol_name?: string;
  win_rate?: number;
  bot_confidence?: number;
  tokens_held?: number;
}

/**
 * Bundle-cohort holdings for a token. `held_pct_of_supply` is the headline rug/insider
 * signal: how much of supply the same-slot "bundle" wallets STILL hold. Returned by `getTokenBundle`.
 * BASIC get the `bundle` block only (`wallets: []`); PRO adds top-10 flags-only wallets;
 * ULTRA adds KOL identity + win rate + bot confidence.
 */
export interface TokenBundle {
  mint: string;
  bundle: {
    wallet_count: number;
    bundle_kind: "atomic_tx" | "same_slot" | "none";
    held_ratio: number | null;
    /** HEADLINE — fraction of total supply the bundle cohort still holds (0–1, or null). */
    held_pct_of_supply: number | null;
    fully_exited: boolean;
    buy_volume: number;
    tokens_held: number;
  };
  wallets: TokenBundleWallet[];
  /** v1.19.4 — trade-coverage disclosure (absent on older cached responses). */
  coverage?: TradeCoverage;
}

/** A per-mint entry in the batch-risk response: a risk result (with `as_of`), or an error object. */
export type BatchRiskEntry =
  | (TokenRisk & { as_of: string })
  | { mint: string; error: "not_tracked" | "error" };

/** Response of `getTokenRiskBatch`. `tokens` preserves de-duplicated input order; `count` = unique mints. */
export interface BatchRiskResponse {
  tokens: BatchRiskEntry[];
  count: number;
}

/** One DEX pool a token trades in. Returned inside `getTokenPools`. */
export interface TokenPool {
  pool_address: string;
  dex: string;
  quote_mint: string;
  liquidity_usd: number;
  last_price_sol: number;
  last_swap_at: string;
  amm_id: string;
  is_active: boolean;
}

/**
 * Per-venue liquidity map for a token — every DEX pool it trades in, live vs parked,
 * fragmentation + top-pool share. Returned by `getTokenPools`.
 */
export interface TokenPools {
  mint: string;
  pools: TokenPool[];
  summary: {
    pool_count: number;
    active_pool_count: number;
    dex_count: number;
    dexes: string[];
    total_liquidity_usd: number;
    primary_pool: string | null;
    primary_dex: string | null;
    top_pool_share_pct: number | null;
  };
}

/** One buy-size quote inside a `getTokenDepth` pool. */
export interface TokenDepthQuote {
  size_sol: number;
  tokens_out: number;
  avg_price_sol: number;
  price_impact_pct: number;
}

/** A pool with computable depth, inside `getTokenDepth`. */
export interface TokenDepthPool {
  pool_address: string;
  dex: string;
  quote_mint: string;
  pool_model: string | null;
  liquidity_usd: number | null;
  is_active: boolean;
  depth_available: true;
  model: string;
  fee_pct: number;
  /** "stream" = stored stream reserves; "live_rpc" = live curve virtual reserves (pump.fun/bonk). */
  source: "stream" | "live_rpc";
  reserves_age_ms: number;
  spot_price_sol: number;
  quotes: TokenDepthQuote[];
  /** SOL required to move the pool's spot price by 1% / 5% / 10%. */
  to_move_price: { "1pct": number; "5pct": number; "10pct": number };
}

/** A tracked pool we can't compute depth for — honesty marker with a `reason`. */
export interface TokenDepthUnsupportedPool {
  pool_address: string;
  dex: string;
  quote_mint: string;
  pool_model: string | null;
  liquidity_usd: number | null;
  is_active: boolean;
  reason: string;
}

/**
 * Per-pool price-impact / slippage for a token — "how much SOL to move price N%".
 * Impact is per-pool, NOT router-optimal. Returned by `getTokenDepth`.
 * `found: false` (empty `pools`) means no pool has sufficient authoritative data
 * for depth — tracked pools that lack it are in `unsupported_pools` with a `reason`.
 */
export interface TokenDepth {
  mint: string;
  found: boolean;
  sol_usd?: number | null;
  sizes_sol: number[];
  primary_pool?: string | null;
  pools: TokenDepthPool[];
  unsupported_pools: TokenDepthUnsupportedPool[];
  note?: string;
}

/** One ranked holder inside `getTokenHolders` (owner wallet, token accounts merged). */
export interface TokenHolderEntry {
  rank: number;
  owner: string;
  token_accounts: string[];
  /** Raw u64 as a decimal STRING — never a float. */
  amount_raw: string;
  amount: number | null;
  pct_of_supply: number | null;
  /** Share of supply minus pools / bonding curves / burns. */
  pct_of_circulating: number | null;
  /** From MadeOnSol wallet intelligence. Empty = unknown to us, NOT verified clean. */
  labels: Array<"deployer" | "kol" | "early_buyer" | "buyer" | "bundle" | "bot" | "dump_cluster">;
  kol_name: string | null;
  early_buyer_rank: number | null;
  bot_confidence: "none" | "low" | "medium" | "high" | null;
  historical_win_rate: number | null;
}

/**
 * An owner EXCLUDED from the circulating denominator, named where we can:
 * `pool` (dex + pool_address set) | `bonding_curve` (pump.fun / LaunchLab) | `burn` |
 * `program_account` (off-curve owner we could not attribute).
 */
export interface TokenHolderExcluded {
  owner: string;
  token_accounts: string[];
  amount_raw: string;
  pct_of_supply: number | null;
  reason: "pool" | "bonding_curve" | "burn" | "program_account";
  dex: string | null;
  pool_address: string | null;
}

/**
 * Live holder census + concentration — who holds NOW. Returned by `getTokenHolders`.
 * `concentration.holder_count` is EXACT (census) and null ONLY when the census
 * was not served: provider refusal, timeout, or balances above the mint supply (see `source.census_fallback_reason`) — never trade-estimated.
 * Raw amounts are u64 STRINGS. Disclosure PRO 10 / ULTRA 50 / BUSINESS 100.
 */
export interface TokenHolders {
  mint: string;
  slot: number | null;
  as_of: string | null;
  holders: TokenHolderEntry[];
  count: number;
  disclosed: number;
  excluded: TokenHolderExcluded[];
  concentration: {
    holder_count: number | null;
    holder_count_source: "census" | "index" | null;
    token_accounts_nonzero: number | null;
    supply_raw: string | null;
    supply_source?: "index_mint_account" | "mint_account" | "token_prices_cache" | "rpc_token_supply" | null;
    supply_consistent?: boolean;
    circulating_raw: string | null;
    decimals: number | null;
    top1_share: number | null;
    top10_share: number | null;
    top20_share: number | null;
    top50_share: number | null;
    top100_share: number | null;
    pool_and_program_pct: number | null;
    pool_pct: number | null;
    burned_pct: number | null;
    program_pct: number | null;
    deployer_pct: number | null;
    kol_pct: number | null;
    early_buyer_pct: number | null;
    bundle_pct: number | null;
    bot_pct: number | null;
    dump_cluster_pct: number | null;
    distinct_owners_in_top20: number;
    ranked_owners_available: number;
  };
  deployer: { wallet: string; tier: string; bonding_rate: number | null } | null;
  source: {
    method: "getProgramAccounts_census" | "getTokenLargestAccounts" | "holder_index";
    token_program: string | null;
    rpc_cap: number;
    commitment: string;
    scan_ms: number | null;
    census_fallback_reason: string | null;
    note: string;
  };
}

// ── Token locks & vesting (GET /tokens/{mint}/locks, /tokens/locks, /tokens/unlocks — PRO+, keyed API only) ──

export type TokenLockProgram = "streamflow" | "jupiter_lock" | "bonfida_vesting";
export type TokenLockKind = "lock" | "vesting";
export type TokenLockStatus = "active" | "completed" | "cancelled" | "closed";
export type TokenUnlockEventKind = "cliff" | "period" | "final" | "tranche";

/** The next unlock event of a contract (or the nearest one across a mint's contracts). */
export interface TokenLockNextUnlock {
  at: string;
  kind: TokenUnlockEventKind;
  /** Base units as a digit STRING. */
  amount_raw: string;
  amount: number | null;
  amount_usd: number | null;
  /** Only on the summary-level `next_unlock`. */
  lock_account?: string;
}

/**
 * One on-chain lock / vesting contract with a live-derived view (computed at request time).
 * `*_raw` = base units as digit STRINGS — never coerce to a float; ui / usd / pct are null when
 * decimals or price are unknown. LP locks are NOT included in this feature.
 */
/**
 * Who runs the lock contract (2026-10-02). verified = known provider program
 * (Streamflow / Jupiter Lock / Bonfida); compatible = shape matches a known
 * provider but the operator is NOT identified; unverified = unknown. lock_url
 * is set only where a per-lock page format is proven (always null on Solana).
 */
export interface TokenLockProvider {
  id: string | null;
  name: string | null;
  identity: "verified" | "compatible" | "unverified";
  compatible_with: string | null;
  website_url: string | null;
  lock_url: string | null;
}

export interface TokenLock {
  /** The contract account (Streamflow stream / Jupiter VestingEscrow / Bonfida vesting account). */
  lock_account: string;
  program: TokenLockProgram;
  /** 2026-10-02 — who runs the locker and how sure we are. */
  provider: TokenLockProvider;
  /** 2026-10-02 — Solana Explorer links (independent evidence). */
  explorer: { lock_account_url: string | null; creation_tx_url: string | null };
  /** lock = whole amount at one date; vesting = cliff and/or periodic release. */
  kind: TokenLockKind;
  /** Derived at request time. */
  status: TokenLockStatus;
  mint: string;
  /** Creator / locker (Bonfida has none on-chain). */
  sender: string | null;
  recipient: string | null;
  name: string | null;
  amount_raw: string;
  amount: number | null;
  amount_usd: number | null;
  /** 2026-10-02 — the price behind every *_usd field. */
  price_usd: number | null;
  amount_pct_of_supply: number | null;
  /** Still locked right now (amount − unlocked-so-far); 0 unless active. */
  locked_raw: string;
  locked: number | null;
  locked_usd: number | null;
  locked_pct_of_supply: number | null;
  unlocked_raw: string;
  unlocked: number | null;
  /** Claimed so far. */
  withdrawn_raw: string;
  withdrawn: number | null;
  /** Unlocked but not yet withdrawn. */
  claimable_raw: string;
  claimable: number | null;
  start_at: string | null;
  cliff_at: string | null;
  /** Fully unlocked at; null = perpetual / no schedule. */
  end_at: string | null;
  /** 2026-10-02 — >= 0; 0 once completed; null when perpetual or cancelled / closed. */
  seconds_until_end: number | null;
  /** 2026-10-02 — seconds until next_unlock.at; null without a next unlock. */
  seconds_until_next_unlock: number | null;
  period_seconds: number | null;
  /** period < 1h (per-second stream). */
  continuous: boolean;
  amount_per_period_raw: string | null;
  amount_per_period: number | null;
  cliff_amount_raw: string | null;
  cliff_amount: number | null;
  perpetual: boolean;
  next_unlock: TokenLockNextUnlock | null;
  /** Bonfida vesting only: the tranche list. */
  schedule?: Array<{ release_at: string | null; amount_raw: string }>;
  /** The locker can cancel — funds are locked against the recipient, not the locker. */
  cancelable_by_sender: boolean | null;
  cancelable_by_recipient: boolean | null;
  transferable: boolean | null;
  can_topup: boolean | null;
  cancelled_at: string | null;
  created_at: string | null;
  /** Backfilled row with no on-chain creation time (Jupiter Lock). */
  created_at_estimated: boolean;
  tx_signature: string | null;
}

/** Token facts joined onto lock rows / unlock events. */
export interface TokenLockTokenInfo {
  symbol: string | null;
  name: string | null;
  decimals: number | null;
  price_usd: number | null;
  market_cap_usd: number | null;
}

/** Response of `getTokenLocks(mint)` — every lock/vesting contract on ONE mint + summary. */
export interface TokenLocks {
  mint: string;
  token: TokenLockTokenInfo & { supply: number | null; facts_resolved: boolean };
  summary: {
    /** Exact count of contracts on the mint. */
    lock_count: number;
    /** false when the mint holds more than 5000 contracts — totals then cover the newest 5000 (rows_considered). */
    complete: boolean;
    rows_considered: number;
    active_count: number;
    by_program: Record<string, number>;
    by_kind: Record<string, number>;
    distinct_lockers: number;
    locked_raw: string;
    locked: number | null;
    locked_usd: number | null;
    locked_pct_of_supply: number | null;
    deposited_raw: string;
    deposited: number | null;
    deposited_usd: number | null;
    unlocking_7d_raw: string;
    unlocking_7d: number | null;
    unlocking_7d_usd: number | null;
    unlocking_7d_pct_of_supply: number | null;
    unlocking_30d_raw: string;
    unlocking_30d: number | null;
    unlocking_30d_usd: number | null;
    unlocking_30d_pct_of_supply: number | null;
    next_unlock: TokenLockNextUnlock | null;
    active_cancelable_by_sender: number;
  };
  locks: TokenLock[];
  meta?: Record<string, unknown>;
}

/** Response of `getTokenLocksFeed(params)` — newest lock/vesting contracts across all mints. */
export interface TokenLocksFeed {
  locks: Array<TokenLock & { token: TokenLockTokenInfo }>;
  pagination: { limit: number; count: number; has_more: boolean; next_since: string | null; next_before: string | null };
  /** WebSocket pointer for the `token:locks` channel (event `token:lock`). */
  stream?: { channel: string; url?: string; [k: string]: unknown };
  meta?: Record<string, unknown>;
}

/** One upcoming unlock event inside `getTokenUnlocks(params)`. */
export interface TokenUnlockEvent {
  unlock_at: string;
  in_seconds: number;
  event: TokenUnlockEventKind;
  amount_raw: string;
  amount: number | null;
  amount_usd: number | null;
  amount_pct_of_supply: number | null;
  /** This contract's total release over the whole window. */
  window_amount_raw: string;
  window_amount: number | null;
  window_amount_usd: number | null;
  window_amount_pct_of_supply: number | null;
  mint: string;
  token: TokenLockTokenInfo;
  /** The contract this event belongs to (subset of the `TokenLock` row). */
  lock: Partial<TokenLock> & { lock_account: string; program: TokenLockProgram };
}

/** Response of `getTokenUnlocks(params)`. */
export interface TokenUnlocks {
  window: { within: string; from: string; to: string };
  unlocks: TokenUnlockEvent[];
  pagination: { limit: number; count: number; total_in_window: number; has_more: boolean };
  meta?: Record<string, unknown>;
}

// ── pump.fun creator-fee sharing / claims (GET /tokens/{mint}/fee-shares, /tokens/fee-claims — PRO+, keyed API only) ──

/** A platform identity (SocialFeePda) that fees are earmarked for. platform 2 = X; user_id is the platform-native numeric id, not the handle. */
export interface FeeShareSocial {
  platform: number;
  /** "x" for platform 2; `platform_<n>` until observed. */
  platform_label: string | null;
  user_id: string;
  lifetime_claimed_raw: string;
  lifetime_claimed: number | null;
  lifetime_claimed_usd: number | null;
  last_claimed_at: string | null;
}

/** One shareholder / recipient of a pump.fun SharingConfig. */
export interface FeeShareholder {
  address: string;
  share_bps: number | null;
  share_pct: number | null;
  /** The config admin (normally the coin creator). */
  is_admin: boolean;
  /** Address is a pump_fees SocialFeePda — fees earmarked for a platform identity. */
  is_social_pda: boolean;
  social: FeeShareSocial | null;
  /** Quote base units (SOL lamports unless a stable-quoted coin) as a digit STRING. */
  received_raw: string;
  received: number | null;
  received_usd: number | null;
  payout_count: number;
  last_payout_at: string | null;
}

/** Response of `getTokenFeeShares(mint)`. Event history (distributions / history) starts 2026-08-17. */
export interface TokenFeeShares {
  mint: string;
  /** null only when the live read failed on every RPC endpoint (see `config_error`). */
  config: {
    sharing_config: string;
    admin: string | null;
    admin_revoked: boolean | null;
    status: string | null;
    version: number | null;
    /** 100% to the admin — no redirect. A real answer, not "no data". */
    is_default: boolean | null;
    redirected_bps: number;
    redirected_pct: number;
    social_bps: number;
    social_pct: number;
    shareholders: FeeShareholder[];
    /** stream = our table (only NON-default configs are stored); chain = live PDA read. */
    source: "stream" | "chain";
    updated_at: string | null;
  } | null;
  config_pda: string;
  config_error: string | null;
  quote: { symbol: string; decimals: number; sol_usd: number | null };
  distributions: {
    count: number;
    total_raw: string;
    total: number | null;
    total_usd: number | null;
    last_at: string | null;
    recipients: FeeShareholder[];
    past_recipients: FeeShareholder[];
    payouts_considered: number;
    payouts_truncated: boolean;
  };
  /** Config changes + creator transfers, newest first. */
  history: Array<Record<string, unknown>>;
  recent_distributions: Array<{
    at: string;
    tx_signature: string;
    amount_raw: string;
    amount: number | null;
    amount_usd: number | null;
    shareholders: Array<Record<string, unknown>>;
    actor: string | null;
  }>;
  meta?: Record<string, unknown>;
}

export type TokenFeeEventType =
  | "shares_created"
  | "shares_updated"
  | "shares_reset"
  | "distribution"
  | "social_pda_created"
  | "social_claim"
  | "creator_transferred"
  | "creator_claim";

/** One pump.fun fee event inside `getTokenFeeClaims(params)`. */
export interface TokenFeeEvent {
  id: number;
  type: TokenFeeEventType;
  at: string;
  tx_signature: string;
  slot: number | null;
  /** NULL for social claims and creator vault claims (per identity / per creator). */
  mint: string | null;
  admin: string | null;
  /** Transaction signer. */
  actor: string | null;
  recipient: string | null;
  /** Quote base units (SOL lamports unless a stable-quoted coin) as a digit STRING. */
  amount_raw: string | null;
  amount: number | null;
  amount_usd: number | null;
  quote: string;
  social: { platform: number; platform_label: string | null; user_id: string; pda: string | null } | null;
  shareholders: Array<{ address: string; share_bps: number }> | null;
  /** distribution only: pro-rata amount per shareholder. */
  payouts: Array<{ address: string; share_bps: number; amount_raw: string; amount: number | null; amount_usd: number | null }> | null;
  /** Full decoded Anchor event. */
  payload: Record<string, unknown> | null;
}

/** Response of `getTokenFeeClaims(params)`. History starts 2026-08-17. */
export interface TokenFeeClaims {
  events: TokenFeeEvent[];
  pagination: { limit: number; count: number; has_more: boolean; next_since: string | null; next_before: string | null; next_cursor: string | null };
  /** WebSocket pointer for the `token:fee_claims` channel (event `token:fee_claim`). */
  stream?: { channel: string; url?: string; [k: string]: unknown };
  meta?: Record<string, unknown>;
}

export interface TokenLocksParams {
  status?: TokenLockStatus;
  program?: TokenLockProgram;
  /** 1–500, default 200. */
  limit?: number;
}

export interface TokenLocksFeedParams {
  /** ISO 8601 — only contracts created after this instant (pagination.next_since). */
  since?: string;
  /** ISO 8601 — page back (pagination.next_before). */
  before?: string;
  mint?: string;
  sender?: string;
  recipient?: string;
  program?: TokenLockProgram;
  kind?: TokenLockKind;
  status?: TokenLockStatus;
  /** Deposited amount ≥ (needs a known price; post-filter). */
  min_usd?: number;
  /** 0–100 (post-filter). */
  min_pct_of_supply?: number;
  /** "1" to include backfilled Jupiter Lock rows (estimated created_at); excluded by default. */
  include_estimated?: "1" | "0" | "true" | "false" | boolean;
  /** 1–100, default 50. */
  limit?: number;
}

export interface TokenUnlocksParams {
  within?: "1h" | "6h" | "24h" | "3d" | "7d" | "14d" | "30d" | "90d";
  mint?: string;
  program?: TokenLockProgram;
  kind?: TokenLockKind;
  /** Next-event amount ≥ (needs a known price). */
  min_usd?: number;
  min_pct_of_supply?: number;
  sort?: "soonest" | "largest_usd" | "largest_pct";
  /** 1–200, default 50. */
  limit?: number;
}

export interface TokenFeeClaimsParams {
  /** Comma list of event types (default: all except creator_claim). */
  type?: string;
  mint?: string;
  /** Payout / claim recipient wallet, or new creator. */
  recipient?: string;
  /** Transaction signer. */
  actor?: string;
  /** Raw platform id (2 = X). */
  social_platform?: number;
  /** Platform-native numeric user id. */
  social_user_id?: string;
  /** Amount floor in SOL; only SOL-quoted events match. */
  min_sol?: number;
  since?: string;
  /** Opaque lossless backward-page cursor (pagination.next_cursor). */
  cursor?: string;
  /** Legacy timestamp bound; can skip events sharing the boundary timestamp. */
  before?: string;
  /** 1–100, default 50. */
  limit?: number;
}

// ── Token surges & revivals (token momentum fires, 1.24) ──

export type TokenSurgeKind = "surge" | "revival";
export type TokenSurgeTier = "early" | "strong" | "breakout";
export type TokenSurgeRiskFlag =
  | "bundled_launch"
  | "few_buyers"
  | "wash_pattern"
  | "thin_liquidity"
  | "cold_deployer"
  | "sniper_heavy"
  | "early_buyers_exiting"
  | "sell_pressure"
  | "no_tape_trades"
  | "no_prior_price"
  | "mint_authority_active"
  | "transfer_fee";

/**
 * One token momentum fire — the `token:surge` / `token:revival` WS + webhook payload and a
 * `getTokenSurges` row minus `outcome`. Both kinds share one shape: `tier`, `baseline_*`,
 * `mc_multiple`, `mc_change_3m_pct` are null on revivals; `dormant_hours`, `prev_mc_usd`,
 * `mc_vs_prev_multiple` are null on surges.
 */
export interface TokenSurgeEvent {
  id: number | null;
  kind: TokenSurgeKind;
  tier: TokenSurgeTier | null;
  mint: string;
  symbol: string | null;
  name: string | null;
  /** Venue at birth (pumpfun / launchlab / bags …). */
  launchpad: string | null;
  /** Venue at fire time. */
  primary_dex: string | null;
  fired_at: string;
  birth_at: string | null;
  birth_source: "sniper" | "deployer" | "first_seen" | null;
  age_seconds: number | null;
  market_cap_usd: number;
  liquidity_usd: number | null;
  liquidity_to_mc_ratio: number | null;
  price_usd: number | null;
  /** Surge only: launch MC; `late` = engine saw the token late, multiple not applied. */
  baseline_mc_usd: number | null;
  baseline_source: "launch" | "late" | null;
  mc_multiple: number | null;
  mc_change_3m_pct: number | null;
  /** Revival only. */
  dormant_hours: number | null;
  prev_mc_usd: number | null;
  mc_vs_prev_multiple: number | null;
  peak_mc_usd: number | null;
  pct_of_peak: number | null;
  bonding_progress_pct: number | null;
  is_bonded: boolean | null;
  /** Burst tape since birth / revival. Counts are null when no tape covers the window yet (`available:false`). */
  tape: {
    since: string | null;
    available: boolean;
    source: "candles" | "wallet_trades" | null;
    buys: number | null;
    sells: number | null;
    trades: number | null;
    buy_volume_usd: number | null;
    sell_volume_usd: number | null;
    volume_usd: number | null;
    mev_volume_usd: number | null;
    buy_sol: number | null;
    sell_sol: number | null;
    /** Only where the mint is in trade coverage (`wallet_data_available`) — never an inferred zero. */
    unique_buyers: number | null;
    unique_wallets: number | null;
    trades_per_wallet: number | null;
    wallet_data_available: boolean;
  };
  kol: { buyers: number; buys: number; sells: number; names: string[] };
  early_buyers: { count: number; bundled: number; cohort_sol: number | null; cohort_sol_unknown_ranks?: number; sold: number; sniper_wallets: number };
  deployer: {
    wallet: string | null;
    tier: string;
    bonding_rate: number | null;
    total_bonded: number | null;
    total_deployed: number | null;
    runner_rate: number | null;
    labeled_tokens: number | null;
    recent: string | null;
  } | null;
  deployer_wallet: string | null;
  deployer_tier: string | null;
  mint_authority_revoked: boolean | null;
  freeze_authority_revoked: boolean | null;
  is_token_2022: boolean | null;
  /** Empty = no flag raised, NOT verified clean. */
  risk_flags: TokenSurgeRiskFlag[];
  detail_url: string;
  enrichment_available?: boolean;
}

/** +1 h outcome on `getTokenSurges` rows ≥ 65 min old. `priced_after_1h:false` = no candle in the hour, NOT zero. */
export interface TokenSurgeOutcome {
  computed_at: string;
  mc_usd_1h_after: number | null;
  peak_mc_usd_1h_after: number | null;
  low_mc_usd_1h_after: number | null;
  mc_1h_multiple: number | null;
  peak_1h_multiple: number | null;
  priced_after_1h: boolean;
}

/** Per-(kind, tier) hit-rate row inside `getTokenSurges({ stats: "1" })`. */
export interface TokenSurgeStatsRow {
  kind: TokenSurgeKind;
  tier: TokenSurgeTier | null;
  fires: number;
  with_outcome: number;
  up_1h: number;
  up_1h_pct: number | null;
  median_peak_multiple: number | null;
  p75_peak_multiple: number | null;
  median_mc_1h_multiple: number | null;
  doubled_1h: number;
  doubled_1h_pct: number | null;
}

/** Response of `getTokenSurges(params)` — token momentum fires, newest first. */
export interface TokenSurges {
  events: Array<TokenSurgeEvent & { id: number; outcome: TokenSurgeOutcome | null }>;
  pagination: { limit: number; count: number; has_more: boolean; next_since: string | null; next_before: string | null };
  filters: Record<string, unknown>;
  /** Present only when `stats` was requested. */
  stats?: { days: number; note: string; rows: TokenSurgeStatsRow[] };
  /** WebSocket pointer for the `token:surges` channel (events `token:surge` / `token:revival`). */
  stream?: { channel: string; url?: string; [k: string]: unknown };
  /** Live engine thresholds (surge / revival / shared / risk_flags / tiers). */
  definitions: Record<string, unknown>;
  note: string;
  meta?: Record<string, unknown>;
}

export interface TokenSurgesParams {
  kind?: TokenSurgeKind;
  /** Surge only — 400 with `kind: "revival"`. */
  tier?: TokenSurgeTier;
  mint?: string;
  /** ISO 8601 — only fires after this instant (pagination.next_since). */
  since?: string;
  /** ISO 8601 — page back (pagination.next_before). */
  before?: string;
  min_mc_usd?: number;
  max_mc_usd?: number;
  /** Tape buys at fire time ≥. */
  min_buys?: number;
  launchpad?: string;
  deployer_tier?: "elite" | "good" | "moderate" | "rising" | "cold" | "unranked";
  /** Comma list — rows carrying ANY of these flags are dropped. */
  exclude_flags?: string;
  /** "1" = only rows with no risk flags at all. */
  only_clean?: "1" | "0" | "true" | "false" | boolean;
  /** "1" = include per-(kind, tier) hit-rates over `days`. */
  stats?: "1" | "0" | "true" | "false" | boolean;
  /** 1–30, default 7. */
  days?: number;
  /** 1–200, default 50. */
  limit?: number;
}

/** One daily reputation snapshot for a deployer. Returned inside `getDeployerHistory`. */
export interface DeployerSnapshot {
  date: string;
  tier: string;
  is_tracked: boolean;
  total_deployed: number;
  total_bonded: number;
  bonding_rate: number;
  recent_bond_rate: number;
  avg_peak_mc: number;
  best_token_peak_mc: number;
}

/**
 * A deployer's daily reputation time-series — backtest "was this deployer elite when
 * it launched token X?" without look-ahead bias. Returned by `getDeployerHistory`.
 */
export interface DeployerHistory {
  is_deployer: boolean;
  wallet: string;
  snapshots: DeployerSnapshot[];
}

/** The reputation snapshot current on the requested date. `snapshot_date` can be
 *  earlier than `requested_date` (snapshots are write-on-change); `carried: true`
 *  means the state was recorded earlier and had not changed by then. */
export interface DeployerAsOfSnapshot {
  snapshot_date: string;
  carried: boolean;
  tier: string | null;
  is_tracked: boolean | null;
  total_deployed: number | null;
  total_bonded: number | null;
  bonding_rate: number | null;
  recent_bond_rate: number | null;
  avg_peak_mc: number | null;
  best_token_peak_mc: number | null;
  captured_at: string | null;
}

/** A deployer's reputation exactly as it stood on `requested_date` — no look-ahead,
 *  never a synthesized row. Returned by `getDeployerAsOf`. */
export interface DeployerAsOf {
  is_deployer: boolean;
  wallet: string;
  requested_date: string;
  as_of: boolean;
  snapshot: DeployerAsOfSnapshot | null;
  first_snapshot_date: string | null;
  note: string;
}

/** sol / usdc are summed separately (never mixed); usd is null (not 0) when a SOL
 *  amount exists and no SOL price was available. */
export interface DeployerRewardsMoney {
  sol: number;
  usdc: number;
  usd: number | null;
}

export interface DeployerRewardsRail extends DeployerRewardsMoney {
  count: number;
  first_at: string | null;
  last_at: string | null;
}

export interface DeployerRewardsTopToken {
  mint: string;
  quote: "SOL" | "USDC";
  total: number;
  total_usd: number | null;
  to_self: number;
  to_self_usd: number | null;
  payouts: number;
  recipients: number;
  last_at: string;
}

export interface DeployerRewardsTopRecipient {
  address: string;
  quote: "SOL" | "USDC";
  total: number;
  total_usd: number | null;
  tokens: number;
  payouts: number;
  last_at: string;
  is_self: boolean;
  is_social_pda: boolean;
  social: { platform: number; user_id: string } | null;
}

/**
 * pump.fun creator-fee rewards for a wallet, answered two ways that are never
 * merged: `collected` (what actually reached the wallet) and `attributed`
 * (every payout on the tokens it deployed, split `to_self`/`to_others`).
 * Returned by `getDeployerRewards`.
 */
export interface DeployerRewards {
  wallet: string;
  is_deployer: boolean;
  /** Tokens attributed to this wallet in our token table — the universe
   *  `attributed` is computed over. NOT the deployer profile's total deploy count. */
  tokens_in_scope: number;
  collected: DeployerRewardsMoney & {
    direct_claims: DeployerRewardsRail & { window_days: number };
    social_claims: DeployerRewardsRail;
    share_payouts: DeployerRewardsRail & { tokens: number; on_own_tokens: DeployerRewardsMoney };
  };
  attributed: DeployerRewardsRail & {
    to_self: DeployerRewardsMoney;
    to_others: DeployerRewardsMoney;
    redirected_pct: number | null;
    tokens_with_payouts: number;
    distributions: number;
    recipients: number;
  };
  top_tokens: DeployerRewardsTopToken[];
  top_recipients: DeployerRewardsTopRecipient[];
  quote: { sol_usd: number | null };
  coverage: { payouts_since: string; direct_claims_window_days: number; note: string };
}

/** Rolling dump-cluster stats for a wallet (trailing 42 days, refreshed daily). `null` = no cohort record. */
export interface DumpClusterStats {
  dump_cohorts: number;
  runner_cohorts: number;
  total_cohorts: number;
  as_of: string;
}

/**
 * One wallet's reputation flags. Values match the `flags` block of `getWalletStats` exactly.
 * All flags are pump.fun-pipeline scoped — `false` means "not observed by our pipeline",
 * NOT verified clean. `is_bundler` is a lifetime flag; `is_dumper` is a rolling 42-day window.
 */
export interface WalletClassification {
  address: string;
  is_sniper: boolean;
  is_bundler: boolean;
  is_dumper: boolean;
  is_kol: boolean;
  kol_name: string | null;
  /** Bot-likelihood grade — a STRING enum, never a number. */
  bot_confidence: "none" | "low" | "medium" | "high" | null;
  dump_cluster: DumpClusterStats | null;
}

/** Response of `classifyWallets`. */
export interface WalletClassifyResponse {
  wallets: WalletClassification[];
  count: number;
  as_of: string;
}

/** One trade on a token's trade tape. Returned inside `getTokenTrades`. */
export interface TokenTradeEntry {
  tx_signature: string;
  wallet_address: string;
  action: "buy" | "sell";
  /** SOL moved by this trade. `null` = the SOL consideration is unproven
   *  (`event.price_status` "quote_unpriced" or "proceeds_unattributed"); `0` = a measured zero.
   *  Since 2026-10-28 an unproven amount is never served as 0. */
  sol_amount: number | null;
  token_amount: number;
  /** THIS trade's executed price: `sol_amount / token_amount`. Because `sol_amount`
   *  is the wallet's net SOL movement, it is the trader's all-in effective rate —
   *  swap fee and any account rent included — not the pool mid. `null` for dust and
   *  zero-SOL legs. Split from the canonical price on 2026-08-16. */
  price_sol: number | null;
  /** {@link TokenTradeEntry.price_sol} in USD. */
  price_usd: number | null;
  /** Canonical pool price sampled near this trade's slot — one value per token per
   *  update, so every trade in a slot shares it. Use for a per-token series; use
   *  `price_sol` for cost basis and PnL. */
  market_price_sol: number | null;
  /** {@link TokenTradeEntry.market_price_sol} in USD. */
  market_price_usd: number | null;
  early_buyer_rank: number | null;
  slot: number | null;
  block_time: number;
  traded_at: string;
  /** Exact on-chain amounts (#508), present once enabled server-side. Integers are
   *  decimal strings; `raw_known: false` = legacy row, every field null (unknown, never 0).
   *  `sol_net_lamports` excludes the tx fee and token-account rent; null unless SOL settled the trade. */
  amounts?: {
    token_raw: string | null;
    token_decimals: number | null;
    sol_net_lamports: string | null;
    quote_mint: string | null;
    quote_raw: string | null;
    quote_decimals: number | null;
    raw_known: boolean;
  };
}

/**
 * Mint-scoped trade tape (cursor-paginated, newest first). `coverage` is the honesty
 * block: the tape starts 2026-04-12 (`history_start`, unix sec) and is pump.fun-pipeline
 * scoped (`scope`) — trades outside that pipeline are not on the tape. Returned by `getTokenTrades`.
 */
export interface TokenTrades {
  mint: string;
  trades: TokenTradeEntry[];
  next_cursor: string | null;
  has_more: boolean;
  filters: { action: "buy" | "sell" | null; wallet: string | null; since: number; until: number };
  coverage: TradeCoverage;
}

/** A live WebSocket streaming session. Returned by `getStreamSessions`. */
export interface StreamSession {
  id: string;
  service: "ws-streaming" | "dex-stream";
  tier: string;
  channels: string[];
  connected_at: string;
  remote_ip: string | null;
  messages_sent: number;
}

/** Response of `getStreamSessions`. */
export interface StreamSessionsResponse {
  sessions: StreamSession[];
  count: number;
}

/**
 * Query string for GET /copytrade/signals. Maps the deprecated `rule_id` alias
 * to `subscription_id` (the only rule filter the API reads). Exported for tests.
 */
export function copyTradeSignalsQuery(
  params?: { subscription_id?: string | number; rule_id?: string | number } & Record<string, string | number | undefined>,
): string {
  const qs = new URLSearchParams();
  if (params) {
    const { rule_id, subscription_id, ...rest } = params;
    const sub = subscription_id ?? rule_id;
    if (sub !== undefined) qs.set("subscription_id", String(sub));
    for (const [k, v] of Object.entries(rest)) if (v !== undefined) qs.set(k, String(v));
  }
  const query = qs.toString();
  return query ? `?${query}` : "";
}

export class MadeOnSolClient {
  private baseUrl: string;
  private fetchFn: typeof fetch;
  private authMode: AuthMode;
  private authHeaders: Record<string, string>;

  /** Most recent rate-limit headers, populated by every request. */
  lastRateLimit: RateLimitInfo = {};

  constructor(options: MadeOnSolClientOptions = {}) {
    this.baseUrl = options.baseUrl || DEFAULT_BASE;
    this.fetchFn = options.fetchFn || globalThis.fetch;
    this.authHeaders = {};

    if (options.apiKey) {
      this.authMode = "madeonsol";
      this.authHeaders = { Authorization: `Bearer ${options.apiKey}`, "User-Agent": `plugin-madeonsol/${VERSION}` };
    } else if (options.fetchFn) {
      this.authMode = "x402";
    } else {
      this.authMode = "none";
      if (!options.quiet) console.warn(
        "\n[madeonsol] MadeOnSolClient constructed without apiKey or fetchFn — every request will fail.\n" +
        "  → Get a free key (200 req/day, no card) at https://madeonsol.com/pricing\n" +
        "  → Then: new MadeOnSolClient({ apiKey: process.env.MADEONSOL_API_KEY })\n",
      );
    }
  }

  private captureRateLimit(res: Response) {
    this.lastRateLimit = {
      limit: res.headers.get("X-RateLimit-Limit") ?? undefined,
      remaining: res.headers.get("X-RateLimit-Remaining") ?? undefined,
      reset: res.headers.get("X-RateLimit-Reset") ?? undefined,
      requestId: res.headers.get("X-Request-Id") ?? undefined,
    };
  }

  async query<T = unknown>(path: string, params?: Record<string, string | undefined>): Promise<{ data?: T; error?: string; status: number }> {
    const apiPath = this.authMode === "x402" || this.authMode === "none"
      ? path
      : path.replace("/api/x402/", "/api/v1/");
    const url = new URL(apiPath, this.baseUrl);
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined) url.searchParams.set(k, v);
      }
    }

    const res = this.authMode === "x402"
      ? await this.fetchFn(url.toString(), { method: "GET" })
      : await this.fetchFn(url.toString(), { method: "GET", headers: this.authHeaders });

    this.captureRateLimit(res);

    if (res.status === 402) {
      const body = await res.json();
      return { error: `Payment required: ${JSON.stringify(body.accepts?.[0] || body)}`, status: 402 };
    }

    if (!res.ok) {
      const text = await res.text().catch(() => "Unknown error");
      return { error: text, status: res.status };
    }

    const data = await res.json() as T;
    return { data, status: res.status };
  }

  getKolFeed(params?: { limit?: string; before?: string; action?: string; kol?: string; min_sol?: string; token_age_max_min?: string; exclude_sells?: string; min_kol_winrate?: string; strategy?: string }) {
    return this.query("/api/x402/kol/feed", params);
  }

  getKolCoordination(params?: {
    period?: string;
    min_kols?: string;
    limit?: string;
    /** v1.1 — include WIF/BONK/POPCAT etc. ("true" | "false", default "false") */
    include_majors?: string;
    /** v1.1 — peak-density window in minutes (1-60, default 15) */
    window_minutes?: string;
    /** v1.1 — minimum composite coordination_score (0-100) */
    min_score?: string;
    min_avg_winrate?: string;
    unique_strategies?: string;
  }) {
    return this.query("/api/x402/kol/coordination", params);
  }

  getKolLeaderboard(params?: { period?: string; limit?: string }) {
    return this.query("/api/x402/kol/leaderboard", params);
  }

  /**
   * Get deployer alerts. The `tier` filter (elite/good/moderate/rising/cold)
   * is PRO/ULTRA only — BASIC callers passing it receive HTTP 403.
   * Cursor-paginated via `before` (preferred over `offset` at scale).
   */
  getDeployerAlerts(params?: { since?: string; before?: string; limit?: string; offset?: string; tier?: string; alert_type?: string; priority?: string; min_kol_buys?: string }) {
    return this.query("/api/x402/deployer-hunter/alerts", params);
  }

  getKolPairs(params?: { period?: string; min_shared?: string; limit?: string }) {
    return this.query("/api/x402/kol/pairs", params);
  }

  getKolHotTokens(params?: { period?: string; min_kols?: string; limit?: string }) {
    return this.query("/api/x402/kol/tokens/hot", params);
  }

  getKolTrendingTokens(params?: { period?: string; min_kols?: string; limit?: string }) {
    return this.query("/api/x402/kol/tokens/trending", params);
  }

  getKolTokenEntryOrder(mint: string, params?: { limit?: string }) {
    return this.query(`/api/x402/kol/tokens/${encodeURIComponent(mint)}/entry-order`, params);
  }

  getKolCompare(wallets: string[]) {
    return this.query("/api/x402/kol/compare", { wallets: wallets.join(",") });
  }

  getKolAlertsRecent(params?: { window?: "1h" | "6h" | "24h"; types?: string; limit?: string }) {
    return this.query("/api/x402/kol/alerts/recent", params);
  }

  getKolPnl(wallet: string, params?: { period?: string }) {
    const qs = params?.period ? `?period=${params.period}` : "";
    return this.restRequest("GET", `/kol/${wallet}/pnl${qs}`);
  }

  getKolTiming(wallet: string, params?: { period?: string }) {
    const qs = params?.period ? `?period=${params.period}` : "";
    return this.restRequest("GET", `/kol/${wallet}/timing${qs}`);
  }

  getDeployerTrajectory(wallet: string) {
    return this.restRequest("GET", `/deployer-hunter/${wallet}/trajectory`);
  }

  /**
   * A deployer's daily reputation time-series — backtest "was this deployer elite when
   * it launched token X?" without look-ahead bias. Returns `is_deployer`, `wallet`, and
   * `snapshots[]` (each `date`, `tier`, `is_tracked`, `total_deployed`, `total_bonded`,
   * `bonding_rate`, `recent_bond_rate`, `avg_peak_mc`, `best_token_peak_mc`).
   * `limit` is the number of days (1–365, default 90). PRO+.
   */
  getDeployerHistory(wallet: string, limit?: number) {
    const qs = limit !== undefined ? `?limit=${limit}` : "";
    return this.restRequest<DeployerHistory>("GET", `/deployer-hunter/${encodeURIComponent(wallet)}/history${qs}`);
  }

  /**
   * A deployer's reputation exactly as it stood on `date` (default today, UTC) —
   * the latest write-on-change snapshot at or before it, so a backtest sees only
   * what was knowable then. `snapshot.snapshot_date` can predate `date`
   * (write-on-change); `snapshot.carried: true` marks that. No snapshot at or
   * before `date` → `as_of: false, snapshot: null` — nothing is ever synthesized.
   * `date` must be >= 2026-04-07 and not in the future. PRO+.
   */
  getDeployerAsOf(wallet: string, date?: string) {
    const qs = date !== undefined ? `?date=${encodeURIComponent(date)}` : "";
    return this.restRequest<DeployerAsOf>("GET", `/deployer-hunter/${encodeURIComponent(wallet)}/as-of${qs}`);
  }

  /**
   * pump.fun creator-fee rewards for a wallet, answered two ways that are never
   * merged: `collected` (what actually reached the wallet — direct vault claims
   * kept 90 days, social-handle claims, shareholder payouts on any token) and
   * `attributed` (every payout on the tokens it deployed, split `to_self`/
   * `to_others` + `redirected_pct`). Works for non-deployers too
   * (`is_deployer: false`, `attributed` empty). PRO+.
   */
  getDeployerRewards(wallet: string) {
    return this.restRequest<DeployerRewards>("GET", `/deployer-hunter/${encodeURIComponent(wallet)}/rewards`);
  }

  // ── Deployer hunter: reputation, leaderboard, outcomes (msk_ key only) ──
  //
  // "Bonding" is the pump.fun graduation event. `bonding_rate` is LIFETIME,
  // `recent_bond_rate` is the ROLLING recent window — the gap between them is
  // the signal, not either alone. `runner_rate` needs `labeled_tokens >= 3`.

  /** Chain-wide deployer stats — tracked count, bonds detected, bond rate, tier counts. */
  getDeployerStats() {
    return this.restRequest("GET", "/deployer-hunter/stats");
  }

  /**
   * Deployer reputation leaderboard, excluding unranked deployers. Compare
   * `bonding_rate` (lifetime) against `recent_bond_rate` (rolling) — a deployer
   * at 0.40 lifetime and 0.05 recent is cooling off.
   */
  getDeployerLeaderboard(params?: { tier?: string; sort?: string; limit?: number; offset?: number }) {
    const qs = buildQs(params);
    return this.restRequest("GET", `/deployer-hunter/leaderboard${qs}`);
  }

  /**
   * One deployer's profile. An UNTRACKED wallet returns HTTP 200 with
   * `is_deployer: false` and `deployer: null`, not a 404 — check `is_deployer`
   * and `deployer.total_tokens_deployed` before drawing a conclusion.
   */
  getDeployerProfile(wallet: string) {
    return this.restRequest("GET", `/deployer-hunter/${encodeURIComponent(wallet)}`);
  }

  /** Every token one deployer launched, with time-to-bond and peak MC. */
  getDeployerTokens(wallet: string, params?: { limit?: number; offset?: number; only_bonded?: boolean }) {
    const qs = buildQs(params);
    return this.restRequest("GET", `/deployer-hunter/${encodeURIComponent(wallet)}/tokens${qs}`);
  }

  /** Alert volume plus per-tier bond-rate and MC-multiplier distributions. */
  getDeployerAlertStats(params?: { period?: string }) {
    const qs = buildQs(params);
    return this.restRequest("GET", `/deployer-hunter/alert-stats${qs}`);
  }

  /** Best recent tokens from ranked (non-unranked) deployers, by peak MC multiple. */
  getDeployerBestTokens(params?: { period?: string; limit?: number }) {
    const qs = buildQs(params);
    return this.restRequest("GET", `/deployer-hunter/best-tokens${qs}`);
  }

  /**
   * Fresh graduations from tracked deployers. Poll incrementally: pass the
   * previous response's `next_since` back as `since`.
   */
  getDeployerRecentBonds(params?: { limit?: number; since?: string; tier?: string; peak_mc_min?: number }) {
    const qs = buildQs(params);
    return this.restRequest("GET", `/deployer-hunter/recent-bonds${qs}`);
  }

  // ── REST helper (used by webhooks, streaming, alpha, copy-trade, wallet-tracker) ──

  private async restRequest<T = unknown>(method: string, path: string, body?: unknown): Promise<{ data?: T; error?: string; status: number }> {
    if (this.authMode !== "madeonsol") {
      return { error: "MadeOnSol API key required for this endpoint. Get a free `msk_` key at https://madeonsol.com/pricing", status: 401 };
    }
    const res = await this.fetchFn(`${this.baseUrl}/api/v1${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...this.authHeaders,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    this.captureRateLimit(res);
    if (!res.ok) {
      const text = await res.text().catch(() => "Unknown error");
      return { error: text, status: res.status };
    }
    return { data: await res.json() as T, status: res.status };
  }

  // ── Webhook management (PRO/ULTRA) ──

  createWebhook(params: { url: string; events: string[]; filters?: Record<string, unknown> }) {
    return this.restRequest("POST", "/webhooks", params);
  }

  listWebhooks() {
    return this.restRequest("GET", "/webhooks");
  }

  deleteWebhook(id: number) {
    return this.restRequest("DELETE", `/webhooks/${id}`);
  }

  /** Update a webhook's URL, subscribed events, or active state. Only passed fields change. Added 2026-09-10. */
  updateWebhook(id: number, params: { url?: string; events?: string[]; is_active?: boolean }) {
    return this.restRequest("PATCH", `/webhooks/${id}`, params);
  }

  testWebhook(webhookId: number) {
    return this.restRequest("POST", "/webhooks/test", { webhook_id: webhookId });
  }

  /**
   * Issue your WebSocket streaming token. Stream tokens never expire (since
   * 2026-08-27): every call returns the same token until your subscription
   * lapses or you pass `{ rotate: true }`, which replaces it (the previous value
   * keeps working for 60 s). `expires_at` / `next_refresh_at` are always `null`;
   * the response also carries `rotated` (boolean) and `lifetime` (string). A
   * `4001` close means "mint again", never a timer. Authenticate the handshake
   * with `Authorization: Bearer <token>`.
   */
  getStreamToken(opts?: { rotate?: boolean }) {
    return this.restRequest("POST", "/stream/token", opts?.rotate ? { rotate: true } : undefined);
  }

  // ── Live WebSocket sessions (PRO/ULTRA) ──

  /** List the caller's live WebSocket streaming sessions across ws-streaming + dex-stream. PRO+. */
  getStreamSessions() {
    return this.restRequest<StreamSessionsResponse>("GET", "/stream/sessions");
  }

  /**
   * Force-evict (kill) a live WebSocket session by id — frees a connection slot.
   * Returns `{ evicted: true, id }`; 404 if no session with that id, 400 if `id` is
   * not a positive integer. PRO+.
   */
  deleteStreamSession(id: number | string) {
    return this.restRequest<{ evicted: true; id: string }>("DELETE", `/stream/sessions/${id}`);
  }

  // ── Wallet Tracker ──

  getWalletTrackerWatchlist() {
    return this.restRequest("GET", "/wallet-tracker/watchlist");
  }

  addToWatchlist(walletAddress: string, label?: string) {
    return this.restRequest("POST", "/wallet-tracker/watchlist", { wallet_address: walletAddress, ...(label ? { label } : {}) });
  }

  removeFromWatchlist(walletAddress: string) {
    return this.restRequest("DELETE", `/wallet-tracker/watchlist/${encodeURIComponent(walletAddress)}`);
  }

  /** Rename (or clear, with null) the label on a wallet already in your watchlist. Added 2026-09-10. */
  relabelWatchlist(walletAddress: string, label: string | null) {
    return this.restRequest("PATCH", `/wallet-tracker/watchlist/${encodeURIComponent(walletAddress)}`, { label });
  }

  // ── Sniper detection (added 2026-09-10; ShredPrism early deploy observations since 2026-10-06, ULTRA+) ──

  /** Early deploy observations; ULTRA/BUSINESS/ENTERPRISE API key only. Execution is initially unknown; no guaranteed lead time. */
  getSniperRecent(params?: { deployer_tier?: string; min_bond_rate?: number; since?: string; watchlist?: boolean; limit?: number }) {
    const qs = new URLSearchParams();
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined) qs.set(k, String(v));
      }
    }
    const query = qs.toString();
    return this.restRequest("GET", "/sniper/recent" + (query ? "?" + query : ""));
  }

  /** Early deploy observations filtered to one deployer wallet. ULTRA/BUSINESS/ENTERPRISE only. */
  getSniperByDeployer(wallet: string, params?: { limit?: number }) {
    const qs = params?.limit !== undefined ? `?limit=${params.limit}` : "";
    return this.restRequest("GET", `/sniper/by-deployer/${encodeURIComponent(wallet)}${qs}`);
  }

  /** List your custom sniper watchlist (tracked deployer wallets, any tier). ULTRA/BUSINESS/ENTERPRISE. */
  getSniperWatchlist() {
    return this.restRequest("GET", "/sniper/watchlist");
  }

  /** Add one or many deployer wallets to your sniper watchlist. ULTRA/BUSINESS/ENTERPRISE. */
  addSniperWatchlist(params: { wallet?: string; wallets?: string[]; label?: string }) {
    return this.restRequest("POST", "/sniper/watchlist", params);
  }

  /** Remove a deployer wallet from your sniper watchlist. ULTRA/BUSINESS/ENTERPRISE. */
  removeSniperWatchlist(wallet: string) {
    return this.restRequest("DELETE", `/sniper/watchlist/${encodeURIComponent(wallet)}`);
  }

  /**
   * GET /wallet-tracker/trades (PRO+). Returns `{ events, count, ordered_by,
   * next_cursor, next_cursor_slot }`. `action` is "buy" or "sell" (swaps only;
   * transfers have `action: null`, select them with `event_type: "transfer"`).
   */
  getWalletTrackerTrades(params?: {
    wallet?: string;
    action?: "buy" | "sell";
    event_type?: "swap" | "transfer";
    limit?: string | number;
    /** "slot" (on-chain order, default on a first page) or "block_time" (ingest clock). */
    order?: "slot" | "block_time";
    /** Cursor for order "slot": the previous page's next_cursor_slot. */
    before_slot?: string | number;
    /** Legacy cursor for order "block_time": the previous page's next_cursor. */
    before?: string | number;
  }) {
    const qs = new URLSearchParams();
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined) qs.set(k, String(v));
      }
    }
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest("GET", `/wallet-tracker/trades${query}`);
  }

  // ── Universal wallet endpoints (PRO+, any wallet — not just curated KOLs) ──

  getWalletStats(address: string) {
    return this.restRequest("GET", `/wallet/${encodeURIComponent(address)}`);
  }

  getWalletPnl(address: string) {
    return this.restRequest("GET", `/wallet/${encodeURIComponent(address)}/pnl`);
  }

  getWalletPositions(address: string) {
    return this.restRequest("GET", `/wallet/${encodeURIComponent(address)}/positions`);
  }

  /**
   * Verified CURRENT on-chain holdings for any wallet — the wallet's actual SPL + Token-2022
   * token accounts and SOL balance read straight from chain, enriched with price/MC/name/symbol,
   * plus `transfer_delta` (on-chain amount − trade-derived net position, exposing non-swap flows
   * like airdrops, insider funding, wallet-hopping). Distinct from `getWalletPositions` (trade-derived
   * FIFO): holdings = what the wallet actually holds right now. `limit` 1–500 (default 200);
   * `min_value_usd` ≥0 (default 0). ULTRA only.
   */
  getWalletHoldings(address: string, params?: { limit?: number; min_value_usd?: number }) {
    const qs = new URLSearchParams();
    if (params?.limit !== undefined) qs.set("limit", String(params.limit));
    if (params?.min_value_usd !== undefined) qs.set("min_value_usd", String(params.min_value_usd));
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest("GET", `/wallet/${encodeURIComponent(address)}/holdings${query}`);
  }

  getWalletTrades(address: string, params?: { limit?: number; cursor?: string; action?: "buy" | "sell"; token_mint?: string; since?: number; until?: number }) {
    const qs = new URLSearchParams();
    if (params?.limit !== undefined) qs.set("limit", String(params.limit));
    if (params?.cursor) qs.set("cursor", params.cursor);
    if (params?.action) qs.set("action", params.action);
    if (params?.token_mint) qs.set("token_mint", params.token_mint);
    if (params?.since !== undefined) qs.set("since", String(params.since));
    if (params?.until !== undefined) qs.set("until", String(params.until));
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest("GET", `/wallet/${encodeURIComponent(address)}/trades${query}`);
  }

  /**
   * Bulk wallet reputation flags for 1–100 addresses in one request (POST /wallet/batch/classify).
   * Each entry matches the `flags` block of `getWalletStats`: `is_sniper`, `is_bundler` (lifetime),
   * `is_dumper` (rolling 42d), `is_kol` + `kol_name`, `bot_confidence` ("none"/"low"/"medium"/"high"
   * string enum), and `dump_cluster` cohort stats. Flags are pump.fun-pipeline scoped — `false`
   * means "not observed", NOT verified clean. PRO+.
   */
  classifyWallets(wallets: string[]) {
    return this.restRequest<WalletClassifyResponse>("POST", "/wallet/batch/classify", { wallets });
  }

  /**
   * Mint-scoped trade tape — every captured trade for a token, cursor-paginated newest first
   * (GET /tokens/{mint}/trades). Filter by `action`, `wallet`, and a `since`/`until` unix-seconds
   * window; unlike `getWalletTrades` (90-day default) the default window is the FULL history.
   * Coverage honesty: the tape starts 2026-04-12 and is pump.fun-pipeline scoped — see the
   * response's `coverage` block. PRO+.
   */
  getTokenTrades(mint: string, params?: { limit?: number; cursor?: string; action?: "buy" | "sell"; wallet?: string; since?: number; until?: number }) {
    const qs = new URLSearchParams();
    if (params?.limit !== undefined) qs.set("limit", String(params.limit));
    if (params?.cursor) qs.set("cursor", params.cursor);
    if (params?.action) qs.set("action", params.action);
    if (params?.wallet) qs.set("wallet", params.wallet);
    if (params?.since !== undefined) qs.set("since", String(params.since));
    if (params?.until !== undefined) qs.set("until", String(params.until));
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest<TokenTrades>("GET", `/tokens/${encodeURIComponent(mint)}/trades${query}`);
  }

  getWalletTrackerSummary(params?: { period?: string; wallet?: string }) {
    const qs = new URLSearchParams();
    if (params?.period) qs.set("period", params.period);
    if (params?.wallet) qs.set("wallet", params.wallet);
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest("GET", `/wallet-tracker/summary${query}`);
  }

  // ── Alpha Wallet Intelligence ──

  getAlphaLeaderboard(params?: { limit?: string; min_tokens?: string; min_pnl?: string }) {
    const qs = new URLSearchParams();
    if (params) for (const [k, v] of Object.entries(params)) if (v !== undefined) qs.set(k, v);
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest("GET", `/alpha/leaderboard${query}`);
  }

  getAlphaWallet(wallet: string) {
    return this.restRequest("GET", `/alpha/${encodeURIComponent(wallet)}`);
  }

  getAlphaLinked(wallet: string) {
    return this.restRequest("GET", `/alpha/${encodeURIComponent(wallet)}/linked`);
  }

  // ── Token Quality ──

  getTokenCapTable(mint: string) {
    return this.restRequest("GET", `/tokens/${encodeURIComponent(mint)}/cap-table`);
  }

  getTokenBuyerQuality(mint: string) {
    return this.restRequest("GET", `/tokens/${encodeURIComponent(mint)}/buyer-quality`);
  }

  /** Transparent 0–100 risk score (higher = riskier): risk evidence for your own policy, not a verdict with band, explainable factors, and raw inputs. PRO+. */
  getTokenRisk(mint: string) {
    return this.restRequest<TokenRisk>("GET", `/tokens/${encodeURIComponent(mint)}/risk`);
  }

  /**
   * Bundle-cohort holdings — which same-slot "bundle" wallets (≥3 buying in one slot)
   * bought a token and how much of supply they STILL hold (`held_pct_of_supply` is the
   * headline rug/insider signal, from confirmed on-chain data). BASIC get the
   * `bundle` summary block only (`wallets: []`); PRO adds top-10 flags-only wallets;
   * ULTRA adds KOL identity, win rate, and bot confidence.
   */
  getTokenBundle(mint: string) {
    return this.restRequest<TokenBundle>("GET", `/tokens/${encodeURIComponent(mint)}/bundle`);
  }

  /**
   * Every coordinated buy cluster on a token in a window, the launch bundle AND clusters that
   * enter later (GET /tokens/{mint}/bundles). A cluster is a slot where at least `min_wallets`
   * distinct wallets bought. Only stored buys count (persistence floor 0.05 SOL / $3.50 stable leg).
   * `summary.baseline` gives buys per active slot: a cluster is evidence, not a verdict.
   * `include_balances` adds `held_now` to the 3 most recent clusters. PRO+, API key only.
   */
  getTokenBundles(mint: string, params?: { window?: "1h" | "6h" | "24h"; min_wallets?: number; limit?: number; include_balances?: boolean }) {
    const qs = new URLSearchParams();
    if (params?.window) qs.set("window", params.window);
    if (params?.min_wallets !== undefined) qs.set("min_wallets", String(params.min_wallets));
    if (params?.limit !== undefined) qs.set("limit", String(params.limit));
    if (params?.include_balances !== undefined) qs.set("include_balances", String(params.include_balances));
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest("GET", `/tokens/${encodeURIComponent(mint)}/bundles${query}`);
  }

  /**
   * One figure: `bundled_pct_of_supply_now`, the share of supply held now by every bundle wallet
   * (launch bundle plus the window's clusters, each wallet once), read from chain balances
   * (GET /tokens/{mint}/bundle-share). Null with `held_now.incomplete_reason` unless every wallet
   * was read, never a partial sum. Cached 30 s per token. PRO+, API key only.
   */
  getTokenBundleShare(mint: string, params?: { window?: "1h" | "6h" | "24h"; min_wallets?: number }) {
    return this.query(`/api/x402/tokens/${encodeURIComponent(mint)}/bundle-share`, {
      window: params?.window,
      min_wallets: params?.min_wallets?.toString(),
    });
  }

  /**
   * Every stored KOL trade on one token, newest first, keyset paged with `next_cursor`
   * (GET /kol/tokens/{mint}/trades). BASIC: 5-minute delay, 20 rows. Trades below the KOL
   * persistence floor are not stored. `since` is an ISO timestamp, `kol` a KOL wallet. API key only.
   */
  getKolTokenTrades(mint: string, params?: { limit?: number; action?: "buy" | "sell"; kol?: string; since?: string; cursor?: string }) {
    const qs = new URLSearchParams();
    if (params?.limit !== undefined) qs.set("limit", String(params.limit));
    if (params?.action) qs.set("action", params.action);
    if (params?.kol) qs.set("kol", params.kol);
    if (params?.since) qs.set("since", params.since);
    if (params?.cursor) qs.set("cursor", params.cursor);
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest("GET", `/kol/tokens/${encodeURIComponent(mint)}/trades${query}`);
  }

  /**
   * Per-venue liquidity map — every DEX pool a token trades in, live vs parked, with
   * fragmentation and top-pool share. Each pool carries `pool_address`, `dex`,
   * `quote_mint`, `liquidity_usd`, `last_price_sol`, `last_swap_at`, `amm_id`, and
   * `is_active`; `summary` rolls up `pool_count`, `active_pool_count`, `dex_count`,
   * `dexes`, `total_liquidity_usd`, `primary_pool`, `primary_dex`, and `top_pool_share_pct`. PRO+.
   */
  getTokenPools(mint: string) {
    return this.restRequest<TokenPools>("GET", `/tokens/${encodeURIComponent(mint)}/pools`);
  }

  /**
   * Per-pool price-impact / slippage — "how much SOL moves this token's price N%"
   * and the impact of each buy size, per pool (NOT router-optimal). Each computable
   * pool carries `spot_price_sol`, `fee_pct`, a `quotes[]` entry per requested SOL
   * size (`tokens_out`, `avg_price_sol`, `price_impact_pct`), and `to_move_price`
   * (SOL to move price 1%/5%/10%). Constant-product pools come from stream reserves
   * (`source: "stream"`); pump.fun/bonk curves from a live read of the curve's
   * virtual reserves (`source: "live_rpc"`). Pools we can't price honestly (CLMM/
   * Orca/DLMM, Meteora-DBC, unclassified) land in `unsupported_pools[]` with a
   * `reason` instead of a wrong number. `sizes` — up to 8 SOL buy sizes (each >0
   * and ≤10000; default [0.5, 1, 5, 10]). PRO+.
   */
  getTokenDepth(mint: string, params?: { sizes?: number[] }) {
    const qs = new URLSearchParams();
    if (params?.sizes && params.sizes.length > 0) qs.set("sizes", params.sizes.join(","));
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest<TokenDepth>("GET", `/tokens/${encodeURIComponent(mint)}/depth${query}`);
  }

  /**
   * Live holder census + concentration — who holds NOW (`getTokenCapTable` = who
   * bought first). Read live from the ledger at `confirmed`: every token account of
   * the mint (mint-scoped `getProgramAccounts`), merged per owner. `concentration.holder_count`
   * is EXACT (distinct non-zero owners minus excluded pools/curves/burns) and null ONLY
   * when the census is not served (provider refusal for a mega-cap, a timeout, or balances adding up to more than the mint supply) (then `source.method` is
   * `getTokenLargestAccounts`, `source.census_fallback_reason` is set and only the top-20
   * view is served) — never estimated from trades. Each disclosed owner carries `labels[]`
   * (deployer / kol / early_buyer / buyer / bundle / bot / dump_cluster; empty = unknown,
   * NOT verified clean). Pools, bonding curves and burns are EXCLUDED from the circulating
   * denominator and NAMED in `excluded[]` (`pool` + dex + pool_address | `bonding_curve` |
   * `burn` | `program_account`). `amount_raw` / `supply_raw` / `circulating_raw` are raw u64
   * STRINGS. Disclosure PRO 1–10, ULTRA 1–50, BUSINESS 1–100; the maths is tier-independent.
   * Large established tokens may first return HTTP 503 `holder_scan_in_progress`
   * (`retry_after_seconds: 20`) — the scan continues and is cached, the retry is instant. PRO+.
   */
  getTokenHolders(mint: string) {
    return this.query<TokenHolders>(`/api/x402/tokens/${encodeURIComponent(mint)}/holders`);
  }

  /**
   * Token locks & vesting on ONE mint — every Streamflow / Jupiter Lock / Bonfida vesting
   * contract decoded from the locker programs' account state, with the schedule, the terms
   * (`cancelable_by_sender` = the locker can pull it — funds are locked against the recipient,
   * not the locker) and a LIVE-derived view (`locked_*`, `claimable_*`, `next_unlock`, `status`),
   * plus a `summary` (locked / deposited totals, `unlocking_7d_*` / `unlocking_30d_*`, nearest
   * `next_unlock`, `active_cancelable_by_sender`). Answers "did the team lock, how much, until
   * when, and can they pull it". Base-unit amounts are digit STRINGS; ui/usd/pct null when
   * decimals or price are unknown (`token.facts_resolved`). `status` / `program` filter the list
   * only — the summary always covers all rows. **LP locks are NOT included.** PRO+ (keyed API only).
   */
  getTokenLocks(mint: string, params?: TokenLocksParams) {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.program) qs.set("program", params.program);
    if (params?.limit !== undefined) qs.set("limit", String(params.limit));
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest<TokenLocks>("GET", `/tokens/${encodeURIComponent(mint)}/locks${query}`);
  }

  /**
   * Cross-token feed of NEW lock / vesting contracts, newest first (same row shape as
   * `getTokenLocks` + `token {symbol, price_usd, market_cap_usd}`). Poll with `since`
   * (cursor `pagination.next_since`), page back with `before`, or subscribe to WS channel
   * `token:locks` (event `token:lock`) for a push the moment the contract lands. `min_usd` /
   * `min_pct_of_supply` / `status` post-filter (×4 over-fetch, pages may be short). Backfilled
   * Jupiter Lock rows (`created_at_estimated`) are excluded unless `include_estimated: "1"`.
   * LP locks NOT included. PRO+ (keyed API only).
   */
  getTokenLocksFeed(params?: TokenLocksFeedParams) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined && v !== null) qs.set(k, String(v));
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest<TokenLocksFeed>("GET", `/tokens/locks${query}`);
  }

  /**
   * Upcoming unlock EVENTS across all active lock / vesting contracts inside `within`
   * (1h | 6h | 24h | 3d | 7d | 14d | 30d | 90d, default 7d) — one entry per contract = its next
   * cliff / period / final / tranche event, with `amount_*` for that event and `window_amount_*`
   * (total release over the whole window). Continuous per-second streams contribute only their
   * cliff / final events. `sort` soonest (default) | largest_usd | largest_pct. Base-unit amounts
   * are digit STRINGS; usd null when price unknown (or phantom, implied MC > $100B). LP locks NOT
   * included. PRO+ (keyed API only).
   */
  getTokenUnlocks(params?: TokenUnlocksParams) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined && v !== null) qs.set(k, String(v));
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest<TokenUnlocks>("GET", `/tokens/unlocks${query}`);
  }

  /**
   * pump.fun creator-fee sharing on ONE coin — the on-chain SharingConfig (PDA
   * ["sharing-config", mint] of the pump_fees program): admin, status, `shareholders[]` with
   * `share_bps`, `is_admin`, `is_social_pda` (fees earmarked for a platform identity — `social.platform`
   * 2 = X, `user_id` = the platform-native numeric id, not the handle) and per-recipient received
   * totals, `redirected_bps` (share going to non-admin addresses), `social_bps`, `is_default: true`
   * = 100% to the creator (a real answer). `source` = "stream" (our table — only non-default
   * configs are stored) or "chain" (live PDA read; `config_error` set if every endpoint failed).
   * Plus `distributions` rollup (recipients, past_recipients), `history[]` (config created /
   * updated / reset, creator transferred) and `recent_distributions[]`. Amounts are quote base
   * units (SOL lamports unless a stable-quoted coin) as digit STRINGS. **Event history starts
   * 2026-08-17.** PRO+ (keyed API only).
   */
  getTokenFeeShares(mint: string) {
    return this.restRequest<TokenFeeShares>("GET", `/tokens/${encodeURIComponent(mint)}/fee-shares`);
  }

  /**
   * pump.fun fee-event feed, newest first, across all coins: `distribution` (creator fees paid
   * pro-rata to the SharingConfig shareholders, with `payouts[]` per address), `social_claim`
   * (fees for a platform identity — platform 2 = X — claimed to a recipient wallet; `mint` null),
   * `shares_created` / `shares_updated` / `shares_reset`, `creator_transferred`, and
   * `creator_claim` (plain creator vault claim, per creator, no mint — EXCLUDED unless requested
   * via `type`). Default 100%-to-creator configs and zero-amount distributions are not stored.
   * Poll with `since` (cursor `pagination.next_since`), page back with `cursor`
   * (pagination.next_cursor), or subscribe to WS channel
   * `token:fee_claims` (event `token:fee_claim`). Amounts are quote base units as digit STRINGS.
   * **History starts 2026-08-17.** PRO+ (keyed API only).
   */
  getTokenFeeClaims(params?: TokenFeeClaimsParams) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined && v !== null) qs.set(k, String(v));
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest<TokenFeeClaims>("GET", `/tokens/fee-claims${query}`);
  }


  /**
   * Token surges & revivals — token momentum fires, newest first (`GET /tokens/surges`).
   * `kind: "surge"` = a token < 30 min old running hard vs its LAUNCH MC: `tier` early (≤10 min,
   * ≥$12k, ≥3×) | strong (≤30 min, ≥$30k, ≥6× and ≥2× the 3-min low) | breakout (≤2 min, ≥$45k,
   * ≥8×), each once per mint, SUSTAINED ≥10 s (a one-tick bundle mark is a spike, not a surge).
   * `kind: "revival"` = no 1-minute trade candle for ≥24 h, then confirmed by the tape (≥5 buys,
   * ≥$500 buy volume, MC ≥1.5× the pre-dormancy close) — never by a price mark; `tier` null. Both
   * need liquidity ≥$1.5k and ≥2% of MC, and the MC gained must be paid for by buy volume. Each
   * row: `tape` (unique_buyers null outside trade coverage), `kol`, `early_buyers` (bundled / sold
   * / sniper), `deployer`, `risk_flags[]` (empty = no flag raised, not verified clean) and
   * `outcome` (+1 h MC / peak / low) once ≥65 min old; `stats: "1"` adds per-(kind, tier)
   * hit-rates over `days`. Poll with `since` (cursor `pagination.next_since`), page back with
   * `before`, or subscribe to WS channel `token:surges` (events `token:surge` / `token:revival`).
   * Retention 60 d. PRO+ (keyed API only).
   */
  getTokenSurges(params?: TokenSurgesParams) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params ?? {})) {
      if (v === undefined || v === null) continue;
      qs.set(k, typeof v === "boolean" ? (v ? "1" : "0") : String(v));
    }
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest<TokenSurges>("GET", `/tokens/surges${query}`);
  }
  /** Historical OHLCV candles (1m/5m/15m/1h/4h/1d) aggregated from the trade firehose. PRO=OHLCV 30d; ULTRA=+net flow, liquidity delta, full history. PRO+. */
  getTokenCandles(mint: string, params?: { tf?: string; limit?: number; from?: string; to?: string }) {
    const qs = new URLSearchParams();
    if (params?.tf) qs.set("tf", params.tf);
    if (params?.limit !== undefined) qs.set("limit", String(params.limit));
    if (params?.from) qs.set("from", params.from);
    if (params?.to) qs.set("to", params.to);
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest("GET", `/tokens/${encodeURIComponent(mint)}/candles${query}`);
  }

  /**
   * Net buy/sell flow for a token over a rolling window (1h or 24h). Returns unique
   * wallet/buyer/seller counts, buy/sell trade counts, buy/sell/net SOL, and trades-per-wallet.
   * Default window is "1h". PRO+.
   */
  getTokenFlow(mint: string, params?: { window?: "1h" | "24h" }) {
    const qs = params?.window ? `?window=${params.window}` : "";
    return this.restRequest<TokenFlow>("GET", `/tokens/${encodeURIComponent(mint)}/flow${qs}`);
  }

  /** The wallets that made (or lost) the most on a token, ranked by realized PnL or ROI. Added 2026-09-10. */
  getTokenTopTraders(mint: string, params?: { limit?: number; sort?: "pnl" | "roi"; window_days?: number; min_bought_sol?: number }) {
    const qs = new URLSearchParams();
    if (params?.limit !== undefined) qs.set("limit", String(params.limit));
    if (params?.sort !== undefined) qs.set("sort", params.sort);
    if (params?.window_days !== undefined) qs.set("window_days", String(params.window_days));
    if (params?.min_bought_sol !== undefined) qs.set("min_bought_sol", String(params.min_bought_sol));
    const query = qs.toString();
    return this.restRequest("GET", `/tokens/${encodeURIComponent(mint)}/top-traders` + (query ? "?" + query : ""));
  }

  /** Bulk buyer-quality scoring for up to 50 mints. Shares the single-mint 5-min LRU cache. */
  getTokenBuyerQualityBatch(mints: string[]) {
    return this.restRequest("POST", "/tokens/batch/buyer-quality", { mints });
  }

  /**
   * Bulk rug-risk scoring for up to 50 mints (1–50). Each entry is the single-mint
   * risk shape plus an `as_of` ISO timestamp, or `{ mint, error: "not_tracked" }` for
   * untracked mints (untracked mints do NOT fail the batch). `tokens` preserves
   * de-duplicated input order; `count` = unique mints. Counts as 1 request. PRO/ULTRA only.
   */
  getTokenRiskBatch(mints: string[]) {
    return this.restRequest<BatchRiskResponse>("POST", "/tokens/batch/risk", { mints });
  }

  // ── Token intelligence (/token/{mint}) ──

  /** Comprehensive per-mint snapshot: price, MC, volume, deployer, KOL activity, age, blacklist. */
  getToken(mint: string) {
    return this.restRequest("GET", `/token/${encodeURIComponent(mint)}`);
  }

  /** Bulk lookup of up to 50 mints — same per-mint shape as getToken(). 10-20× cheaper than N sequential calls. */
  getTokenBatch(mints: string[]) {
    return this.restRequest("POST", "/token/batch", { mints });
  }

  // ── Copy-Trade Rules (PRO+) ──

  copyTradeList() {
    return this.restRequest("GET", "/copytrade/subscriptions");
  }

  /**
   * Create a copy-trade rule. Which source wallets fire depends on the
   * server's engine, reported on each rule as `source_admission`:
   * `any_wallet` (server 2026-10-04 rollout) = any valid Solana wallet, KOL or
   * not, no Wallet Tracker entry or quota needed; `kol_only` (legacy) = only
   * wallets MadeOnSol tracks as KOLs (GET /api/v1/kol/wallets), other wallets
   * are accepted but never produce a signal. `operational_state` says whether
   * the rule can fire right now (eligible / monitoring_pending /
   * monitoring_unavailable / source_capacity_unavailable / no_tracked_sources /
   * unknown).
   */
  copyTradeCreate(params: {
    /**
     * Wallets to copy trades from. The per-rule limit is set by your tier and
     * enforced by the server: PRO 5, ULTRA 50, BUSINESS 250 (Enterprise
     * follows Business).
     */
    source_wallets: string[];
    /**
     * Required. SOL when sizing_mode is "fixed"; otherwise a multiplier /
     * fraction of the source size (0.25 = a quarter), never a percent.
     * "proportional" and "percent_source" are the same maths.
     */
    sizing_amount: number;
    name?: string;
    min_trade_sol?: number;
    /** Default "buy" (server side) when omitted. */
    only_action?: "buy" | "sell" | "both";
    sizing_mode?: "fixed" | "proportional" | "percent_source";
    delivery_mode?: "webhook" | "websocket" | "both";
    webhook_url?: string;
    min_mc_usd?: number | null;
    max_mc_usd?: number | null;
  }) {
    return this.restRequest("POST", "/copytrade/subscriptions", params);
  }

  copyTradeGet(ruleId: string) {
    return this.restRequest("GET", `/copytrade/subscriptions/${encodeURIComponent(ruleId)}`);
  }

  copyTradeUpdate(ruleId: string, updates: Record<string, unknown>) {
    return this.restRequest("PATCH", `/copytrade/subscriptions/${encodeURIComponent(ruleId)}`, updates);
  }

  copyTradeDelete(ruleId: string) {
    return this.restRequest("DELETE", `/copytrade/subscriptions/${encodeURIComponent(ruleId)}`);
  }

  // ── Coordination alerts (PRO/ULTRA, v1.1) ──

  coordinationAlertsList() {
    return this.restRequest("GET", "/kol/coordination/alerts");
  }

  coordinationAlertsCreate(params: {
    name?: string;
    min_kols?: number;
    window_minutes?: number;
    min_score?: number;
    include_majors?: boolean;
    cooldown_min?: number;
    score_jump_break?: number;
    delivery_mode?: "websocket" | "webhook" | "both";
    webhook_url?: string;
  }) {
    return this.restRequest("POST", "/kol/coordination/alerts", params);
  }

  coordinationAlertsGet(ruleId: string) {
    return this.restRequest("GET", `/kol/coordination/alerts/${encodeURIComponent(ruleId)}`);
  }

  coordinationAlertsUpdate(ruleId: string, updates: Record<string, unknown>) {
    return this.restRequest("PATCH", `/kol/coordination/alerts/${encodeURIComponent(ruleId)}`, updates);
  }

  coordinationAlertsDelete(ruleId: string) {
    return this.restRequest("DELETE", `/kol/coordination/alerts/${encodeURIComponent(ruleId)}`);
  }

  // ── First-touch signal ──

  firstTouches(params?: {
    since?: string;
    before?: string;
    limit?: number;
    kol?: string;
    min_kol_winrate_7d?: number;
    min_scout_tier?: "S" | "A" | "B" | "C";
    min_n_touches?: number;
    strategy?: "scalper" | "day_trader" | "swing_trader" | "hodler" | "mixed";
    token_age_max_min?: number;
    min_first_buy_sol?: number;
    mint_suffix?: string;
    preset?: "scout" | "fresh_launch";
    include?: string;
  }) {
    const qs = new URLSearchParams();
    if (params) for (const [k, v] of Object.entries(params)) if (v !== undefined) qs.set(k, String(v));
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest("GET", `/kol/first-touches${query}`);
  }

  firstTouchSubscriptionsList() {
    return this.restRequest("GET", "/kol/first-touches/subscriptions");
  }

  firstTouchSubscriptionsCreate(params: {
    name?: string;
    filters?: {
      kol?: string;
      mint_suffix?: string;
      min_first_buy_sol?: number;
      min_scout_tier?: "S" | "A" | "B" | "C";
      min_n_touches?: number;
    };
    delivery_mode?: "websocket" | "webhook" | "both";
    webhook_url?: string;
  }) {
    return this.restRequest("POST", "/kol/first-touches/subscriptions", params);
  }

  firstTouchSubscriptionsGet(id: string) {
    return this.restRequest("GET", `/kol/first-touches/subscriptions/${encodeURIComponent(id)}`);
  }

  firstTouchSubscriptionsUpdate(id: string, updates: Record<string, unknown>) {
    return this.restRequest("PATCH", `/kol/first-touches/subscriptions/${encodeURIComponent(id)}`, updates);
  }

  firstTouchSubscriptionsDelete(id: string) {
    return this.restRequest("DELETE", `/kol/first-touches/subscriptions/${encodeURIComponent(id)}`);
  }

  // ── Account info ──

  /** Get the authenticated caller's account, tier, and quota usage. */
  getMe() {
    return this.restRequest("GET", "/me");
  }

  // ── Token discovery / scanner ──

  /**
   * List tokens with filters (mc band, liquidity, momentum, DEX, age, etc.).
   * Default `min_liq` is 2000 server-side. Returns up to ~50 tokens per call.
   */
  getTokensList(params?: {
    limit?: string;
    offset?: string;
    primary_dex?: string;
    min_mc?: string;
    max_mc?: string;
    min_liq?: string;
    max_age_min?: string;
    mc_change_1h_min_pct?: string;
    mc_change_1h_max_pct?: string;
    /** v1.10 — minimum liquidity-to-MC ratio (0-1). */
    min_liq_mc_ratio?: string;
    /** v1.10 — maximum liquidity-to-MC ratio (0-1). */
    max_liq_mc_ratio?: string;
    /** v1.10 — filter by deployer tier: "elite" | "good" | "moderate" | "rising" | "cold" | "unranked". */
    deployer_tier?: string;
    sort?: string;
    order?: string;
  }) {
    const qs = new URLSearchParams();
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined) qs.set(k, v);
      }
    }
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest("GET", `/tokens${query}`);
  }

  /**
   * v1.14 — Pre-bond pump.fun tokens approaching graduation, ranked by velocity
   * (Δprogress/min): "95% and accelerating" beats "92% stalled". Each token is
   * enriched with its deployer's reputation tier. `progress_pct` is from on-chain
   * real_token_reserves; `velocity_pct_per_min` is null until a 5m snapshot exists;
   * `eta_minutes` is a linear projection. PRO/ULTRA only.
   */
  getAlmostBonded(params?: {
    min_progress?: string;
    max_progress?: string;
    min_velocity_pct_per_min?: string;
    max_age_minutes?: string;
    deployer_tier?: string;
    authority_revoked?: string;
    min_liq?: string;
    sort?: string;
    limit?: string;
  }) {
    const qs = new URLSearchParams();
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined) qs.set(k, v);
      }
    }
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest("GET", `/tokens/almost-bonded${query}`);
  }

  /**
   * Recent fired copy-trade signals (up to 7 days). The API filters by
   * `subscription_id`. Before 1.28.0 this method sent `rule_id`, which the API
   * ignores, so a per-rule request silently returned every rule's signals;
   * `rule_id` is still accepted as a deprecated alias and sent as
   * `subscription_id`.
   */
  copyTradeSignals(params?: {
    /** Filter to one rule (the rule's `id`). */
    subscription_id?: string | number;
    /** @deprecated Use `subscription_id`. */
    rule_id?: string | number;
    /** 1–500, default 50. */
    limit?: string | number;
    /** ISO 8601: only signals fired at or after this time. */
    since?: string;
    /** Keep signals whose source trade's market cap (USD) was at least this; drops unknown-MC signals. */
    min_mc_usd?: string | number;
    /** Keep signals whose source trade's market cap (USD) was at most this; drops unknown-MC signals. */
    max_mc_usd?: string | number;
  }) {
    const query = copyTradeSignalsQuery(params);
    return this.restRequest("GET", `/copytrade/signals${query}`);
  }

  // ── Price alerts (PRO/ULTRA, v1.9) ──

  priceAlertsList() {
    return this.restRequest("GET", "/price-alerts");
  }

  priceAlertsCreate(params: {
    token_mint: string;
    drop_pct: number;
    recovery_pct?: number;
    name?: string;
    delivery_mode?: "webhook" | "websocket" | "both";
    webhook_url?: string;
  }) {
    return this.restRequest("POST", "/price-alerts", params);
  }

  priceAlertsGet(id: number | string) {
    return this.restRequest("GET", `/price-alerts/${id}`);
  }

  priceAlertsUpdate(id: number | string, updates: Record<string, unknown>) {
    return this.restRequest("PATCH", `/price-alerts/${id}`, updates);
  }

  priceAlertsDelete(id: number | string) {
    return this.restRequest("DELETE", `/price-alerts/${id}`);
  }

  priceAlertsEvents(params?: { alert_id?: number; event_type?: string; since?: string; limit?: number }) {
    const qs = new URLSearchParams();
    if (params) for (const [k, v] of Object.entries(params)) if (v !== undefined) qs.set(k, String(v));
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest("GET", `/price-alerts/events${query}`);
  }

  // ── v1.9 new endpoints ──

  scoutLeaderboard(params?: { limit?: number; scout_tier?: string; sort?: string }) {
    const qs = new URLSearchParams();
    if (params) for (const [k, v] of Object.entries(params)) if (v !== undefined) qs.set(k, String(v));
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest("GET", `/kol/scouts/leaderboard${query}`);
  }

  coordinationHistory(params?: { limit?: number; since?: string; min_score?: number }) {
    const qs = new URLSearchParams();
    if (params) for (const [k, v] of Object.entries(params)) if (v !== undefined) qs.set(k, String(v));
    const query = qs.toString() ? `?${qs.toString()}` : "";
    return this.restRequest("GET", `/kol/coordination/history${query}`);
  }

  kolConsensus(mint: string) {
    return this.restRequest("GET", `/tokens/${encodeURIComponent(mint)}/kol-consensus`);
  }

  peakHistory(mint: string) {
    return this.restRequest("GET", `/tokens/${encodeURIComponent(mint)}/peak-history`);
  }
}

