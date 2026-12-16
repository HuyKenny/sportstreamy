#!/usr/bin/env python3
"""List Allwyn matches (priced 1X2/1-2, prematch) that no SportStreamy match pairs with, and the nearest match in time.

Used to extend src/lib/allwyn-aliases.ts by hand (names are never guessed in code).
    ALLWYN_API_KEY=… ALLWYN_ODDS_URL=… python3 scripts/allwyn-pairing.py [days]
Compares against the kurzovyradar feed (same Tipsport team names, every sport): https://kurzovyradar.cz/api/events.json
"""
import json, os, re, sys, unicodedata, urllib.request
from datetime import datetime, timedelta, timezone

DAYS = int(sys.argv[1]) if len(sys.argv) > 1 else 7
KEY, BASE = os.environ.get('ALLWYN_API_KEY', ''), os.environ.get('ALLWYN_ODDS_URL', '')
if not KEY or not BASE:
    sys.exit('set ALLWYN_API_KEY and ALLWYN_ODDS_URL')
MARKET = {'Fotbal': 'MATCH_RESULT', 'Hokej': 'MATCH_RESULT_NO_OVERTIME', 'Basketbal': 'MONEY_LINE'}


def key(s):
    s = re.sub(r'\sŽ$', ' (ž)', re.sub(r'\s+', ' ', s.strip()))
    s = ''.join(c for c in unicodedata.normalize('NFD', s) if not unicodedata.combining(c)).lower()
    return re.sub(r'[^\w()]+', ' ', s).strip()


def get(url, headers=None):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (compatible; SportStreamy/2.0)', **(headers or {})})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


now = datetime.now(timezone.utc)
iso = lambda d: d.strftime('%Y-%m-%dT%H:%M:%SZ')
al = get(f"{BASE.rstrip('/')}/sazkaEventsDrilldownList?startTimeFrom={iso(now - timedelta(hours=3))}&startTimeTo={iso(now + timedelta(days=DAYS))}",
         {'ocp-apim-subscription-key': KEY})
if al.get('errors') or not isinstance(al['data']['events'], list):
    sys.exit(f"allwyn error: {al.get('errors')}")
src = get('https://kurzovyradar.cz/api/events.json')['events']
aliases = {}
txt = open(os.path.join(os.path.dirname(__file__), '..', 'src', 'lib', 'allwyn-aliases.ts'), encoding='utf-8').read()
for k, v in re.findall(r'^\s+"(.+?)": "(.+?)",\s*$', txt, re.M):
    aliases[key(k)] = key(v)
ours = [(key(e['home']), key(e['away']), e['startAt'], e['home'], e['away']) for e in src if not e.get('started')]
miss = 0
for e in al['data']['events']:
    if e.get('sortCode') != 'MTCH' or e.get('started') or e.get('liveNow'):
        continue
    nodes = {n['levelNumber']: n['name'] for n in e.get('drilldownNodes', [])}
    code = MARKET.get(nodes.get(2, ''))
    if not code or sum(1 for m in e.get('markets', []) if m['groupCode'] == code) != 1:
        continue
    t = {x['side']: x['name'] for x in e.get('teams', [])}
    if 'HOME' not in t or 'AWAY' not in t:
        continue
    h, a = (aliases.get(key(t['HOME']), key(t['HOME'])), aliases.get(key(t['AWAY']), key(t['AWAY'])))
    st = int(datetime.fromisoformat(e['startTime'].replace('Z', '+00:00')).timestamp())
    if any(o[0] == h and o[1] == a and abs(o[2] - st) <= 300 for o in ours):
        continue
    near = sorted((o for o in ours if abs(o[2] - st) <= 300), key=lambda o: o[0] != h and o[1] != a)[:3]
    miss += 1
    print(f"{nodes.get(2)}/{nodes.get(4, '')}: {t['HOME']} - {t['AWAY']}  {e['startTime']}\n    nearest: " + '; '.join(f'{o[3]} - {o[4]}' for o in near))
print(f'# unpaired: {miss}')
