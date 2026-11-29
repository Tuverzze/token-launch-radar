// Launch Radar model: one sealed DefiLlama snapshot in, one ranked board out.
//
// The question the board answers: if a protocol that records no token issued one
// today, what would the market plausibly capitalise it at? The model never looks
// a protocol up by name. Every figure below is derived from the snapshot itself:
//
//   peer multiple  For each category, the protocols whose token already trades
//                  give a market-cap / TVL ratio; the category's multiple is the
//                  median of those ratios (the global median when a category has
//                  fewer than three traded peers). A pre-token protocol is first
//                  valued the way the market already values its traded peers.
//   base value     tvl_usd x peer multiple of the protocol's category.
//   momentum       The 7-day TVL change, clamped to [-60, +150] per cent, moves
//                  the base by up to about +/-45-80%: a protocol gathering TVL
//                  into a launch is worth more than one leaking it.
//                  factor = clamp(1 + (clamped change / 100) x 0.55, 0.55, 1.9)
//   track record   Days since DefiLlama first listed the protocol, capped at
//                  four years: factor = 0.72 + 0.28 x min(age, 1460) / 1460.
//                  A protocol that has run for years with no token has both a
//                  proven product and a long tokenless wait behind it.
//   reach          Each extra chain beyond the first adds 1.5%, capped at +18%:
//                  a launch reaches every chain the protocol already runs on.
//   implied value  max(1, round(base x momentum x track record x reach))
//
// Selection: every watchlist slug (the floor), plus the highest-TVL pre-token
// protocols below the floor that are not an exchange and not a versioned pool of
// another protocol (the early radar). Traded protocols are never ranked here;
// the dashboard shows them apart, at the market's own values.

/** One protocol record: exactly the ten fields the sealed snapshot carries. */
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

/** The model's constants, stated in full on the dashboard. */
export interface RadarModel {
  momentum_weight: number;
  momentum_floor_pct: number;
  momentum_cap_pct: number;
  momentum_min: number;
  momentum_max: number;
  record_floor: number;
  record_range: number;
  record_days: number;
  unknown_age_days: number;
  reach_per_chain: number;
  reach_max_chains: number;
  peer_min_samples: number;
}

export const MODEL: RadarModel = {
  momentum_weight: 0.55,
  momentum_floor_pct: -60,
  momentum_cap_pct: 150,
  momentum_min: 0.55,
  momentum_max: 1.9,
  record_floor: 0.72,
  record_range: 0.28,
  record_days: 1460,
  unknown_age_days: 270,
  reach_per_chain: 0.015,
  reach_max_chains: 12,
  peer_min_samples: 3,
};

export const MODEL_VERSION = 'peer-multiple-1';

/** Pre-token protocols below the watchlist floor the early radar adds, by TVL. */
export const EARLY_ROWS = 180;

/** Traded protocols the dashboard's live strip carries, by market cap. */
export const LIVE_ROWS = 24;

/** Why a snapshot cannot be scored. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const bySlugOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Whole days from listed_at to as_of, clamped at zero; null when either is unusable. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The peer multiples the snapshot itself implies: for every category with at
 * least `peer_min_samples` traded protocols, the median market-cap / TVL ratio
 * of those protocols; every other category falls back to the global median.
 */
export function peerMultiples(snapshot: Snapshot, model: RadarModel = MODEL): { byCategory: Map<string, number>; global: number } {
  const ratiosByCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0) {
      const ratio = p.mcap_usd / p.tvl_usd;
      all.push(ratio);
      if (p.category !== null) {
        const list = ratiosByCategory.get(p.category) ?? [];
        list.push(ratio);
        ratiosByCategory.set(p.category, list);
      }
    }
  }
  const global = all.length > 0 ? median(all) : 0.2;
  const byCategory = new Map<string, number>();
  for (const [category, ratios] of ratiosByCategory) {
    if (ratios.length >= model.peer_min_samples) byCategory.set(category, median(ratios));
  }
  return { byCategory, global };
}

/** The multiple one protocol is valued at: its category's, or the global fallback. */
export function peerMultipleFor(p: SnapshotProtocol, peers: { byCategory: Map<string, number>; global: number }): number {
  if (p.category !== null) {
    const own = peers.byCategory.get(p.category);
    if (own !== undefined) return own;
  }
  return peers.global;
}

/** The four factors and the implied value one protocol gets under the model. */
export interface Scored {
  implied: number;
  peer_multiple: number;
  momentum_factor: number;
  record_factor: number;
  reach_factor: number;
  age_days: number | null;
}

export function scoreProtocol(p: SnapshotProtocol, asOf: string, peers: { byCategory: Map<string, number>; global: number }, model: RadarModel = MODEL): Scored {
  const age = ageDays(asOf, p.listed_at);
  const multiple = peerMultipleFor(p, peers);
  const change = typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : 0;
  const clamped = Math.min(model.momentum_cap_pct, Math.max(model.momentum_floor_pct, change));
  const momentum = Math.min(model.momentum_max, Math.max(model.momentum_min, 1 + (clamped / 100) * model.momentum_weight));
  const ageForModel = age ?? model.unknown_age_days;
  const record = model.record_floor + (Math.min(Math.max(ageForModel, 0), model.record_days) / model.record_days) * model.record_range;
  const reach = 1 + model.reach_per_chain * Math.min(Math.max(p.chains.length - 1, 0), model.reach_max_chains);
  const implied = Math.min(100_000_000_000_000, Math.max(1, Math.round(p.tvl_usd * multiple * momentum * record * reach)));
  return { implied, peer_multiple: multiple, momentum_factor: momentum, record_factor: record, reach_factor: reach, age_days: age };
}

/** A name ending in a version marker is a later pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether the protocol's record carries no token: no cap, no Gecko id, no symbol. */
export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether the board may rank it: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return recordsNoToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  implied_value_usd: number;
  model: {
    peer_multiple: number;
    momentum_factor: number;
    record_factor: number;
    reach_factor: number;
  };
  farm_steps: string[];
}

/** The board: watchlist first as the floor, then the early radar, ranked by implied value. */
export function buildBoard(snapshot: Snapshot, model: RadarModel = MODEL): BoardRow[] {
  const peers = peerMultiples(snapshot, model);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || bySlugOrder(a.slug, b.slug))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const watch = new Set(snapshot.watchlist);
  const scored = [...chosen.values()].map((p) => ({ p, s: scoreProtocol(p, snapshot.as_of, peers, model) }));
  scored.sort((a, b) => b.s.implied - a.s.implied || b.p.tvl_usd - a.p.tvl_usd || bySlugOrder(a.p.slug, b.p.slug));
  return scored.map(({ p, s }, i) => ({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    listed_at: p.listed_at,
    age_days: s.age_days,
    on_watchlist: watch.has(p.slug),
    implied_value_usd: s.implied,
    model: {
      peer_multiple: round4(s.peer_multiple),
      momentum_factor: round4(s.momentum_factor),
      record_factor: round4(s.record_factor),
      reach_factor: round4(s.reach_factor),
    },
    farm_steps: farmPlan(p, s.age_days),
  }));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

// ---------------------------------------------------------------- farm plans

/** Gas for one transaction on the protocol's first chain, in dollars. */
function gasUsd(chain: string): number {
  if (chain === 'Ethereum') return 6;
  if (chain === 'Bitcoin') return 4;
  if (chain === 'Solana') return 1;
  return 1;
}

/** The position size the plan works with, scaled to the protocol's TVL. */
function positionUsd(tvl: number): number {
  if (tvl >= 2_000_000_000) return 500;
  if (tvl >= 500_000_000) return 300;
  if (tvl >= 100_000_000) return 200;
  if (tvl >= 25_000_000) return 120;
  return 75;
}

/** Weeks to stay active, from the protocol's age: newer listings need a longer runway. */
function activeWeeks(age: number | null): number {
  if (age === null) return 8;
  if (age < 365) return 10;
  if (age < 730) return 8;
  return 6;
}

/** The core farming action for a category, written for a reader who will do it. */
function coreAction(p: SnapshotProtocol, usd: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('lending') || c.includes('collateral')) return `Lend $${usd} of USDC in ${n}'s main ${chain} market, then borrow about 30% against it and re-lend the borrow, so both sides of the book carry your address`;
  if (c.includes('cdp')) return `Deposit $${usd} of collateral into a ${n} vault on ${chain} and mint about 40% of its value in the protocol's stablecoin, keeping the collateral ratio above 200%`;
  if (c.includes('dex')) return `Add $${usd} split evenly between USDC and ETH to ${n}'s deepest ${chain} pool and leave the LP position untouched between weekly check-ins`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Post $${usd} of USDC as margin on ${n} and trade one small perpetual position a week, hedged spot so the account stays active without directional risk`;
  if (c.includes('bridge')) return `Route $${usd} of USDC to ${chain} through ${n} twice a month and spend the bridged balance in one destination app each time, so the crossings are real usage`;
  if (c.includes('staking') || c.includes('restaking')) return `Stake $${usd} of ETH through ${n} on ${chain}, hold the receipt token in the same wallet, and restake or lend it once so both layers record the position`;
  if (c.includes('yield') || c.includes('farming')) return `Deposit $${usd} of USDC into ${n}'s main ${chain} vault and compound the yield back into the same vault at each weekly visit`;
  if (c.includes('rwa')) return `Buy $${usd} of ${n}'s tokenised treasury or credit asset on ${chain} after its KYC check, and hold it past two distribution dates`;
  if (c.includes('insurance')) return `Buy $${usd} of cover on a large ${chain} protocol through ${n} for a 90-day term and let the policy run to expiry`;
  if (c.includes('payment')) return `Route one real payment of about $${usd} a month through ${n} on ${chain}, paying a second wallet you control so both sides are genuine transfers`;
  if (c.includes('stablecoin')) return `Mint $${usd} of ${n}'s stablecoin against collateral on ${chain}, hold half and lend half in its own market so the wallet both mints and supplies`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${usd} into the largest ${n}-curated vault on ${chain} and keep the vault shares in the wallet for the whole qualifying window`;
  if (c.includes('chain')) return `Bridge $${usd} of USDC to ${n} and use two native apps there in the first week, so the wallet is an early active address on the chain itself`;
  if (c.includes('governance')) return `Hold $${usd} of assets in ${n}'s supported vaults on ${chain} and vote in every governance poll it opens while the position runs`;
  return `Deposit $${usd} of USDC into ${n}'s main product on ${chain} and keep the position open, adding one small top-up in the first month`;
}

/**
 * A six-step farm plan built from the protocol's own record: its first chain
 * sets the gas budget, its TVL the position size, its category the core action
 * and its age the qualifying window. No step names a points programme the
 * snapshot does not record; each says what to do, what it costs and how long.
 */
export function farmPlan(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const gas = gasUsd(chain);
  const usd = positionUsd(p.tvl_usd);
  const weeks = activeWeeks(age);
  const extraChains = p.chains.length > 1 ? ` Repeat the core action once on ${p.chains[1]} with $50 so the wallet is not single-chain.` : '';
  const steps = [
    `Set up one fresh wallet for ${p.name} alone and fund it with $${usd + gas * 6} on ${chain}: about $${gas} a transaction there, so this covers setup plus a month of weekly actions. Cost: the funding amount. Time: 20 minutes.`,
    `${coreAction(p, usd, chain)}. Cost: $${usd} of capital plus about $${gas * 2} of gas. Time: 25 minutes to open, then it sits.`,
    `Return once a week for ${weeks} weeks: one deposit, swap, vote or claim of any size, so the wallet shows a streak rather than a single visit.${extraChains} Cost: about $${gas} of gas a week. Time: 10 minutes a week.`,
    `Keep the core position open for the full ${weeks} weeks; snapshots for points and eligibility are usually taken unannounced, and closing early is the commonest way farms are wasted. Cost: the $${usd} stays deployed. Time: ${weeks} weeks.`,
    `Once a month, read ${p.name}'s own announcements for a points, testnet or governance programme and join only through links the protocol itself publishes; never pay a third party to claim anything. Cost: nothing. Time: 15 minutes a month.`,
    `Keep a simple log of the wallet address, every date, amount and transaction hash; if a token launches, eligibility is checked against exactly this history and the log is your proof. Cost: nothing. Time: 5 minutes a week.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

// ---------------------------------------------------------------- dashboard data

/** A traded protocol for the dashboard's live strip: the market's values, not the model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard renders. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model: RadarModel;
  peer_global: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  rows: BoardRow[];
  live: LiveRow[];
}

export function buildRadar(snapshot: Snapshot, model: RadarModel = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const peers = peerMultiples(snapshot, model);
  const live = snapshot.protocols
    .filter((p) => !recordsNoToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));
  const watch = new Set(snapshot.watchlist);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model,
    peer_global: round4(peers.global),
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !watch.has(r.slug)).length,
    rows: board,
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it has the shape the model scores. */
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
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board fails the gate's shape, or null: coverage, ranks, value order, farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `the board has ${board.length} rows, outside 100..4000`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'every row shares one implied value';
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** The dashboard's dataset as one script: window.RADAR, no fetch, no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
