#!/usr/bin/env python3
"""Henter tilgangspakker, roller og tjenester fra Altinns åpne API-er og skriver altinn-data.js.
Bruk: python3 oppdater-data.py   (kjøres i samme mappe som index.html)"""
import json, sys, base64, datetime, urllib.request, concurrent.futures as cf
AM = 'https://platform.altinn.no/accessmanagement/api/v1/meta/info/'
RR = 'https://platform.altinn.no/resourceregistry/api/v1/resource/resourcelist'
VARIANT = 'KOMM'  # API-et krever en organisasjonsform, men svaret er det samme for alle

def get(url, tries=4):
    for _ in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                body = r.read()
                return json.loads(body) if body.strip() else []
        except Exception as e:
            err = e
    print('Feil ved henting:', url, err, file=sys.stderr)
    return None

def nb(t):
    return (t or {}).get('nb') or (t or {}).get('nn') or (t or {}).get('en') or '' if isinstance(t, dict) else (t or '')

print('Henter tilgangspakker …'); export = get(AM + 'accesspackages/export')
print('Henter roller …'); roles = get(AM + 'roles')
print('Henter tjenesteregisteret …'); rlist = get(RR) or []
if not export or not roles:
    sys.exit('Fikk ikke hentet pakker eller roller. Ingen fil er skrevet.')

pk = [(g, a, p) for g in export for a in g['areas'] for p in a['packages']]
with cf.ThreadPoolExecutor(8) as ex:
    print('Henter tjenester per pakke …')
    pres = list(ex.map(lambda t: get(AM + 'accesspackages/package/%s/resources' % t[2]['id']), pk))
    print('Henter pakker per rolle …')
    rpk = list(ex.map(lambda r: get(AM + 'roles/%s/packages?variant=%s' % (r['id'], VARIANT)), roles))

def icon(url):
    # Ikonene (Aksel-ikoner fra NAV, MIT-lisens) bygges inn som data-URI, slik at siden virker uten nett.
    if not url.startswith('https://'):
        return ''
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            svg = r.read()
        if b'<svg' not in svg[:400] or len(svg) > 20000:
            return ''
        return 'data:image/svg+xml;base64,' + base64.b64encode(svg).decode()
    except Exception as e:
        print('Fant ikke ikon:', url, e, file=sys.stderr)
        return ''

R = {}  # tjeneste-id -> [navn, tjenesteeier, type]
for r in rlist:
    R[r['identifier']] = [nb(r.get('title')), nb((r.get('hasCompetentAuthority') or {}).get('name')), r.get('resourceType') or '']
areas, packages = [], []
for (g, a, p), res in zip(pk, pres):
    key = g['name'] + '|' + a['name']
    if key not in [x['k'] for x in areas]:
        areas.append({'k': key, 'group': g['name'], 'gtype': g.get('type') or '', 'name': a['name'], 'desc': a.get('description') or '',
                      'iconUrl': a.get('iconUrl') or ''})
    ids = []
    for s in res or []:
        rid = s.get('refId') or s.get('id')
        ids.append(rid)
        if rid not in R:
            R[rid] = [s.get('name') or rid, (s.get('provider') or {}).get('name') or '', (s.get('type') or {}).get('name') or '']
    packages.append({'id': p['id'], 'urn': p['urn'], 'name': p['name'], 'desc': p.get('description') or '',
                     'area': key, 'deleg': bool(p.get('isDelegable')), 'assign': bool(p.get('isAssignable')), 'res': ids})
print('Henter ikoner …')
with cf.ThreadPoolExecutor(8) as ex:
    for ar, ic in zip(areas, ex.map(lambda x: icon(x['iconUrl']), areas)):
        ar['icon'] = ic
outroles = []
for r, ps in zip(roles, rpk):
    outroles.append({'id': r['id'], 'name': r['name'], 'code': r.get('code') or '', 'urn': r.get('urn') or '',
                     'desc': r.get('description') or '', 'legacy': r.get('legacyRoleCode') or '',
                     'provider': (r.get('provider') or {}).get('name') or '', 'pk': [x['urn'] for x in (ps or []) if x.get('urn')]})
data = {'fetched': datetime.date.today().isoformat(), 'variant': VARIANT, 'areas': areas,
        'packages': packages, 'roles': outroles, 'resources': R}
with open('altinn-data.js', 'w', encoding='utf-8') as f:
    f.write('window.ALTINN_DATA=' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';\n')
print('Skrev altinn-data.js: %d pakker, %d roller, %d tjenester.' % (len(packages), len(outroles), len(R)))
