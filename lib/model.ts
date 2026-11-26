// Launch Radar's model: one sealed snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds the
// strongest pre-token protocols below the floor: the early rows a radar exists to find. A protocol is
// pre-token when its record carries no token (no market cap, no CoinGecko id, no symbol). Protocols
// whose token already trades are kept apart in a live set and shown at the market's own value, never
// mixed into the ranked board.
//
// Implied value follows only from the snapshot's own figures, in four factors:
//
//   peer      = the multiple the market already pays for this protocol's category: the median
//               market-cap / TVL ratio of the snapshot's tokenised protocols in the same category,
//               shrunk toward the snapshot-wide median when a category has few tokenised peers,
//               and clamped to [MULTIPLE_FLOOR, MULTIPLE_CAP].
//   growth    = 1 + clamp(change_7d, GROWTH_FLOOR, GROWTH_CAP) / 100 x GROWTH_WEIGHT
//               (an unreported change counts as 0: no news is not bad news)
//   maturity  = MATURITY_FLOOR + min(age_days, MATURITY_DAYS) / MATURITY_DAYS x MATURITY_RANGE
//               (age from listed_at to the snapshot's as_of; unknown age counts as UNKNOWN_AGE_DAYS)
//   reach     = 1 + REACH_PER_CHAIN x min(chains - 1, REACH_MAX_EXTRA): a protocol live on more
//               chains has more wallets a launch can reach.
//
//   implied_value_usd = round(tvl_usd x peer x growth x maturity x reach), at least 1.
//
// radar-2 adds three stated layers on top of that point estimate, all derived from the same
// snapshot and refitted every time the program runs:
//
//   launch odds  = how likely a protocol is to launch a token at all: the share of its category
//                  that has already launched (tokenised protocols over all protocols in the
//                  category, shrunk toward the snapshot-wide launch rate), adjusted for the
//                  protocol's age, its 7-day activity and its chain reach, clamped to
//                  [LAUNCH_FLOOR, LAUNCH_CAP]. A category where most protocols already trade a
//                  token is a category whose holdouts tend to launch; one where almost none do
//                  is priced as the long shot it is.
//   range        = the point estimate is published as a low / base / high range, never alone.
//                  The width is not invented: validateModel() below fits this same model to the
//                  snapshot's tokenised protocols and measures how far its predictions land
//                  from the market caps those protocols actually trade at (a split-half fit,
//                  a leave-one-category-out pass and a leave-one-protocol-out pass). The
//                  split-half typical error multiplier is the range's half-width.
//   farm verdict = every row's farm plan is costed (fees, locked capital, active hours over
//                  the holding period) and priced against the launch odds: the expected value
//                  of farming is launch odds x the reward a qualifying wallet is assumed to
//                  receive if a launch comes (REWARD_SHARE of implied value, floored and
//                  capped), minus fees, divided by active hours. The verdict label is that
//                  expected value per hour against stated thresholds.
//
// No protocol name is ever special-cased: the same function scores every row, and the dashboard
// restates every factor per row so a reader can check the arithmetic.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, restated in the dashboard so the claim is checkable. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  reach_per_chain: number;
  reach_max_extra: number;
  peer_shrink: number;
  multiple_floor: number;
  multiple_cap: number;
  launch_shrink: number;
  launch_age_base: number;
  launch_age_span: number;
  launch_activity_weight: number;
  launch_reach_per_chain: number;
  launch_floor: number;
  launch_cap: number;
  range_min_multiplier: number;
  range_max_multiplier: number;
  reward_share: number;
  reward_floor_usd: number;
  reward_cap_usd: number;
  verdict_strong_per_hour: number;
  verdict_worth_per_hour: number;
  verdict_marginal_per_hour: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.5,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 0.65,
  maturity_range: 0.35,
  maturity_days: 1460,
  unknown_age_days: 365,
  reach_per_chain: 0.02,
  reach_max_extra: 10,
  peer_shrink: 8,
  multiple_floor: 0.02,
  multiple_cap: 1.5,
  launch_shrink: 8,
  launch_age_base: 0.8,
  launch_age_span: 0.4,
  launch_activity_weight: 0.2,
  launch_reach_per_chain: 0.01,
  launch_floor: 0.02,
  launch_cap: 0.95,
  range_min_multiplier: 1.25,
  range_max_multiplier: 6,
  reward_share: 0.0005,
  reward_floor_usd: 40,
  reward_cap_usd: 4000,
  verdict_strong_per_hour: 300,
  verdict_worth_per_hour: 100,
  verdict_marginal_per_hour: 40,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-2';

/** The board's row ceiling: the 40 watchlist slugs plus early rows below the floor, pool permitting. */
export const BOARD_ROWS = 220;

/** How many live-token protocols the Live view carries, by market cap. */
export const LIVE_ROWS = 24;

/** One farm step with its numbers attached: the same cost and time the step's text states. */
export interface FarmStepCosted {
  text: string;
  cost_text: string;
  time_text: string;
  cost_usd: number;
  minutes: number;
}

/**
 * A row's farm plan priced: the fees the plan spends, the capital it locks, the active time it
 * takes, and the expected value of farming it under the launch odds and the stated reward
 * assumption. Capital is locked, not spent: the expected value nets out fees only.
 */
export interface FarmEconomics {
  capital_usd: number;
  fees_usd: number;
  hold_days: number;
  active_hours: number;
  reward_if_launch_usd: number;
  expected_value_usd: number;
  ev_per_hour_usd: number;
  verdict: string;
  steps: FarmStepCosted[];
}

/** One validation pass: how far the model's predictions landed from actual market caps. */
export interface ValidationPass {
  tested: number;
  median_abs_log_error: number;
  /** exp(median |ln(predicted / actual)|): predictions are typically within this factor. */
  typical_multiplier: number;
  within_2x_pct: number;
}

/**
 * The model validated against the snapshot's own tokenised protocols: the same implied-value
 * function, fitted on part of the launched set and tested on the part it never saw.
 */
export interface ValidationResult {
  launched_peers: number;
  /** The range half-width the board publishes: the split-half typical multiplier, clamped. */
  range_multiplier: number;
  split_half: ValidationPass;
  leave_one_category_out: ValidationPass;
  leave_one_protocol_out: ValidationPass;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  watchlist: boolean;
  age_days: number | null;
  /** The unrounded peer multiple: data.js carries it so the page recomputes the row exactly. */
  peer_exact: number;
  implied_value_usd: number;
  /** The honest range around the point estimate: base / and x the validation multiplier. */
  implied_low_usd: number;
  implied_high_usd: number;
  /** The model's stated probability that this protocol launches a token at all, 0..1. */
  launch_probability: number;
  model: {
    peer_multiple: number;
    peer_count: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    reach_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
  /** The farm plan priced: costs, time, expected value and the verdict they add up to. */
  farm: FarmEconomics;
}

/** The dashboard's view of one board row, farm plan included so the page shows board.json's own plan. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  launch_probability: number;
  /** The category's raw launch record behind the odds: launched of total, before shrinkage. */
  launch_category_launched: number;
  launch_category_total: number;
  peer_multiple: number;
  peer_count: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  reach_multiplier: number;
  farm_steps: string[];
  farm: FarmEconomics;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  global_multiple: number;
  /** The snapshot-wide launch rate the category odds shrink toward. */
  global_launch_rate: number;
  /** The held-out validation of the valuation model, run at build time on this snapshot. */
  validation: ValidationResult;
  protocol_count: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

const bySlugAsc = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A whole day count from `listedAt` to `asOf`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The peer multiple of every category: the median market-cap / TVL the snapshot's tokenised
 * protocols trade at, shrunk toward the snapshot-wide median by PEER_SHRINK phantom peers and
 * clamped. Categories with no tokenised peer take the global median outright.
 */
export function peerMultiples(snapshot: Snapshot, model: ModelConstants = MODEL): { byCategory: Map<string, { multiple: number; count: number }>; global: number } {
  const ratiosByCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    const key = p.category ?? 'Uncategorised';
    const list = ratiosByCategory.get(key) ?? [];
    list.push(ratio);
    ratiosByCategory.set(key, list);
    all.push(ratio);
  }
  const global = all.length > 0 ? median(all) : 0.2;
  const byCategory = new Map<string, { multiple: number; count: number }>();
  for (const [key, ratios] of ratiosByCategory) {
    const shrunk = (ratios.length * median(ratios) + model.peer_shrink * global) / (ratios.length + model.peer_shrink);
    byCategory.set(key, { multiple: clampMultiple(shrunk, model), count: ratios.length });
  }
  return { byCategory, global };
}

function clampMultiple(m: number, model: ModelConstants): number {
  return Math.min(model.multiple_cap, Math.max(model.multiple_floor, m));
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whole words that mark a wrapped or staked product of a token that already trades. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** A restaking product by any spelling: a claim on another protocol's staked asset. */
const RESTAKING_WORD = /restak/i;

/** Categories that are products of other protocols, never a launch of their own. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Names that begin with an exchange's name are that exchange's product, not a launch candidate. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/**
 * Whether a protocol may join the board as an early row: pre-token, below the watchlist floor, and
 * not a wrapped, staked, bridged or versioned product of a protocol whose token already trades.
 * Above the floor the watchlist is the house's complete list by its own rule, so an above-floor
 * protocol it leaves out was left out for a reason the snapshot does not show (a parent protocol),
 * and the radar does not second-guess it. Below the floor this mirrors the watchlist's own rule,
 * so the early rows are drawn by the same line as the floor.
 */
export function isEarlyCandidate(p: SnapshotProtocol, floorUsd: number): boolean {
  if (!isPreToken(p)) return false;
  if (p.tvl_usd >= floorUsd) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name) || WRAPPED_WORD.test(p.name) || RESTAKING_WORD.test(p.name) || EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/** The four factors and the implied value one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  peers: { byCategory: Map<string, { multiple: number; count: number }>; global: number },
  model: ModelConstants = MODEL,
): { implied: number; peerMultiple: number; peerCount: number; growthPct: number; growthMult: number; maturityMult: number; reachMult: number; age: number | null } {
  const peer = peers.byCategory.get(protocol.category ?? 'Uncategorised');
  const peerMultiple = peer !== undefined ? peer.multiple : clampMultiple(peers.global, model);
  const peerCount = peer !== undefined ? peer.count : 0;
  const age = ageDays(asOf, protocol.listed_at);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, finite(protocol.change_7d, 0)));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const reachMult = 1 + model.reach_per_chain * Math.min(Math.max(protocol.chains.length - 1, 0), model.reach_max_extra);
  const implied = Math.max(1, Math.round(protocol.tvl_usd * peerMultiple * growthMult * maturityMult * reachMult));
  return { implied, peerMultiple, peerCount, growthPct, growthMult, maturityMult, reachMult, age };
}

/** The launch record of every category: how many of its protocols already trade a token. */
export interface LaunchStats {
  byCategory: Map<string, { launched: number; total: number }>;
  globalRate: number;
}

/** Count launched against total per category over the whole snapshot universe. */
export function launchStats(snapshot: Snapshot): LaunchStats {
  const byCategory = new Map<string, { launched: number; total: number }>();
  let launched = 0;
  for (const p of snapshot.protocols) {
    const key = p.category ?? 'Uncategorised';
    const cell = byCategory.get(key) ?? { launched: 0, total: 0 };
    cell.total += 1;
    if (!isPreToken(p)) {
      cell.launched += 1;
      launched += 1;
    }
    byCategory.set(key, cell);
  }
  return { byCategory, globalRate: snapshot.protocols.length > 0 ? launched / snapshot.protocols.length : 0 };
}

/**
 * The probability that a pre-token protocol launches a token: its category's launch record,
 * shrunk toward the snapshot-wide rate by LAUNCH_SHRINK phantom protocols, then adjusted for
 * age (a protocol that has run longer tokenless has more launch behind it than ahead of a
 * brand-new one), for 7-day activity on the model's own growth reading, and for chain reach.
 */
export function launchProbability(
  protocol: SnapshotProtocol,
  asOf: string,
  stats: LaunchStats,
  model: ModelConstants = MODEL,
): number {
  const cell = stats.byCategory.get(protocol.category ?? 'Uncategorised');
  const launched = cell !== undefined ? cell.launched : 0;
  const total = cell !== undefined ? cell.total : 0;
  const base = (launched + model.launch_shrink * stats.globalRate) / (total + model.launch_shrink);
  const age = ageDays(asOf, protocol.listed_at) ?? model.unknown_age_days;
  const ageFactor = model.launch_age_base + model.launch_age_span * (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, finite(protocol.change_7d, 0)));
  const activityFactor = 1 + (growthPct / 100) * model.launch_activity_weight;
  const reachFactor = 1 + model.launch_reach_per_chain * Math.min(Math.max(protocol.chains.length - 1, 0), model.reach_max_extra);
  return Math.round(Math.min(model.launch_cap, Math.max(model.launch_floor, base * ageFactor * activityFactor * reachFactor)) * 1000) / 1000;
}

/** A snapshot-shaped view over a subset of protocols, so the peer fit runs unchanged. */
function subsetSnapshot(snapshot: Snapshot, protocols: SnapshotProtocol[]): Snapshot {
  return { as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd, protocols, watchlist: [] };
}

/** Summarise one pass of predicted against actual market caps as log-space errors. */
function summarisePass(errors: number[]): ValidationPass {
  if (errors.length === 0) return { tested: 0, median_abs_log_error: 0, typical_multiplier: 1, within_2x_pct: 0 };
  const med = median(errors);
  const within = errors.filter((e) => e <= Math.LN2).length;
  return {
    tested: errors.length,
    median_abs_log_error: Math.round(med * 1000) / 1000,
    typical_multiplier: Math.round(Math.exp(med) * 100) / 100,
    within_2x_pct: Math.round((within / errors.length) * 1000) / 10,
  };
}

/**
 * Validate the valuation model on the snapshot's tokenised protocols, whose actual market caps
 * are the ground truth a pre-token row can never offer. Three passes, all refit from scratch:
 * a deterministic split-half (fit the multiples on one half of the launched set, predict the
 * other half), leave-one-category-out (a category's protocols priced with no peer of their own
 * category in the fit, the cold-start case), and leave-one-protocol-out (each launched protocol
 * priced by a fit that excludes it). The split-half typical multiplier becomes the board's
 * published range half-width, clamped to [RANGE_MIN_MULTIPLIER, RANGE_MAX_MULTIPLIER].
 */
export function validateModel(snapshot: Snapshot, model: ModelConstants = MODEL): ValidationResult {
  const launched = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .sort((a, b) => bySlugAsc(a.slug, b.slug));
  const predict = (fit: SnapshotProtocol[], target: SnapshotProtocol): number =>
    impliedValue(target, snapshot.as_of, peerMultiples(subsetSnapshot(snapshot, fit), model), model).implied;

  const splitErrors: number[] = [];
  const fitHalf = launched.filter((_, i) => i % 2 === 0);
  const testHalf = launched.filter((_, i) => i % 2 === 1);
  if (fitHalf.length > 0) {
    const peers = peerMultiples(subsetSnapshot(snapshot, fitHalf), model);
    for (const p of testHalf) {
      const pred = impliedValue(p, snapshot.as_of, peers, model).implied;
      splitErrors.push(Math.abs(Math.log(pred / p.mcap_usd!)));
    }
  }

  const locoErrors: number[] = [];
  const categories = new Map<string, SnapshotProtocol[]>();
  for (const p of launched) {
    const key = p.category ?? 'Uncategorised';
    const list = categories.get(key) ?? [];
    list.push(p);
    categories.set(key, list);
  }
  for (const [key, members] of categories) {
    if (members.length < 2) continue;
    const fit = launched.filter((p) => (p.category ?? 'Uncategorised') !== key);
    if (fit.length === 0) continue;
    const peers = peerMultiples(subsetSnapshot(snapshot, fit), model);
    for (const p of members) {
      const pred = impliedValue(p, snapshot.as_of, peers, model).implied;
      locoErrors.push(Math.abs(Math.log(pred / p.mcap_usd!)));
    }
  }

  const lopoErrors: number[] = [];
  for (const p of launched) {
    const pred = predict(launched.filter((q) => q.slug !== p.slug), p);
    lopoErrors.push(Math.abs(Math.log(pred / p.mcap_usd!)));
  }

  const splitHalf = summarisePass(splitErrors);
  const range = splitHalf.tested > 0 ? splitHalf.typical_multiplier : summarisePass(lopoErrors).typical_multiplier;
  return {
    launched_peers: launched.length,
    range_multiplier: Math.round(Math.min(model.range_max_multiplier, Math.max(model.range_min_multiplier, range)) * 100) / 100,
    split_half: splitHalf,
    leave_one_category_out: summarisePass(locoErrors),
    leave_one_protocol_out: summarisePass(lopoErrors),
  };
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/**
 * The board's published invariants, checked before the board leaves the model: every row's
 * range strictly brackets its point estimate, its launch odds sit inside the model's stated
 * clamp, its farm plan holds exactly six steps, and its farm verdict is labelled. A violation
 * is a model bug, not bad data, so this throws rather than reporting.
 */
export function assertBoardInvariants(board: BoardRow[], model: ModelConstants = MODEL): void {
  for (const r of board) {
    if (!(r.implied_low_usd < r.implied_value_usd && r.implied_value_usd < r.implied_high_usd)) {
      throw new Error(`${r.slug}: implied range ${r.implied_low_usd} / ${r.implied_value_usd} / ${r.implied_high_usd} does not strictly widen`);
    }
    if (!(r.launch_probability >= model.launch_floor && r.launch_probability <= model.launch_cap)) {
      throw new Error(`${r.slug}: launch probability ${r.launch_probability} outside [${model.launch_floor}, ${model.launch_cap}]`);
    }
    if (r.farm_steps.length !== 6) throw new Error(`${r.slug}: farm plan has ${r.farm_steps.length} steps, not 6`);
    if (typeof r.farm.verdict !== 'string' || r.farm.verdict.length === 0) throw new Error(`${r.slug}: farm verdict is unlabelled`);
  }
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const peers = peerMultiples(snapshot, model);
  const stats = launchStats(snapshot);
  const validation = validateModel(snapshot, model);
  const k = validation.range_multiplier;
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug is on the board whatever its score.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: the strongest remaining candidates below the floor, by implied value.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isEarlyCandidate(p, snapshot.floor_usd))
    .map((p) => ({ p, implied: impliedValue(p, snapshot.as_of, peers, model).implied }))
    .sort((a, b) => b.implied - a.implied || bySlugAsc(a.p.slug, b.p.slug))
    .slice(0, Math.max(0, BOARD_ROWS - chosen.size));
  for (const e of early) chosen.set(e.p.slug, e.p);

  const scored = [...chosen.values()].map((p) => ({ p, v: impliedValue(p, snapshot.as_of, peers, model) }));
  scored.sort((a, b) => b.v.implied - a.v.implied || bySlugAsc(a.p.slug, b.p.slug));
  const rows = scored.map((s, i) => {
    const probability = launchProbability(s.p, snapshot.as_of, stats, model);
    const plan = farmPlan(s.p, s.v.age);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token' as const,
      watchlist: snapshot.watchlist.includes(s.p.slug),
      age_days: s.v.age,
      peer_exact: s.v.peerMultiple,
      implied_value_usd: s.v.implied,
      implied_low_usd: Math.max(1, Math.round(s.v.implied / k)),
      implied_high_usd: Math.round(s.v.implied * k),
      launch_probability: probability,
      model: {
        peer_multiple: round4(s.v.peerMultiple),
        peer_count: s.v.peerCount,
        growth_pct: s.v.growthPct,
        growth_multiplier: round4(s.v.growthMult),
        maturity_multiplier: round4(s.v.maturityMult),
        reach_multiplier: round4(s.v.reachMult),
        age_days: s.v.age,
      },
      farm_steps: plan.steps.map((st) => step(st.text, st.cost_text, st.time_text)),
      farm: farmEconomics(plan, s.v.implied, probability, model),
    };
  });
  assertBoardInvariants(rows, model);
  return rows;
}

/** A step as one string within the gate's 20..600 characters: the action, then its cost and time. */
function step(text: string, cost: string, time: string): string {
  let s = `${text} Cost: ${cost}. Time: ${time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  if (p.tvl_usd >= 10_000_000) return 50;
  return 25;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's main farming action, in words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp')) return `Supply $${capital} of USDC as collateral to ${name} on ${chain}, then borrow about half of it back and re-supply the borrow once, so both sides of the market see your wallet`;
  if (c.includes('dex') || c.includes('liquidity')) return `Add $${capital} of liquidity to ${name}'s busiest pool on ${chain} and make two small swaps through the same router in the same session`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('synthetic')) return `Deposit $${capital} of USDC as margin on ${name} and hold one small hedged position (a long and an offsetting short of equal size) overnight`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('yield') || c.includes('basis')) return `Deposit $${capital} of USDC into an active ${name} vault on ${chain} and keep the vault shares in the same wallet for the whole holding period`;
  if (c.includes('rwa')) return `Complete the onboarding ${name} asks for, then mint or buy $${capital} of its tokenised asset on ${chain} and hold it in your wallet`;
  if (c.includes('chain')) return `Bridge $${capital} of USDC to ${name}'s chain, then make real transactions there: one swap, one transfer to a second wallet you own, and one contract interaction`;
  if (c.includes('payment')) return `Route $${capital} of real payments or transfers through ${name} over the holding period instead of one lump sum, so the activity looks like use, not a single deposit`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} for the holding period and keep the policy NFT or receipt in the wallet`;
  if (c.includes('restak') || c.includes('staking')) return `Stake $${capital} of the underlying asset through ${name} on ${chain} and keep the staking receipt token unspent for the holding period`;
  if (c.includes('governance')) return `Deposit $${capital} into ${name} on ${chain} and take part in one governance action it offers, such as a vote or a gauge weight`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and make one real transaction with it, such as a swap or a transfer, in the first session`;
}

/** A farm plan before it is priced: the steps with their numbers, and the plan's own totals. */
export interface FarmPlan {
  capital: number;
  holdDays: number;
  weeks: number;
  steps: FarmStepCosted[];
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time, derived from the
 * protocol's own record (category, chains, TVL, age), never from a hand-written list of names.
 * Every step carries the same cost and time as numbers, so the plan can be priced as a whole.
 */
export function farmPlan(p: SnapshotProtocol, age: number | null): FarmPlan {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const weeks = Math.max(1, Math.ceil(hold / 7));
  const gas = capital >= 150 ? 8 : 4;
  const steps: FarmStepCosted[] = [
    {
      text: `Set up one fresh wallet for ${p.name} alone, fund it from an exchange withdrawal, and save its address and seed phrase offline before you deposit anything`,
      cost_text: 'under $3 of network fees for the funding transaction',
      time_text: '10 minutes',
      cost_usd: 3,
      minutes: 10,
    },
    {
      text: actionFor(p, capital, chain),
      cost_text: `$${capital} of capital plus about $${gas} of gas`,
      time_text: '20 minutes to set up',
      cost_usd: gas,
      minutes: 20,
    },
    {
      text: `Repeat one qualifying action on ${p.name} every week (a deposit top-up, a swap, a borrow or a vote), always from the same wallet, so the activity spans several weekly snapshots`,
      cost_text: 'about $2 of gas a week',
      time_text: '10 minutes a week',
      cost_usd: 2 * weeks,
      minutes: 10 * weeks,
    },
    {
      text: `Hold the position for at least ${hold} days without withdrawing below your starting balance; a balance that survives a full month is the pattern points programs usually reward`,
      cost_text: `the $${capital} stays locked in the position for the whole period`,
      time_text: `${hold} days`,
      cost_usd: 0,
      minutes: 0,
    },
    {
      text: `Once a week, open ${p.name}'s own app and its official announcements for a points, rewards or snapshot notice; claim only through links the app itself publishes, and never pay a fee to claim`,
      cost_text: 'nothing to check; any claim fee is a scam sign',
      time_text: '5 minutes a week',
      cost_usd: 0,
      minutes: 5 * weeks,
    },
    {
      text: `Keep a farm log with the wallet address, every transaction hash, the dates and the running balance, so you can prove the history or unwind the position in the right order later`,
      cost_text: 'nothing but the log itself',
      time_text: '5 minutes, then 2 minutes an update',
      cost_usd: 0,
      minutes: 5 + 2 * weeks,
    },
  ];
  return { capital, holdDays: hold, weeks, steps };
}

/**
 * Price a farm plan: fees are what the steps spend (the locked capital is returned if the
 * farmer unwinds, so it is reported, not charged), active hours are the minutes the steps
 * take across the holding period, and the expected value is the launch odds times the reward
 * a qualifying wallet is assumed to receive if a launch comes (REWARD_SHARE of the implied
 * value, floored and capped), minus fees. The verdict reads the expected value per hour
 * against the model's stated thresholds.
 */
export function farmEconomics(plan: FarmPlan, implied: number, probability: number, model: ModelConstants = MODEL): FarmEconomics {
  const fees = plan.steps.reduce((sum, s) => sum + s.cost_usd, 0);
  const minutes = plan.steps.reduce((sum, s) => sum + s.minutes, 0);
  const activeHours = Math.round((minutes / 60) * 100) / 100;
  const reward = Math.min(model.reward_cap_usd, Math.max(model.reward_floor_usd, Math.round(implied * model.reward_share)));
  const ev = probability * reward - fees;
  const perHour = activeHours > 0 ? ev / activeHours : 0;
  const verdict =
    perHour >= model.verdict_strong_per_hour
      ? 'Strong EV'
      : perHour >= model.verdict_worth_per_hour
        ? 'Worth farming'
        : perHour >= model.verdict_marginal_per_hour
          ? 'Marginal'
          : perHour >= 0
            ? 'Thin'
            : 'Negative EV';
  return {
    capital_usd: plan.capital,
    fees_usd: fees,
    hold_days: plan.holdDays,
    active_hours: activeHours,
    reward_if_launch_usd: reward,
    expected_value_usd: Math.round(ev),
    ev_per_hour_usd: Math.round(perHour * 10) / 10,
    verdict,
    steps: plan.steps,
  };
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || bySlugAsc(a.slug, b.slug))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's form for data.js: everything the page renders, farm plan included. */
export function radarRow(row: BoardRow, stats: LaunchStats): RadarRow {
  const cell = stats.byCategory.get(row.category ?? 'Uncategorised');
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    watchlist: row.watchlist,
    implied_value_usd: row.implied_value_usd,
    implied_low_usd: row.implied_low_usd,
    implied_high_usd: row.implied_high_usd,
    launch_probability: row.launch_probability,
    launch_category_launched: cell !== undefined ? cell.launched : 0,
    launch_category_total: cell !== undefined ? cell.total : 0,
    peer_multiple: row.peer_exact,
    peer_count: row.model.peer_count,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    reach_multiplier: row.model.reach_multiplier,
    farm_steps: row.farm_steps,
    farm: row.farm,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const peers = peerMultiples(snapshot, model);
  const stats = launchStats(snapshot);
  const early = board.filter((r) => !r.watchlist).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    global_multiple: round4(peers.global),
    global_launch_rate: Math.round(stats.globalRate * 1000) / 1000,
    validation: validateModel(snapshot, model),
    protocol_count: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map((r) => radarRow(r, stats)),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100) return `the board holds ${board.length} rows: the gate wants at least 100`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRank.length; i++) if (byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
