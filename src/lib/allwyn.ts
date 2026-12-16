import type { Match } from './types';
import { ALLWYN_ALIASES } from './allwyn-aliases';

/**
 * Allwyn (Sazka) odds from its OpenBet "orchestrations" API: one call with a start-time window, one subscription-key header.
 * They are joined to the Tipsport matches already in the snapshot by both team names (after aliases) and kick-off, never the other
 * way round: Allwyn adds a price to a match we show, it never adds a match. Anything unclear (no unique partner, two main markets,
 * a missing side) gives no Allwyn price, because a wrong price in a comparison is worse than a missing one.
 */
const UA = 'Mozilla/5.0 (compatible; SportStreamy/2.0; +https://sportstreamy.cz)';
const KICKOFF_TOLERANCE_MS = 5 * 60_000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;
export type Triple = [number, number | null, number];

export const key = (s: string) =>
  s.trim().replace(/\s+/g, ' ').replace(/\sŽ$/, ' (ž)').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}()]+/gu, ' ').trim();

const ALIAS = new Map(Object.entries(ALLWYN_ALIASES).map(([k, v]) => [key(k), key(v)]));
const nameKey = (s: string) => ALIAS.get(key(s)) ?? key(s);

const isoZ = (ms: number) => `${new Date(ms).toISOString().slice(0, 19)}Z`;

export async function fetchAllwyn(base: string, apiKey: string, days: number, now = Date.now()): Promise<Raw[]> {
  if (!base || !apiKey) throw new Error('allwyn: missing credentials');
  const from = now - 3 * 3600_000;
  const url = `${base.replace(/\/+$/, '')}/sazkaEventsDrilldownList?startTimeFrom=${isoZ(from)}&startTimeTo=${isoZ(from + days * 86_400_000)}`;
  const res = await fetch(url, { headers: { 'ocp-apim-subscription-key': apiKey, Accept: 'application/json', 'User-Agent': UA } });
  if (!res.ok) throw new Error(`allwyn events ${res.status}`);
  const j = (await res.json()) as { data?: { events?: Raw[] | null }; errors?: { message?: string }[] | null };
  if (j.errors?.length) throw new Error(`allwyn events: ${String(j.errors[0]?.message ?? 'error').slice(0, 160)}`); // HTTP 200 with errors is a failure
  if (!Array.isArray(j.data?.events)) throw new Error('allwyn events: unexpected body');
  return j.data.events;
}

/** Result market per sport: football 90 min, hockey 60 min (both with a draw), basketball money line (no draw). */
const MARKET: Record<string, { code: string; sides: string[] }> = {
  Fotbal: { code: 'MATCH_RESULT', sides: ['H', 'D', 'A'] },
  Hokej: { code: 'MATCH_RESULT_NO_OVERTIME', sides: ['H', 'D', 'A'] },
  Basketbal: { code: 'MONEY_LINE', sides: ['H', 'A'] },
};

export interface AllwynPrice { home: string; away: string; start: number; odds: Triple }

/** Prematch head-to-head with a complete result market, or null. */
export function toPrice(raw: Raw): AllwynPrice | null {
  if (!raw?.id || raw.sortCode !== 'MTCH' || raw.status !== 'ACTIVE' || raw.active === false || raw.started || raw.liveNow) return null;
  const sport = ((raw.drilldownNodes ?? []) as { levelNumber?: number; name?: string }[]).find((n) => n.levelNumber === 2)?.name ?? '';
  const spec = MARKET[sport];
  if (!spec) return null;
  const teams = new Map(((raw.teams ?? []) as { side?: string; name?: string }[]).map((t) => [t.side, String(t.name ?? '').trim()]));
  const home = teams.get('HOME');
  const away = teams.get('AWAY');
  const start = Date.parse(String(raw.startTime ?? ''));
  if (!home || !away || !Number.isFinite(start)) return null;
  const markets = ((raw.markets ?? []) as Raw[]).filter((m) => m.groupCode === spec.code);
  if (markets.length !== 1) return null;
  const mk = markets[0]!;
  const outs = (mk.outcomes ?? []) as Raw[];
  if (mk.active === false || mk.status !== 'ACTIVE' || outs.length !== spec.sides.length) return null;
  const odds: number[] = [];
  for (const side of spec.sides) {
    const f = outs.filter((o) => o.subType === side);
    const d = Number(f[0]?.prices?.[0]?.decimal);
    if (f.length !== 1 || f[0]!.active === false || f[0]!.status !== 'ACTIVE' || !Number.isFinite(d) || d <= 1) return null;
    odds.push(d);
  }
  return { home, away, start, odds: (odds.length === 2 ? [odds[0]!, null, odds[1]!] : odds) as Triple };
}

/**
 * Put Allwyn's price on every match that has exactly one Allwyn partner (same two teams after aliases, kick-off within 5 minutes,
 * and the same kind of market: a match with a draw price on one side only is left alone). Returns how many got a price.
 */
export function joinAllwyn(items: Match[], events: Raw[], stats?: { prices: number }): number {
  const prices = events.map(toPrice).filter((p): p is AllwynPrice => !!p);
  if (stats) stats.prices = prices.length;
  const by = new Map<string, AllwynPrice[]>();
  for (const p of prices) {
    const k = `${nameKey(p.home)}|${nameKey(p.away)}`;
    by.set(k, [...(by.get(k) ?? []), p]);
  }
  let n = 0;
  for (const m of items) {
    if (!m.a || !m.o) continue;
    const near = (by.get(`${key(m.h)}|${key(m.a)}`) ?? []).filter((p) => Math.abs(p.start - m.st) <= KICKOFF_TOLERANCE_MS);
    if (near.length !== 1) continue; // none, or ambiguous
    const p = near[0]!;
    if ((p.odds[1] === null) !== (m.o.t[1] === null)) continue;
    m.o.a = p.odds;
    n++;
  }
  return n;
}
