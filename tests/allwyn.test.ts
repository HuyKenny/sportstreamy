import { describe, expect, it, vi, afterEach } from 'vitest';
import { toPrice, joinAllwyn, fetchAllwyn } from '../src/lib/allwyn';
import type { Match } from '../src/lib/types';

// Synthetic events in the shape of Allwyn's sazkaEventsDrilldownList (invented teams and prices, real field names).
const node = (levelNumber: number, name: string) => ({ levelNumber, name });
const out = (subType: string, decimal: number, extra: object = {}) => ({ subType, active: true, status: 'ACTIVE', prices: [{ decimal }], ...extra });
const mk = (groupCode: string, outcomes: object[], extra: object = {}) => ({ groupCode, active: true, status: 'ACTIVE', outcomes, ...extra });
const ev = (over: Record<string, unknown> = {}) => ({
  id: '1', sortCode: 'MTCH', status: 'ACTIVE', started: false, liveNow: false, startTime: '2026-12-18T19:30:00Z',
  drilldownNodes: [node(1, 'Sporty'), node(2, 'Fotbal'), node(3, 'Německo'), node(4, 'Německo 1.liga')],
  teams: [{ name: 'Bayern Munich', side: 'HOME' }, { name: 'Werder Bremen', side: 'AWAY' }],
  markets: [mk('MATCH_RESULT', [out('A', 7.75), out('H', 1.29), out('D', 6.5)])], ...over,
});
const match = (over: Partial<Match> = {}): Match => ({
  id: 5, h: 'Bayern München', a: 'Bremen', sp: 16, lg: 'Bundesliga', lid: 1, st: Date.parse('2026-12-18T19:30:00Z'), stream: false, path: '', live: false,
  o: { t: [1.3, 6.4, 7.5] }, ...over,
});

describe('toPrice', () => {
  it('reads football 1X2 by side, not by array order', () => {
    expect(toPrice(ev())).toMatchObject({ home: 'Bayern Munich', away: 'Werder Bremen', odds: [1.29, 6.5, 7.75] });
  });
  it('basketball has no draw; hockey uses the 60-minute market', () => {
    const b = toPrice(ev({ drilldownNodes: [node(1, 'Sporty'), node(2, 'Basketbal')], markets: [mk('MONEY_LINE', [out('A', 2.1), out('H', 1.7)])] }));
    expect(b?.odds).toEqual([1.7, null, 2.1]);
    const h = toPrice(ev({ drilldownNodes: [node(1, 'Sporty'), node(2, 'Hokej')], markets: [mk('MONEY_LINE', [out('H', 1.1), out('A', 9)]), mk('MATCH_RESULT_NO_OVERTIME', [out('H', 1.8), out('D', 4.2), out('A', 3.5)])] }));
    expect(h?.odds).toEqual([1.8, 4.2, 3.5]);
  });
  it('gives nothing when it cannot be sure', () => {
    expect(toPrice(ev({ liveNow: true }))).toBeNull();
    expect(toPrice(ev({ status: 'SUSPENDED' }))).toBeNull();
    expect(toPrice(ev({ drilldownNodes: [node(2, 'eSport')] }))).toBeNull();
    expect(toPrice(ev({ teams: [{ name: 'A', side: 'HOME' }] }))).toBeNull();
    expect(toPrice(ev({ markets: [] }))).toBeNull();
    expect(toPrice(ev({ markets: [mk('MATCH_RESULT', [out('A', 7.75), out('H', 1.29)])] }))).toBeNull(); // draw hidden
    expect(toPrice(ev({ markets: [mk('MATCH_RESULT', [out('A', 7.75), out('H', 1.0), out('D', 6.5)])] }))).toBeNull();
    expect(toPrice(ev({ markets: [mk('MATCH_RESULT', [out('A', 7.75), out('H', 1.3, { status: 'SUSPENDED' }), out('D', 6.5)])] }))).toBeNull();
  });
});

describe('joinAllwyn', () => {
  it('joins by aliased team names and kick-off, leaving Tipsport and Chance prices alone', () => {
    const m = match({ o: { t: [1.3, 6.4, 7.5], c: [1.3, 6.4, 7.5] } });
    expect(joinAllwyn([m], [ev()])).toBe(1);
    expect(m.o).toEqual({ t: [1.3, 6.4, 7.5], c: [1.3, 6.4, 7.5], a: [1.29, 6.5, 7.75] });
  });
  it('allows a few minutes of kick-off difference, not more', () => {
    const near = match({ st: Date.parse('2026-12-18T19:34:00Z') });
    const far = match({ st: Date.parse('2026-12-18T20:30:00Z') });
    expect(joinAllwyn([near, far], [ev()])).toBe(1);
    expect(near.o!.a).toBeDefined();
    expect(far.o!.a).toBeUndefined();
  });
  it('does not guess: unknown names, two candidates, or a draw on one side only', () => {
    const unknown = match({ h: 'Neznámý tým' });
    const twin = match();
    const draw = match({ o: { t: [1.3, null, 7.5] } });
    expect(joinAllwyn([unknown, draw], [ev()])).toBe(0);
    expect(joinAllwyn([twin], [ev(), ev({ id: '2' })])).toBe(0);
    expect(twin.o!.a).toBeUndefined();
  });
  it('never adds a match and skips matches without odds or a second side', () => {
    const items = [match({ o: undefined }), match({ a: '' })];
    expect(joinAllwyn(items, [ev()])).toBe(0);
    expect(items).toHaveLength(2);
  });
});

describe('fetchAllwyn', () => {
  afterEach(() => vi.unstubAllGlobals());
  const body = (o: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(o), { status }));
  it('sends the key and a UTC window; a 200 with errors or a null list is a failure, an empty window is not', async () => {
    const f = body({ data: { events: [{ id: 1 }] }, errors: null });
    vi.stubGlobal('fetch', f);
    expect(await fetchAllwyn('https://gw/x/', 'KEY', 7, Date.parse('2026-12-16T12:00:00Z'))).toEqual([{ id: 1 }]);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://gw/x/sazkaEventsDrilldownList?startTimeFrom=2026-12-16T09:00:00Z&startTimeTo=2026-12-23T09:00:00Z');
    expect((init.headers as Record<string, string>)['ocp-apim-subscription-key']).toBe('KEY');
    vi.stubGlobal('fetch', body({ data: { events: null }, errors: [{ message: 'mandatory field' }] }));
    await expect(fetchAllwyn('https://gw', 'K', 7)).rejects.toThrow(/mandatory field/);
    vi.stubGlobal('fetch', body({ data: { events: null }, errors: null }));
    await expect(fetchAllwyn('https://gw', 'K', 7)).rejects.toThrow(/unexpected body/);
    vi.stubGlobal('fetch', body({}, 401));
    await expect(fetchAllwyn('https://gw', 'K', 7)).rejects.toThrow(/401/);
    await expect(fetchAllwyn('', 'K', 7)).rejects.toThrow(/missing credentials/);
    vi.stubGlobal('fetch', body({ data: { events: [] }, errors: null }));
    expect(await fetchAllwyn('https://gw', 'K', 7)).toEqual([]);
  });
});

import { payback, compareAllwyn } from '../src/lib/odds';
import { goPath } from '../src/lib/url';
import { topicPage } from '../src/lib/book-topics';
import { BOOK_BY_SLUG } from '../src/lib/books';

describe('joinAllwyn stats', () => {
  it('reports how many Allwyn prices there were, so unpaired = prices - joined', () => {
    const st = { prices: 0 };
    const m = match();
    const n = joinAllwyn([m], [ev(), ev({ id: '9', teams: [{ name: 'Nikdo', side: 'HOME' }, { name: 'Nic', side: 'AWAY' }] })], st);
    expect([n, st.prices]).toEqual([1, 2]);
  });
});

describe('payback and compareAllwyn', () => {
  it('payout rate of a market and the higher/same/lower count against Tipsport', () => {
    expect(payback([2, 2])).toBeCloseTo(100);
    expect(payback([1.9, null, 1.9])).toBeCloseTo(95);
    const mk = (t: number[], a?: number[]) => ({ o: { t: t as [number, number, number], ...(a ? { a: a as [number, number, number] } : {}) } });
    const r = compareAllwyn([mk([2, 3.5, 3.5], [2.1, 3.5, 3.5]), mk([2, 3.5, 3.5], [2, 3.5, 3.5]), mk([2, 3.5, 3.5], [1.9, 3.4, 3.4]), mk([2, 3.5, 3.5])]);
    expect(r).toEqual({ n: 3, higher: 1, same: 1, lower: 1 });
  });
});

describe('Allwyn links and pages', () => {
  it('goPath can point at the Allwyn partner redirect', () => {
    expect(goPath({ id: 7 } as Match, 'odds', 'sazka')).toBe('/go/sazka/?m=7&p=odds');
  });
  it('Allwyn has its own odds topic page that says the odds are only for part of the matches', () => {
    const b = BOOK_BY_SLUG.get('sazka')!;
    expect(b.topics).toContain('kurzy');
    const pg = topicPage(b, 'kurzy');
    expect(pg.h1).toContain('Allwyn');
    expect(JSON.stringify(pg)).toMatch(/u vybraných|u části zápasů/);
    expect(JSON.stringify(pg)).not.toMatch(/stejné platformě/); // that sentence is about Tipsport and Chance
  });
});
