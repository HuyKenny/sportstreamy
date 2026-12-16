/** Implied probabilities from decimal odds, normalised to 100 % (the bookmaker's margin is removed). */
export function impliedProb(odds: (number | null)[]): number[] {
  const inv = odds.map((x) => (x ? 1 / x : 0));
  const s = inv.reduce((a, b) => a + b, 0);
  return inv.map((x) => Math.round((x / s) * 100));
}

/** Payout rate of a 1X2 (or 1/2) market in percent: 100 / sum of 1/odds. Higher = the bookmaker keeps less (lower margin). */
export function payback(odds: (number | null)[]): number {
  const s = odds.reduce<number>((a, x) => a + (x ? 1 / x : 0), 0);
  return s > 0 ? 100 / s : 0;
}

/** Allwyn against Tipsport on the same matches: whose whole market pays out more (differences under 0.05 points count as equal). */
export function compareAllwyn(items: { o?: { t: (number | null)[]; a?: (number | null)[] } }[]): { n: number; higher: number; same: number; lower: number } {
  const r = { n: 0, higher: 0, same: 0, lower: 0 };
  for (const m of items) {
    if (!m.o?.a || !m.o.t) continue;
    const d = payback(m.o.a) - payback(m.o.t);
    r.n++;
    if (d > 0.05) r.higher++; else if (d < -0.05) r.lower++; else r.same++;
  }
  return r;
}
