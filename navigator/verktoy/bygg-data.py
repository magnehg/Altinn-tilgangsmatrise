#!/usr/bin/env python3
"""Bygger datafilene til Navigatøren (navigator/data/*.json).

Bruk:
  python3 verktoy/bygg-data.py
      Henter alt på nytt fra Altinns åpne API-er (platform.altinn.no): tilgangspakker,
      roller, pakker per rolle, tjenester per pakke, tjenesteregisteret, ikoner og
      policy-regler for hver tjeneste (10 tråder).
  python3 verktoy/bygg-data.py --fra-mappe <mappe> --altinn-data <altinn-data.js>
      Bygger fra lagrede filer. Mappen skal inneholde rules.json
      ({tjeneste-id: {"accesspackage:<slug>": [handlinger], "rolecode:<KODE>": [...]}}),
      resourceregistry_api_v1_resource_resourcelist (tjenesteregisteret) og eventuelt
      extra.json ({"res": {pakke-uuid: [tjenester fra pakke-API-et]}}).

Om dataene:
  - pakke → tjeneste er unionen av pakke-API-et (altinn-data.js) og policy-reglene. Noen få
    tjenester nevner en pakke bare i policyen (nøkkel på URN-form, f.eks.
    accesspackage:urn:altinn:accesspackage:<slug>); de tas med fordi reglen faktisk gir tilgang.
  - Mangler eiernavnet i kildene, slås eieren opp via hasCompetentAuthority: først orgkode, så
    orgnr når bare ett eiernavn bruker nummeret.

  - Pakkene deles ikke inn i offentlig og privat sektor: alle virksomheter ser alle tilgangspakker, slik Altinn gjør.
    Det eneste skillet er Altinns eget: om fullmaktsområdet gjelder for person eller organisasjon (gruppetype).
  - Enkelttilganger: feltet enkeltvis på hver tjeneste er delegable fra tjenesteregisteret (for tjenester uten
    registerpost: pakke-API-posten). Slike tjenester kan delegeres enkeltvis (enkeltrettighet), i tillegg til via
    tilgangspakker. Feltet synlig er visible fra tjenesteregisteret (null uten registerpost). Altinn avgjør hva den
    enkelte faktisk får delegert; feltet sier bare hva tjenesteeieren har registrert.
  - data/tjenester-detaljer.json: {tjeneste-id: {kilde, felt (alle felt, bokmål der feltet er flerspråklig, tomme
    utelatt), detaljer (ordnet feltliste med norske etiketter for tjenestepanelet), raa (posten slik den kom fra
    tjenesteregisteret eller pakke-API-et), regler (alle subjekter i policyen med handlinger)}}.

  - data/kart.json: plasseringene i Datakart-visningen (tema per tjeneste, fast plass i et sekskantgitter, temafelt,
    tjenesteeiere, pakker og roller), regnet ut i kartlayout.py. Ingen numpy; tar 10–20 sekunder.
  - Utfasede tjenester og roller tas ikke med: tjenester som er migrert fra den gamle plattformen (ressurstypen
    MigratedApp, migrert korrespondanse eller merket som migrert i tittelen), roller med den gamle plattformen som
    kilde, og ukjente rollekoder som bare finnes på grunn av slike tjenester. Referanser til de gamle tjenestekodene
    fjernes fra tjenesteregisterpostene, og regler for de utfasede rollene fra reglene.
  - data/fjernede.json: {"roller": [...], "tjenester": [...]}, id-ene som er tatt ut. Egne roller bruker lista til å
    fjerne slike valg stille fra eldre lagrede roller og pakker (de vises ikke som «finnes ikke lenger»).

Valgfritt: --ut <mappe> (standard: data/ ved siden av verktoy/), --lagre-kilder <mappe>
(lagrer rådata ved henting, slik at bygget kan gjentas med --fra-mappe).
Kun standardbiblioteket, Python 3.10+.
"""
import argparse
import base64
import concurrent.futures as cf
import datetime
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True  # ingen __pycache__ i verktoy/
from kartlayout import lag_kart, B64  # noqa: E402  (plasseringene i Datakart, samme mappe)

AM = 'https://platform.altinn.no/accessmanagement/api/v1/meta/info/'
RR = 'https://platform.altinn.no/resourceregistry/api/v1/resource/'
VARIANT = 'KOMM'  # API-et krever en organisasjonsform, men svaret er det samme for alle
KILDER = [
    AM + 'accesspackages/export',
    AM + 'roles',
    AM + 'roles/{id}/packages?variant=' + VARIANT,
    AM + 'accesspackages/package/{id}/resources',
    RR + 'resourcelist',
    RR + '{id}/policy/rules',
]
HANDLINGER = {
    'read': 'Les', 'write': 'Skriv', 'sign': 'Signer', 'subscribe': 'Abonner', 'delete': 'Slett',
    'instantiate': 'Opprett', 'access': 'Tilgang', 'confirm': 'Bekreft', 'complete': 'Fullfør',
    'reject': 'Avvis', 'pay': 'Betal', 'archiveread': 'Arkiv les', 'archivedelete': 'Arkiv slett',
    'scopeaccess': 'Scope-tilgang', 'consent': 'Samtykke', 'requestconsent': 'Be om samtykke',
    'publish': 'Publiser', 'submit': 'Send inn', 'update': 'Oppdater', 'download': 'Last ned',
    'usersign': 'Brukersignering', 'restrictedfileread': 'Les begrenset fil',
    'restrictedfilewrite': 'Skriv begrenset fil',
}
GRUPPETYPE = {'Organisasjon': 'Organisasjon', 'Person': 'Person'}
KILDEBESKRIVELSER = [
    (KILDER[0], 'Alle fullmaktsområder og tilgangspakker (navn, beskrivelse, gruppe, ikon, kan delegeres/tildeles).'),
    (KILDER[1], 'Alle roller med kode, eldre rollekode (legacy), beskrivelse og kilde (provider).'),
    (KILDER[2], 'Hvilke tilgangspakker hver rolle gir (varianten KOMM; svaret var likt for alle varianter vi testet).'),
    (KILDER[3], 'Tjenestene hver tilgangspakke er knyttet til i pakke-API-et.'),
    (KILDER[4], 'Tjenesteregisterets ressursliste: alle felt om hver tjeneste (tittel, beskrivelse, eier, type, status, referanser, kontaktpunkter …).'),
    (KILDER[5], 'Policy-reglene per tjeneste: hvilke subjekter (pakker, roller, org, partytype, tilgangslister …) som får hvilke handlinger.'),
]

# Norske etiketter for tjenesteregisterets koder.
RESSURSTYPE = {
    'AltinnApp': 'Altinn 3-app', 'GenericAccessResource': 'Generisk tilgangsressurs',
    'MaskinportenSchema': 'Maskinporten-skjema', 'Consent': 'Samtykke',
    'CorrespondenceService': 'Korrespondanse', 'Systemresource': 'Systemressurs', 'BrokerService': 'Formidlingstjeneste',
    'Default': 'Standard',
}
STATUS = {
    'Completed': 'Ferdig', 'Active': 'Aktiv', 'UnderDevelopment': 'Under utvikling', 'Deprecated': 'Utfaset',
    'Withdrawn': 'Trukket tilbake', 'Discontinued': 'Avviklet',
}
PARTSTYPE = {
    'PrivatePerson': 'Privatperson', 'LegalEntityEnterprise': 'Virksomhet', 'Company': 'Selskap (underenhet)',
    'BankruptcyEstate': 'Konkursbo', 'SelfRegisteredUser': 'Selvregistrert bruker',
}
TILGANGSLISTE = {'Disabled': 'Av', 'Enabled': 'På'}
REFERANSETYPE = {
    'ApplicationId': 'App-id', 'MaskinportenScope': 'Maskinporten-scope',
    'Uri': 'URI', 'DelegationSchemeId': 'Delegeringsskjema-id', 'Default': 'Standard',
}
REFERANSEKILDE = {'Altinn3': 'Altinn 3', 'ExternalPlatform': 'Ekstern plattform', 'Default': 'Standard'}
# Utfasede tjenester og roller tas ikke med (se utfaset() i bygg()): roller med denne kilden (provider), og
# referanser i tjenesteregisteret med denne kilden eller disse typene (kodene fra den gamle plattformen).
UTFASET_ROLLEKILDE = 'Altinn 2'
UTFASET_REFERANSEKILDE = 'Altinn2'
UTFASEDE_REFERANSETYPER = ('ServiceCode', 'ServiceEditionCode', 'ServiceEditionVersion')
SUBJEKTTYPE = {
    'org': 'Tjenesteeier (orgkode)', 'partytype': 'Partstype', 'access-list': 'Tilgangsliste',
    'delegation': 'Delegering', 'identifier-no': 'Fødselsnummer', 'organizationnumber': 'Organisasjonsnummer',
    'partyid': 'Part-id', 'accesspackage': 'Tilgangspakke', 'rolecode': 'Rolle',
}
MANEDER = ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november',
           'desember']
# Rekkefølgen i tjenestepanelet (Tillegg 2 B). Felt som ikke står her, kommer etter, under «Øvrige felt».
FELTREKKEFOLGE = [
    ('title', 'Tittel'), ('identifier', 'Id'), ('description', 'Beskrivelse'), ('rightDescription', 'Hva tilgangen gir'),
    ('hasCompetentAuthority', 'Tjenesteeier'), ('resourceType', 'Type'), ('status', 'Status'),
    ('availableForType', 'Gjelder for'), ('delegable', 'Kan delegeres enkeltvis'), ('visible', 'Synlig i Altinn'),
    ('accessListMode', 'Tilgangsliste-modus'), ('selfIdentifiedUserEnabled', 'Selvidentifiserte brukere'),
    ('enterpriseUserEnabled', 'Virksomhetsbrukere'), ('isOneTimeConsent', 'Engangssamtykke'), ('homepage', 'Nettside'),
    ('resourceReferences', 'Referanser'), ('contactPoints', 'Kontaktpunkter'), ('keywords', 'Nøkkelord'),
    ('isPartOf', 'Del av'), ('version', 'Versjon'), ('versionId', 'Versjons-id'), ('createdAt', 'Opprettet'),
    ('updatedAt', 'Oppdatert'), ('consentTemplate', 'Samtykkemal'), ('consentText', 'Samtykketekst'),
    ('consentMetadata', 'Samtykkemetadata'),
]
OVRIGE_ETIKETTER = {
    'authorizationReference': 'Autorisasjonsreferanse', 'spatial': 'Geografisk dekning', 'produces': 'Produserer',
    'thematicAreas': 'Tematiske områder',
}
UA = {'User-Agent': 'datanavigator-bygg/1.0', 'Accept': 'application/json'}


# ---------- hjelpere ----------
def slug(t):
    t = (t or '').lower().replace('æ', 'ae').replace('ø', 'o').replace('å', 'a')
    t = re.sub(r'[^a-z0-9]+', '-', t).strip('-')
    return t or 'ukjent'


def sorteringsnokkel(t):
    """Norsk alfabetisk rekkefølge (æ, ø, å etter z)."""
    return (t or '').lower().translate(str.maketrans({'æ': '{', 'ø': '|', 'å': '}'}))


def nb(t):
    if isinstance(t, dict):
        return t.get('nb') or t.get('nn') or t.get('en') or ''
    return t or ''


def kort(t, maks=400):
    t = re.sub(r'\s+', ' ', t or '').strip()
    if len(t) <= maks:
        return t
    kutt = t[:maks].rsplit(' ', 1)[0].rstrip(' ,.;:')
    return kutt + ' …'


def tom(v):
    return v is None or v == '' or v == [] or v == {} or (isinstance(v, str) and not v.strip())


def flat_nb(v):
    """Rekursivt: språkobjekter ({nb, nn, en …}) blir bokmålsverdien; tomme felt utelates."""
    if isinstance(v, dict):
        if v and set(v) <= {'nb', 'nn', 'en', 'se', 'nb-no', 'nn-no', 'en-gb', 'en-us'}:
            return nb(v) or next((x for x in v.values() if x), '')
        ut = {}
        for k, x in v.items():
            x = flat_nb(x)
            if not tom(x):
                ut[k] = x
        return ut
    if isinstance(v, list):
        return [y for y in (flat_nb(x) for x in v) if not tom(y)]
    return v


def norsk_dato(iso):
    m = re.match(r'^(\d{4})-(\d{2})-(\d{2})', iso or '')
    if not m:
        return iso or ''
    return '%d. %s %s' % (int(m.group(3)), MANEDER[int(m.group(2)) - 1], m.group(1))


def html_til_tekst(h):
    import html as _html
    h = re.sub(r'(?i)<\s*(br|/p|/li|/div|/h\d)\s*/?>', '\n', h or '')
    h = re.sub(r'(?i)<\s*li[^>]*>', '• ', h)
    h = _html.unescape(re.sub(r'<[^>]+>', '', h))
    return '\n'.join(x.strip() for x in h.splitlines() if x.strip())


def uten_utfasede_referanser(post):
    """Tjenesteregisterposten uten referanser til utfasede tjenester (resourceReferences, se UTFASEDE_REFERANSETYPER)."""
    refs = post.get('resourceReferences') if isinstance(post, dict) else None
    if not isinstance(refs, list):
        return post
    post = dict(post)
    refs = [r for r in refs if not isinstance(r, dict) or (r.get('referenceSource') != UTFASET_REFERANSEKILDE
                                                           and r.get('referenceType') not in UTFASEDE_REFERANSETYPER)]
    if refs:
        post['resourceReferences'] = refs
    else:
        del post['resourceReferences']
    return post


def ja_nei(b):
    return 'Ja' if b else 'Nei'


def er_lenke(u):
    return isinstance(u, str) and re.match(r'^https?://', u) and 'schemas.altinn.no' not in u


# ---------- henting ----------
def get(url, forsok=4, tidsavbrudd=60):
    feil = None
    for n in range(forsok):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=tidsavbrudd) as r:
                body = r.read()
                return json.loads(body) if body.strip() else []
        except urllib.error.HTTPError as e:
            if e.code in (400, 401, 403, 404):  # nytter ikke å prøve igjen
                return None
            feil = e
        except Exception as e:  # nettverksfeil, tidsavbrudd, ugyldig JSON
            feil = e
        time.sleep(1.5 * (n + 1))
    print('Feil ved henting:', url, feil, file=sys.stderr)
    return None


def hent_ikon(url):
    # Ikonene (Aksel-ikoner fra NAV, MIT-lisens) bygges inn som data-URI.
    if not url or not url.startswith('https://'):
        return ''
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
            svg = r.read()
        if b'<svg' not in svg[:400] or len(svg) > 20000:
            return ''
        return 'data:image/svg+xml;base64,' + base64.b64encode(svg).decode()
    except Exception as e:
        print('Fant ikke ikon:', url, e, file=sys.stderr)
        return ''


def regler_fra_policy(liste):
    """Gjør policy/rules-svaret om til {"<type>:<verdi>": [handlinger]}."""
    m = {}
    for regel in liste or []:
        a = ((regel.get('action') or {}).get('value') or '')
        for s in regel.get('subject') or []:
            k = (s.get('type') or '').split(':')[-1] + ':' + (s.get('value') or '')
            m.setdefault(k, set()).add(a)
    return {k: sorted(v) for k, v in m.items()}


def hent_alt(lagre):
    print('Henter tilgangspakker …')
    export = get(AM + 'accesspackages/export')
    print('Henter roller …')
    roles = get(AM + 'roles')
    print('Henter tjenesteregisteret …')
    rlist = get(RR + 'resourcelist') or []
    if not export or not roles:
        sys.exit('Fikk ikke hentet pakker eller roller. Ingenting er skrevet.')
    pk = [(g, a, p) for g in export for a in g.get('areas') or [] for p in a.get('packages') or []]
    with cf.ThreadPoolExecutor(8) as ex:
        print('Henter tjenester per pakke …')
        pres = list(ex.map(lambda t: get(AM + 'accesspackages/package/%s/resources' % t[2]['id']), pk))
        print('Henter pakker per rolle …')
        rpk = list(ex.map(lambda r: get(AM + 'roles/%s/packages?variant=%s' % (r['id'], VARIANT)), roles))
    R, areas, packages, extra = {}, [], [], {}
    for r in rlist:
        R[r['identifier']] = [nb(r.get('title')), nb((r.get('hasCompetentAuthority') or {}).get('name')), r.get('resourceType') or '']
    sett = set()
    for (g, a, p), res in zip(pk, pres):
        key = g['name'] + '|' + a['name']
        if key not in sett:
            sett.add(key)
            areas.append({'k': key, 'group': g['name'], 'gtype': g.get('type') or '', 'name': a['name'],
                          'desc': a.get('description') or '', 'iconUrl': a.get('iconUrl') or ''})
        ids = []
        for s in res or []:
            rid = s.get('refId') or s.get('id')
            ids.append(rid)
            if rid not in R:
                R[rid] = [s.get('name') or rid, (s.get('provider') or {}).get('name') or '', (s.get('type') or {}).get('name') or '']
        extra[p['id']] = res or []
        packages.append({'id': p['id'], 'urn': p['urn'], 'name': p['name'], 'desc': p.get('description') or '', 'area': key,
                         'deleg': bool(p.get('isDelegable')), 'assign': bool(p.get('isAssignable')), 'res': ids})
    print('Henter ikoner …')
    with cf.ThreadPoolExecutor(8) as ex:
        for ar, ic in zip(areas, ex.map(lambda x: hent_ikon(x['iconUrl']), areas)):
            ar['icon'] = ic
    outroles = [{'id': r['id'], 'name': r['name'], 'code': r.get('code') or '', 'urn': r.get('urn') or '',
                 'desc': r.get('description') or '', 'legacy': r.get('legacyRoleCode') or '',
                 'provider': (r.get('provider') or {}).get('name') or '',
                 'pk': [x['urn'] for x in (ps or []) if x.get('urn')]} for r, ps in zip(roles, rpk)]
    altinn = {'fetched': datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat(), 'areas': areas, 'packages': packages,
              'roles': outroles, 'resources': R}
    print('Henter policy-regler for %d tjenester (10 tråder) …' % len(R))
    rules, mangler = {}, 0
    with cf.ThreadPoolExecutor(10) as ex:
        ids = sorted(R)
        for n, (i, svar) in enumerate(zip(ids, ex.map(
                lambda i: get(RR + urllib.parse.quote(i, safe='') + '/policy/rules', forsok=3), ids))):
            if svar is None:
                mangler += 1
            else:
                rules[i] = regler_fra_policy(svar)
            if n % 500 == 0:
                print('  %d/%d' % (n, len(ids)), flush=True)
    print('Regler hentet for %d tjenester, %d manglet.' % (len(rules), mangler))
    if lagre:
        os.makedirs(lagre, exist_ok=True)
        for navn, innhold in [('rules.json', rules), ('resourceregistry_api_v1_resource_resourcelist', rlist),
                              ('extra.json', {'res': extra})]:
            with open(os.path.join(lagre, navn), 'w', encoding='utf-8') as f:
                json.dump(innhold, f, ensure_ascii=False, separators=(',', ':'))
        with open(os.path.join(lagre, 'altinn-data.js'), 'w', encoding='utf-8') as f:
            f.write('window.ALTINN_DATA=' + json.dumps(altinn, ensure_ascii=False, separators=(',', ':')) + ';\n')
        print('Rådata lagret i', lagre)
    return altinn, rules, rlist, extra


def les_filer(mappe, altinn_fil):
    s = open(altinn_fil, encoding='utf-8').read()
    altinn = json.loads(s[s.index('{'):s.rindex('}') + 1])
    rules = json.load(open(os.path.join(mappe, 'rules.json'), encoding='utf-8'))
    rlist = json.load(open(os.path.join(mappe, 'resourceregistry_api_v1_resource_resourcelist'), encoding='utf-8'))
    ep = os.path.join(mappe, 'extra.json')
    extra = json.load(open(ep, encoding='utf-8')).get('res', {}) if os.path.exists(ep) else {}
    return altinn, rules, rlist, extra


# ---------- tjenestedetaljer (Tillegg 2) ----------
def felt_fra_pakke_api(e):
    """Tjenester som bare finnes i pakke-API-et (ikke i ressurslisten): samme feltnavn som tjenesteregisteret."""
    pv = e.get('provider') or {}
    f = {
        'identifier': e.get('refId') or e.get('id'),
        'title': e.get('name'),
        'description': e.get('description') if (e.get('description') or '').strip() not in ('', '-') else None,
        'rightDescription': e.get('rightDescription'),
        'hasCompetentAuthority': {'name': pv.get('name'), 'organization': pv.get('refId') if re.fullmatch(r'\d{9}', pv.get('refId') or '') else None,
                                  'orgcode': pv.get('code')},
        'resourceType': (e.get('type') or {}).get('name'),
        'delegable': e.get('delegable'),
        'accessListMode': e.get('accessListMode'),
    }
    return flat_nb(f)


def lag_detaljer(felt, regler, eier, eier_id, handlingsnavn):
    """Ordnet feltliste med norske etiketter for tjenestepanelet. Bare felt med verdi."""
    ut = []

    def legg(nokkel, etikett, typ, verdi, tekst=None):
        if tom(verdi) and typ != 'ja-nei':
            return
        x = {'felt': nokkel, 'etikett': etikett, 'type': typ, 'verdi': verdi}
        if tekst is not None:
            x['tekst'] = tekst
        ut.append(x)

    def kode(ordbok, k):
        return {'kode': k, 'tekst': ordbok.get(k, k)}

    for k, etikett in FELTREKKEFOLGE:
        if k not in felt:
            continue
        v = felt[k]
        if k == 'identifier':
            legg(k, etikett, 'id', v)
        elif k == 'hasCompetentAuthority':
            legg(k, etikett, 'eier', {'navn': eier or v.get('name') or '', 'orgnr': v.get('organization') or None,
                                      'kode': v.get('orgcode') or None, 'id': eier_id})
        elif k == 'resourceType':
            legg(k, etikett, 'kode', kode(RESSURSTYPE, v), RESSURSTYPE.get(v, v))
        elif k == 'status':
            legg(k, etikett, 'kode', kode(STATUS, v), STATUS.get(v, v))
        elif k == 'accessListMode':
            legg(k, etikett, 'kode', kode(TILGANGSLISTE, v), TILGANGSLISTE.get(v, v))
        elif k == 'availableForType':
            liste = [kode(PARTSTYPE, x) for x in v]
            legg(k, etikett, 'kodeliste', liste, ', '.join(x['tekst'] for x in liste))
        elif isinstance(v, bool):
            legg(k, etikett, 'ja-nei', v, ja_nei(v))
        elif k == 'homepage':
            legg(k, etikett, 'lenke' if er_lenke(v) else 'tekst', v.strip())
        elif k == 'resourceReferences':
            rader = [[REFERANSEKILDE.get(r.get('referenceSource'), r.get('referenceSource') or ''),
                      REFERANSETYPE.get(r.get('referenceType'), r.get('referenceType') or ''), r.get('reference') or '']
                     for r in v if (r.get('reference') or '').strip()]
            legg(k, etikett, 'tabell', {'kolonner': ['Kilde', 'Type', 'Verdi'], 'rader': rader} if rader else None)
        elif k == 'contactPoints':
            rader = [[c.get('category') or '', c.get('email') or '', c.get('telephone') or '', (c.get('contactPage') or '').strip()]
                     for c in v if any((c.get(x) or '').strip() for x in ('category', 'email', 'telephone', 'contactPage'))]
            legg(k, etikett, 'tabell', {'kolonner': ['Kategori', 'E-post', 'Telefon', 'Kontaktside'], 'rader': rader} if rader else None)
        elif k == 'keywords':
            ord_ = [w.get('word') for w in v if isinstance(w, dict) and w.get('word') and w.get('language', 'nb') in ('nb', '')]
            if not ord_:
                ord_ = [w.get('word') for w in v if isinstance(w, dict) and w.get('word')]
            legg(k, etikett, 'chips', list(dict.fromkeys(ord_)))
        elif k in ('createdAt', 'updatedAt'):
            legg(k, etikett, 'dato', v, norsk_dato(v))
        elif k == 'consentText':
            legg(k, etikett, 'tekst', html_til_tekst(v) if isinstance(v, str) else v)
        elif k == 'consentMetadata':
            rader = [[n, 'Valgfri' if (m or {}).get('optional') else 'Påkrevd'] for n, m in v.items()]
            legg(k, etikett, 'tabell', {'kolonner': ['Felt', 'Påkrevd'], 'rader': rader})
        elif k == 'versionId':
            legg(k, etikett, 'tekst', str(v))
        else:
            legg(k, etikett, 'tekst' if isinstance(v, str) else 'data', v)
    kjente = {k for k, _ in FELTREKKEFOLGE}
    for k in sorted(felt):
        if k in kjente:
            continue
        v = felt[k]
        etikett = OVRIGE_ETIKETTER.get(k, k)
        if k == 'authorizationReference' and isinstance(v, list):
            rader = [[x.get('id') or '', x.get('value') or ''] for x in v if isinstance(x, dict)]
            legg(k, etikett, 'tabell', {'kolonner': ['Type', 'Verdi'], 'rader': rader})
        elif isinstance(v, bool):
            legg(k, etikett, 'ja-nei', v, ja_nei(v))
        else:
            legg(k, etikett, 'tekst' if isinstance(v, str) else 'data', v)
    # Andre subjekter i reglene enn pakker og roller (org:, partytype:, access-list: …)
    rader = []
    for subj, akt in sorted((regler or {}).items()):
        typ, _, verdi = subj.partition(':')
        if typ in ('accesspackage', 'rolecode'):
            continue
        rader.append([SUBJEKTTYPE.get(typ, typ), verdi, ', '.join(handlingsnavn(a) for a in akt)])
    legg('regler', 'Andre subjekter i reglene', 'tabell', {'kolonner': ['Type', 'Verdi', 'Handlinger'], 'rader': rader} if rader else None)
    return ut


# ---------- bygging ----------
def bygg(altinn, rules, rlist, extra):
    advarsler = []
    rl = {r['identifier']: r for r in rlist}
    ekstra = {}  # tjeneste-id -> post fra pakke-API-et (beskrivelse, eier m.m.)
    for liste in extra.values():
        for s in liste or []:
            rid = s.get('refId') or s.get('id')
            if rid:
                ekstra.setdefault(rid, s)

    def utfaset(rid, tittel, typ):
        # Utfasede tjenester (migrert fra den gamle plattformen) tas ikke med i dataene.
        return typ == 'MigratedApp' or 'migratedcorrespondence' in rid or re.search(r'migrert fra altinn ?2', tittel or '', re.I) is not None

    # Områder
    omrader, omr_for_nokkel = [], {}
    brukt = set()
    for a in altinn['areas']:
        oid = slug(a['name'])
        if oid in brukt:
            oid = slug(a['group'] + '-' + a['name'])
        brukt.add(oid)
        omr_for_nokkel[a['k']] = oid
        omrader.append({'id': oid, 'navn': a['name'], 'gruppe': a['group'],
                        'gruppetype': GRUPPETYPE.get(a.get('gtype'), a.get('gtype') or ''),
                        'beskrivelse': a.get('desc') or '', 'ikon': a.get('icon') or '', 'pakker': []})
    omr = {o['id']: o for o in omrader}

    # Pakker
    pakker, pakke_for_urn = [], {}
    for p in altinn['packages']:
        pid = p['urn'].split(':')[-1].lower()
        pakke_for_urn[p['urn']] = pid
        oid = omr_for_nokkel[p['area']]
        omr[oid]['pakker'].append(pid)
        pakker.append({'id': pid, 'urn': p['urn'], 'navn': p['name'], 'beskrivelse': p.get('desc') or '', 'omrade': oid,
                       'kanDelegeres': bool(p.get('deleg')), 'kanTildeles': bool(p.get('assign')),
                       'tjenester': list(dict.fromkeys(p.get('res') or [])), 'roller': []})
    pk = {p['id']: p for p in pakker}

    # Roller
    roller, rolle_for_kode, utfasede_roller = [], {}, set()
    for r in altinn['roles']:
        rid = (r.get('code') or r['id']).lower()
        rp = [pakke_for_urn[u] for u in r.get('pk') or [] if u in pakke_for_urn]
        roller.append({'id': rid, 'urn': r.get('urn') or '', 'navn': r['name'], 'beskrivelse': r.get('desc') or '',
                       'kilde': r.get('provider') or '', 'pakker': rp})
        if r.get('provider') == UTFASET_ROLLEKILDE:
            utfasede_roller.add(rid)
        for k in (r.get('code'), r.get('legacy')):
            if k:
                rolle_for_kode.setdefault(k.lower(), rid)
        for p in rp:
            pk[p]['roller'].append(rid)
    rl_by_id = {r['id']: r for r in roller}

    # Tjenester og eiere
    orgnr_for_navn = {}
    for r in rlist:
        ca = r.get('hasCompetentAuthority') or {}
        if nb(ca.get('name')) and ca.get('organization'):
            orgnr_for_navn.setdefault(nb(ca.get('name')), ca['organization'])
    for s in ekstra.values():
        pv = s.get('provider') or {}
        if pv.get('name') and re.fullmatch(r'\d{9}', pv.get('refId') or ''):
            orgnr_for_navn.setdefault(pv['name'], pv['refId'])
    # Omvendt oppslag for tjenester der eiernavnet mangler i kildene: orgkode først (entydig),
    # deretter orgnr når nøyaktig ett navn bruker det (DIGDIR-nummeret deles f.eks. av to «eiere»).
    navn_for_orgkode, navn_for_orgnr = {}, {}
    for r in rlist:
        ca = r.get('hasCompetentAuthority') or {}
        if nb(ca.get('name')) and ca.get('orgcode'):
            navn_for_orgkode.setdefault(ca['orgcode'].lower(), nb(ca.get('name')).strip())
    for navn, nr in orgnr_for_navn.items():
        navn_for_orgnr.setdefault(nr, set()).add(navn.strip())

    def eier_fra_myndighet(ca):
        kode = (ca.get('orgcode') or '').lower()
        if kode in navn_for_orgkode:
            return navn_for_orgkode[kode]
        kandidater = navn_for_orgnr.get(ca.get('organization') or '') or set()
        return next(iter(kandidater)) if len(kandidater) == 1 else ''
    tjenester, eiere, utfasede_tjenester = {}, {}, set()
    for tid in sorted(altinn['resources']):
        tittel, eier, typ = altinn['resources'][tid]
        r = rl.get(tid) or {}
        e = ekstra.get(tid) or {}
        tittel = tittel or nb(r.get('title')) or e.get('name') or tid
        eier = (eier or nb((r.get('hasCompetentAuthority') or {}).get('name')) or (e.get('provider') or {}).get('name') or '').strip()
        if not eier:
            eier = eier_fra_myndighet(r.get('hasCompetentAuthority') or {})
        typ = typ or r.get('resourceType') or ((e.get('type') or {}).get('name')) or ''
        lenke = r.get('homepage') if er_lenke(r.get('homepage')) else None
        app = None
        for ref in r.get('resourceReferences') or []:
            if ref.get('referenceType') == 'Uri' and not lenke and er_lenke(ref.get('reference')):
                lenke = ref['reference']
            if ref.get('referenceType') == 'ApplicationId' and not app:
                app = ref.get('reference')
        eid = slug(eier) if eier else None
        # Enkelttilgang: tjenesten kan delegeres enkeltvis (delegable i tjenesteregisteret; ellers pakke-API-posten).
        # synlig: visible i tjenesteregisteret (None når tjenesten ikke har registerpost).
        kilde_post = r if r else e
        enkeltvis = bool(kilde_post.get('delegable'))
        synlig = bool(r.get('visible')) if r else None
        tjenester[tid] = {'tittel': tittel, 'beskrivelse': kort(nb(r.get('description')) or e.get('description') or ''),
                          'eier': eier, 'eierId': eid, 'type': typ, 'lenke': lenke,
                          'altinnApp': app, 'gjelderFor': list(r.get('availableForType') or []),
                          'enkeltvis': enkeltvis, 'synlig': synlig}
        if utfaset(tid, tittel, typ):
            utfasede_tjenester.add(tid)
        if eid:
            eiere.setdefault(eid, {'id': eid, 'navn': eier, 'orgnr': orgnr_for_navn.get(eier), 'tjenester': []})['tjenester'].append(tid)

    # Tilganger fra policy-reglene
    tilganger, ukjente_pakker, ukjente_roller = {}, {}, {}
    for tid in sorted(rules):
        if tid not in tjenester:
            advarsler.append('Regler for ukjent tjeneste hoppet over: ' + tid)
            continue
        m = {}
        for subj, akt in rules[tid].items():
            typ, _, verdi = subj.partition(':')
            akt = sorted({a.strip() for a in akt if a and a.strip()})
            if typ == 'accesspackage':
                pid = verdi.split(':')[-1].lower()
                if pid not in pk:
                    ukjente_pakker[verdi] = ukjente_pakker.get(verdi, 0) + 1
                    continue
                n = 'pakke:' + pid
                if tid not in pk[pid]['tjenester']:
                    pk[pid]['tjenester'].append(tid)
            elif typ == 'rolecode':
                kode = verdi.lower()
                rid = rolle_for_kode.get(kode)
                if not rid:
                    rid = kode
                    if rid not in rl_by_id:
                        rl_by_id[rid] = {'id': rid, 'urn': '', 'navn': verdi, 'beskrivelse': '', 'kilde': 'Ukjent',
                                         'pakker': []}
                        roller.append(rl_by_id[rid])
                    ukjente_roller[verdi] = ukjente_roller.get(verdi, 0) + 1
                n = 'rolle:' + rid
            else:
                continue  # org:, partytype: o.l. er ikke pakker eller roller
            m[n] = sorted(set(m.get(n, [])) | set(akt))
        if m:
            tilganger[tid] = m
    # Utfasede tjenester og roller tas ikke med. Ukjente rollekoder (kilde «Ukjent») som bare finnes fordi utfasede
    # tjenester har regler for dem (ingen pakker, og alle direkte tilganger gjelder utfasede tjenester), tas heller ikke med.
    per_rolle = {}
    for tid, m in tilganger.items():
        for n in m:
            if n.startswith('rolle:'):
                per_rolle.setdefault(n[6:], []).append(tid)
    avledet = {r['id'] for r in roller if r['kilde'] == 'Ukjent' and not r['pakker'] and per_rolle.get(r['id'])
               and r['id'] not in utfasede_roller and all(t in utfasede_tjenester for t in per_rolle[r['id']])}
    fjern_roller = utfasede_roller | avledet
    fjernede = {'roller': sorted(fjern_roller), 'tjenester': sorted(utfasede_tjenester)}
    for tid in utfasede_tjenester:
        del tjenester[tid]
        tilganger.pop(tid, None)
    for tid in list(tilganger):
        m = {n: a for n, a in tilganger[tid].items() if not (n.startswith('rolle:') and n[6:] in fjern_roller)}
        if m:
            tilganger[tid] = m
        else:
            del tilganger[tid]
    roller = [r for r in roller if r['id'] not in fjern_roller]
    for p in pakker:
        p['tjenester'] = [t for t in p['tjenester'] if t not in utfasede_tjenester]
        p['roller'] = [r for r in p['roller'] if r not in fjern_roller]
    for e in eiere.values():
        e['tjenester'] = [t for t in e['tjenester'] if t not in utfasede_tjenester]
    eiere = {k: e for k, e in eiere.items() if e['tjenester']}
    # Reglene: uten subjekter som er utfasede roller (rolecode:<kode> der koden er id-en til en slik rolle).
    regler_for = {tid: {s_: a for s_, a in rules[tid].items()
                        if not (s_.startswith('rolecode:') and s_[9:].lower() in utfasede_roller)}
                  for tid in rules if tid in tjenester}
    brukte_roller = {n[6:] for m in tilganger.values() for n in m if n.startswith('rolle:')}
    ukjente_roller = {k: v for k, v in ukjente_roller.items() if k.lower() in brukte_roller}
    ukjente_pakker = {v: n for v, n in ukjente_pakker.items()
                      if any(s_.partition(':')[2] == v for t in regler_for for s_ in regler_for[t] if s_.startswith('accesspackage:'))}
    for v, n in sorted(ukjente_pakker.items()):
        advarsler.append('Ukjent pakke i regler hoppet over: %s (%d tjenester)' % (v, n))
    if ukjente_roller:
        advarsler.append('Rollekoder uten treff, tatt med som kilde «Ukjent»: ' + ', '.join(sorted(ukjente_roller)))

    # Alle felt per tjeneste (Tillegg 2): ressurslisten, ellers pakke-API-posten, pluss alle regler.
    def handlingsnavn(a):
        return HANDLINGER.get(a.lower(), a)
    detaljer, uten_regler, fra_pakke_api = {}, 0, 0
    for tid, t in tjenester.items():
        if tid in rl:
            kilde, raa = 'tjenesteregisteret', uten_utfasede_referanser(rl[tid])
            felt = flat_nb(raa)
        elif tid in ekstra:
            kilde, raa = 'pakke-API', ekstra[tid]
            felt = felt_fra_pakke_api(raa)
            fra_pakke_api += 1
        else:
            kilde, raa, felt = 'ingen', None, {'identifier': tid, 'title': t['tittel']}
        felt.setdefault('identifier', tid)
        regler = regler_for.get(tid)
        if regler is None:
            uten_regler += 1
        detaljer[tid] = {'kilde': kilde, 'felt': felt,
                         'detaljer': lag_detaljer(felt, regler, t['eier'], t['eierId'], handlingsnavn),
                         'raa': raa, 'regler': regler}

    # Sortering
    omrader.sort(key=lambda o: (0 if o['gruppetype'] == 'Organisasjon' else 1, sorteringsnokkel(o['navn'])))
    eierliste = sorted(eiere.values(), key=lambda e: sorteringsnokkel(e['navn']))
    alle_handlinger = sorted({a for m in tilganger.values() for x in m.values() for a in x})
    handlinger = {a: HANDLINGER.get(a.lower(), a) for a in alle_handlinger}
    # Alle (tjeneste, handling)-par i reglene, uansett hvem som får dem (pakke, rolle, org …)
    par = sum(len({a.strip() for x in regler_for[t].values() for a in x if a and a.strip()}) for t in regler_for)

    meta = {
        'hentet': altinn.get('fetched'),
        'generert': datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat(),
        'kilder': KILDER,
        'antall': {'omrader': len(omrader), 'pakker': len(pakker), 'roller': len(roller), 'tilganger': par,
                   'tjenester': len(tjenester), 'eiere': len(eierliste),
                   'enkelttilganger': sum(1 for t in tjenester.values() if t['enkeltvis'])},
        'handlinger': handlinger,
        'kildebeskrivelser': [{'url': u, 'beskrivelse': b} for u, b in KILDEBESKRIVELSER],
        'kjenteMangler': {
            'tjenesterUtenRegler': uten_regler,
            'tjenesterUtenRegisterpost': sum(1 for x in detaljer.values() if x['kilde'] != 'tjenesteregisteret'),
            'tjenesterBareIPakkeApi': fra_pakke_api,
            'tjenesterUtenEier': sum(1 for t in tjenester.values() if not t['eier']),
            'rollekoderUtenTreff': sorted(ukjente_roller),
            'ukjentePakkerIRegler': sorted(ukjente_pakker),
        },
    }
    data = {'meta': meta, 'omrader': omrader, 'pakker': pakker, 'roller': roller,
            'tjenester': tjenester, 'eiere': eierliste, 'tilganger': tilganger,
            'tjenester-detaljer': detaljer, 'fjernede': fjernede}
    valider(data)
    return data, advarsler


def valider(d):
    """Sjekker at alle id-er som refereres, finnes."""
    o = {x['id'] for x in d['omrader']}
    p = {x['id'] for x in d['pakker']}
    r = {x['id'] for x in d['roller']}
    t = set(d['tjenester'])
    e = {x['id'] for x in d['eiere']}
    feil = []
    for x in d['omrader']:
        feil += ['område %s: pakke %s' % (x['id'], i) for i in x['pakker'] if i not in p]
    for x in d['pakker']:
        if x['omrade'] not in o:
            feil.append('pakke %s: område %s' % (x['id'], x['omrade']))
        feil += ['pakke %s: tjeneste %s' % (x['id'], i) for i in x['tjenester'] if i not in t]
        feil += ['pakke %s: rolle %s' % (x['id'], i) for i in x['roller'] if i not in r]
    for x in d['roller']:
        feil += ['rolle %s: pakke %s' % (x['id'], i) for i in x['pakker'] if i not in p]
    for i, x in d['tjenester'].items():
        if x['eierId'] and x['eierId'] not in e:
            feil.append('tjeneste %s: eier %s' % (i, x['eierId']))
    for x in d['eiere']:
        feil += ['eier %s: tjeneste %s' % (x['id'], i) for i in x['tjenester'] if i not in t]
    for i, m in d['tilganger'].items():
        if i not in t:
            feil.append('tilganger: tjeneste ' + i)
        for k in m:
            typ, _, v = k.partition(':')
            if (typ == 'pakke' and v not in p) or (typ == 'rolle' and v not in r):
                feil.append('tilganger %s: %s' % (i, k))
    feil += ['pakke %s: har sektor (skillet offentlig/privat er fjernet)' % x['id'] for x in d['pakker'] if 'sektor' in x]
    if 'sektor' in d['meta']:
        feil.append('meta: har sektor (skillet offentlig/privat er fjernet)')
    td = d.get('tjenester-detaljer', {})
    if set(td) != t:
        feil.append('tjenester-detaljer: %d tjenester mangler, %d ukjente' % (len(t - set(td)), len(set(td) - t)))
    for i, x in td.items():
        if not x['detaljer'] or x['detaljer'][0]['felt'] not in ('title', 'identifier'):
            feil.append('tjenester-detaljer %s: mangler tittel/id' % i)
        e_ = next((f for f in x['detaljer'] if f['felt'] == 'hasCompetentAuthority'), None)
        if e_ and e_['verdi']['id'] and e_['verdi']['id'] not in e:
            feil.append('tjenester-detaljer %s: eier %s' % (i, e_['verdi']['id']))
    id_re = re.compile(r'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,200}$')
    for samling in (o, p, r, t, e):
        feil += ['ugyldig id: ' + i for i in samling if not id_re.match(i)]
    if len(p) != len(d['pakker']) or len(r) != len(d['roller']) or len(o) != len(d['omrader']):
        feil.append('duplikate id-er')
    if feil:
        sys.exit('Validering feilet:\n  ' + '\n  '.join(feil[:50]))


def kart_dec(s):
    """Dekoder varint-strengene i kartdataene (motsatt av kartlayout.enc). Ugyldige tegn gir ValueError."""
    ut, v, sh = [], 0, 0
    for ch in s:
        c = B64.index(ch)
        v += (c & 31) << sh
        if c & 32:
            sh += 5
        else:
            ut.append(v)
            v, sh = 0, 0
    if sh:
        raise ValueError('avkuttet varint')
    return ut


def kart_dec_set(s):
    """Dekoder en indeksmengde ('d' + deltaer eller 'r' + løp), som i assets/kart.js."""
    if not s or s[0] not in 'dr':
        raise ValueError('ukjent mengdekoding')
    a, ut, prev = kart_dec(s[1:]), [], -1
    if s[0] == 'd':
        for x in a:
            prev += x + 1
            ut.append(prev)
    else:
        if len(a) % 2:
            raise ValueError('ulike par i løpskoding')
        for k in range(0, len(a), 2):
            prev += a[k] + 1
            ut += range(prev, prev + a[k + 1])
            prev += a[k + 1] - 1
    return ut


def valider_kart(d):
    """Sjekker at kartdataene peker på id-er som finnes, og at plassene er gyldige. Tjenesteeiere og roller i kartet
    må ha innhold (tjenester eller pakker)."""
    tj = d['tjenester']
    kjent = {'p': {x['id'] for x in d['pakker']}, 'e': {x['id'] for x in d['eiere']}, 'r': {x['id'] for x in d['roller']},
             'th': {x['id'] for x in d['omrader']} | {'uten'}}
    feil = []
    k = d['kart']
    ids = k['id']
    n = len(k['s']['n'])
    if len(ids['s']) != n or len(ids['p']) != len(k['p']) or len(ids['e']) != len(k['e']) \
            or len(ids['r']) != len(k['r']) or len(ids['th']) != len(k['th']):
        feil.append('kart: id-listene har feil lengde')
    feil += ['kart: ukjent tjeneste %s' % i for i in ids['s'] if i not in tj]
    if set(ids['s']) != set(tj):
        feil.append('kart: %d tjenester mangler i kartet' % len(set(tj) - set(ids['s'])))
    for t, tekst in (('p', 'pakke'), ('e', 'tjenesteeier'), ('r', 'rolle'), ('th', 'tema')):
        feil += ['kart: ukjent %s %s' % (tekst, i) for i in ids[t] if i not in kjent[t]]
        if len(set(ids[t])) != len(ids[t]):
            feil.append('kart: doble id-er for ' + tekst)
    try:
        xy = kart_dec(k['s']['xy'])
        if len(xy) != 2 * n or any(not (0 <= xy[j] <= k['W'] * 10 and 0 <= xy[j + 1] <= k['H'] * 10) for j in range(0, len(xy), 2)):
            feil.append('kart: tjenesteplassene (s.xy) mangler eller ligger utenfor kartet')
        for felt in ('t', 'e', 'ty'):
            if len(kart_dec(k['s'][felt])) != n:
                feil.append('kart: s.%s har feil lengde' % felt)
        ei = kart_dec_set(k['s']['i'])
        if any(not 0 <= si < n for si in ei) or len(ei) != sum(1 for i in ids['s'] if tj[i].get('enkeltvis')):
            feil.append('kart: enkelttilgangene (s.i) stemmer ikke med tjenestene')
        if any(not 0 <= t < len(k['th']) for t in kart_dec(k['s']['t'])):
            feil.append('kart: tjeneste med ukjent tema')
        for p in k['p']:
            if any(not 0 <= si < n for si in kart_dec_set(p[4])):
                feil.append('kart: pakken %s peker på ukjent tjeneste' % p[0])
        for r in k['r']:
            if any(not 0 <= si < n for si in kart_dec_set(r[6])) or any(not 0 <= pi < len(k['p']) for pi in kart_dec_set(r[5])):
                feil.append('kart: rollen %s peker på ukjent tjeneste eller pakke' % r[0])
        eier_n = {}
        for e in kart_dec(k['s']['e']):
            eier_n[e - 1] = eier_n.get(e - 1, 0) + 1
        tomme = [ids['e'][i] for i in range(len(k['e'])) if not eier_n.get(i)]
        tomme += [ids['r'][i] for i, r in enumerate(k['r']) if not kart_dec_set(r[5]) and not kart_dec_set(r[6])]
        if tomme:
            feil.append('kart: tjenesteeiere eller roller uten innhold: ' + ', '.join(tomme[:10]))
    except (ValueError, KeyError, IndexError, TypeError) as x:
        feil.append('kart: kan ikke dekode kartdataene (%s)' % x)
    if feil:
        sys.exit('Validering av kartdata feilet:\n  ' + '\n  '.join(feil[:50]))


def valider_uten_utfasede(d):
    """Sjekker at ingen utfasede tjenester eller roller er med, og at ingen post har feltet altinn2."""
    fj = d['fjernede']
    feil = ['tjeneste %s er utfaset' % t for t in fj['tjenester'] if t in d['tjenester']]
    feil += ['rolle %s er utfaset' % r['id'] for r in d['roller'] if r['id'] in set(fj['roller'])]

    def har_felt(v):
        if isinstance(v, dict):
            return 'altinn2' in v or any(har_felt(x) for x in v.values())
        if isinstance(v, list):
            return any(har_felt(x) for x in v)
        return False
    feil += ['%s: har feltet altinn2' % navn for navn, v in d.items() if navn != 'fjernede' and har_felt(v)]
    if feil:
        sys.exit('Validering feilet:\n  ' + '\n  '.join(feil[:50]))


def skriv(data, ut):
    os.makedirs(ut, exist_ok=True)
    gammel = os.path.join(ut, 'kart-altinn2.json')  # fra eldre bygg (før utfasede tjenester ble tatt ut)
    if os.path.exists(gammel):
        os.remove(gammel)
    for navn, innhold in data.items():
        sti = os.path.join(ut, navn + '.json')
        tmp = sti + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(innhold, f, ensure_ascii=False, separators=(',', ':'))
        os.replace(tmp, sti)  # atomisk, så API-et aldri leser en halvskrevet fil


def main():
    ap = argparse.ArgumentParser(description='Bygger navigator/data/*.json fra Altinns åpne API-er eller lagrede filer.')
    ap.add_argument('--fra-mappe', help='mappe med rules.json, resourceregistry_api_v1_resource_resourcelist og extra.json')
    ap.add_argument('--altinn-data', help='altinn-data.js (kreves sammen med --fra-mappe)')
    ap.add_argument('--ut', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data'))
    ap.add_argument('--lagre-kilder', help='lagre rådata hit ved henting')
    a = ap.parse_args()
    if a.fra_mappe:
        if not a.altinn_data:
            ap.error('--altinn-data må oppgis sammen med --fra-mappe')
        kilder = les_filer(a.fra_mappe, a.altinn_data)
    else:
        kilder = hent_alt(a.lagre_kilder)
    data, advarsler = bygg(*kilder)
    data['kart'] = lag_kart(data)
    valider_kart(data)
    valider_uten_utfasede(data)
    for x in advarsler:
        print('Merk:', x, file=sys.stderr)
    skriv(data, os.path.normpath(a.ut))
    print('Skrev %s: %s' % (os.path.normpath(a.ut), json.dumps(data['meta']['antall'], ensure_ascii=False)))


if __name__ == '__main__':
    main()
