#!/usr/bin/env python3
"""Bygger testutgaven av tilganger.no: et statisk nettsted uten PHP for en claude.ai-artifact.

    python3 navigator/verktoy/bygg-testutgave.py UTMAPPE
    python3 navigator/verktoy/bygg-testutgave.py --tekster

--tekster lager bare tekstkatalogen til «Rediger tekster» på nettstedet: assets/navigator-tekster.js og
assets/navigator-tekstkilder.js (ikke i git; pakk-utgave.php lager dem og tar dem med til webhotellet).

Lager UTMAPPE med index.html i rota, assets/ (appens filer + testutgavens egne fra navigator/testutgave/) og data/
(datafilene, med tjenester-detaljer.json delt i 64 filer under data/detaljer/, og malsystemer.json: svaret på
/api/malsystemer, regnet ut her fra detaljene som i api/index.php). Kildene i repoet endres ikke:
testutgavens tilpasninger av app.js, roller.js, rapport.js og index.html er eksakte tekstbytter i navigator/testutgave/patcher.py,
og hvert bytte må treffe nøyaktig én gang (ellers stopper bygget, så endringer i kildene ikke glipper i stillhet).

Bygget er reproduserbart: ingen tidsstempler, faste rekkefølger, samme utdata for samme repo.
Tar ikke med tilgangsoversikt.html, rådata, lagring/, konfig/, verktoy/, api/ eller data/.cache/.
"""
import hashlib
import importlib.util
import sys

sys.dont_write_bytecode = True  # ingen __pycache__ i navigator/testutgave
import json
import os
import re
import shutil
import sys

NAV = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True  # ingen __pycache__ i verktoy/
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tekstmaler  # noqa: E402
KILDE = os.path.join(NAV, 'testutgave')
DATA = os.path.join(NAV, 'data')
DETALJDELER = 64
MERKE = '.navigator-testutgave'

# Datafilene som kopieres uendret (detaljene deles opp, se under).
DATAFILER = ['meta', 'omrader', 'pakker', 'roller', 'tjenester', 'eiere', 'tilganger', 'kart', 'fjernede', 'endringer']
# Appens filer som kopieres (app.js, roller.js, rapport.js og index.html får testutgavens bytter).
APPFILER = ['app.css', 'app.js', 'adresse.js', 'logoer.js', 'temaer.css', 'kart.css', 'kart.js', 'roller.css', 'roller.js', 'roller-tekster.js', 'rapport.js', 'rapport.css', 'innlegg.js', 'virksomhet.js', 'virksomhet.css', 'tilgjengelighet.js', 'tilgjengelighet.css', 'tekster.js', 'tekster.css', 'favicon.svg', 'bakgrunn.svg', 'bakgrunn-kontrollrom.svg', 'bakgrunn-kartotek.svg']
# Testutgavens egne filer (navigator/testutgave/ → assets/).
EGNE = ['testutgave.js', 'testutgave.css', 'api-lokal.js', 'roller-lokal.js', 'tilkobling.js']


def detaljdel(tid: str) -> str:
    """FNV-1a (32 bit) over bytene i id-en; samme som detaljdel() i api-lokal.js."""
    h = 0x811c9dc5
    for b in tid.encode('utf-8'):
        h ^= b
        h = (h * 0x01000193) & 0xffffffff
    return 'd-%02d' % (h % DETALJDELER)


MALSYSTEMTYPER = ('ApplicationId', 'MaskinportenScope')


STATUSGRUPPER = {'UnderDevelopment': 'utvikling', 'Deprecated': 'ut', 'Withdrawn': 'ut', 'Discontinued': 'ut'}


def malsystemer(tjenester: dict, detaljer: dict) -> dict:
    """Svaret på GET /api/malsystemer: målsystemene (app-id og Maskinporten-scope i resourceReferences) per tjeneste.
    Samme utregning som malsystemer() i api/index.php; test-testutgave-api.js sammenligner de to."""
    tj = {}
    status = {}
    antall = {'tjenester': 0, 'app': 0, 'scope': 0, 'uten': 0}
    for tid in tjenester:
        antall['tjenester'] += 1
        felt = (detaljer.get(tid) or {}).get('felt') or {}
        s = felt.get('status')
        if isinstance(s, str) and s in STATUSGRUPPER:
            status[tid] = STATUSGRUPPER[s]
        refs = felt.get('resourceReferences')
        liste = []
        for r in refs if isinstance(refs, list) else []:
            typ = r.get('referenceType') if isinstance(r, dict) else None
            ref = r.get('reference') if isinstance(r, dict) else None
            ref = ref.strip(' \t\n\r\0\x0b') if isinstance(ref, str) else ''
            if typ in MALSYSTEMTYPER and ref:
                liste.append({'type': typ, 'referanse': ref})
        if liste:
            tj[tid] = liste
            typer = [x['type'] for x in liste]
            antall['app'] += 'ApplicationId' in typer
            antall['scope'] += 'MaskinportenScope' in typer
        else:
            antall['uten'] += 1
    return {'antall': antall, 'tjenester': tj, 'status': status}


def skriv(sti: str, tekst: str) -> None:
    os.makedirs(os.path.dirname(sti), exist_ok=True)
    with open(sti, 'w', encoding='utf-8', newline='\n') as f:
        f.write(tekst)


def json_tekst(v) -> str:
    return json.dumps(v, ensure_ascii=False, separators=(',', ':'))


def patch(tekst: str, bytter, navn: str) -> str:
    for i, (finn, erstatt) in enumerate(bytter):
        n = tekst.count(finn)
        if n != 1:
            sys.exit(f'bygg-testutgave: bytte {i + 1} i {navn} treffer {n} ganger (skal være 1):\n{finn[:200]}')
        tekst = tekst.replace(finn, erstatt)
    return tekst


def tekstkatalog(appjs: str, indeks: str, kartjs: str) -> dict:
    """Samlet tekstfil for resten av tilganger.no (alt utenom roller-tekster.js): faste brukertekster hentet fra
    app.js, kart.js og index.html. Nøkkelen er fil + kort hash av teksten, så den er stabil så lenge teksten er lik."""
    funnet = {}

    def legg(fil, t, ord_ok=False):
        t = re.sub(r'\s+', ' ', t).strip()
        if ord_ok and re.fullmatch(r'[a-zæøå]{3,}', t):
            # ett ord med liten forbokstav som er hele teksten i et element i h(…)-kall, f.eks. lenken «enkelttilgang»
            nokkel = fil + '.' + hashlib.sha1(t.encode('utf-8')).hexdigest()[:10]
            funnet.setdefault(nokkel, {'fil': 'assets/' + fil + '.js' if fil != 'index' else 'index.html', 'tekst': t})
            return
        # Ett ord med stor forbokstav (overskrifter og etiketter som «Tjenester», «Behandling») er også brukertekst.
        ett_ord = re.fullmatch(r'[A-ZÆØÅ][a-zæøå]{2,}:?|[A-ZÆØÅ][a-zæøå]+\.(?:[a-zæøå]+\.)*', t) is not None
        # Semikolon er vanlig i tekst («… lesetilgang; redaktører kan også endre»), men ikke i CSS («a: b;») eller kode.
        prosa_semikolon = ';' in t and len(re.findall(r'[A-Za-zÆØÅæøå]{2,}', t)) >= 5 and not re.search(r'[\w-]:\s*[\w#.-]+;', t)
        if not ett_ord and (len(t) < 6 or ' ' not in t or not re.search(r'[a-zæøå]', t) or re.search(r'[{}<>=$]|=>|\\u|\.\w+\(', t) or (';' in t and not prosa_semikolon)):
            return
        if re.match(r'^[a-z-]+(?: [a-z-]+)*$', t) and len(t) < 30 and ('-' in t or max(len(w) for w in t.split()) < 7):
            return  # klassenavn o.l. (men «kan tildeles», med et langt ord og uten bindestrek, er tekst)
        nokkel = fil + '.' + hashlib.sha1(t.encode('utf-8')).hexdigest()[:10]
        funnet.setdefault(nokkel, {'fil': 'assets/' + fil + '.js' if fil != 'index' else 'index.html', 'tekst': t})

    for fil, kilde in (('app', appjs), ('kart', kartjs)):
        # Vanlige strenger ('…' og "…") og malstrenger uten ${…}, og tekstbitene mellom tagger i malstrenger med HTML.
        for m in re.finditer(r"'((?:[^'\\\n]|\\.)*)'|\"((?:[^\"\\\n]|\\.)*)\"", kilde):
            s = m.group(1) if m.group(1) is not None else m.group(2)
            if '<' in s:
                for bit in re.split(r'<[^>]*>', s):
                    legg(fil, bit.replace("\\'", "'"))
            else:
                legg(fil, s.replace("\\'", "'"))
        for m in re.finditer(r'`((?:[^`\\]|\\.)*)`', kilde, re.S):
            for bit in re.split(r'<[^>]*>|\$\{(?:[^{}]|\{[^{}]*\})*\}', m.group(1)):
                legg(fil, bit)
        for m in re.finditer(r"\bh\('(?:a|span|strong|em|b|button|p|li|label|h[1-6]|dt|dd|td|th|summary|legend|caption|option)'\s*,\s*\{[^{}]*\}\s*,\s*'([^'\\\n]+)'\s*\)", kilde):
            legg(fil, m.group(1), ord_ok=True)
    kropp = indeks.split('<body>', 1)[-1]
    for bit in re.split(r'<[^>]*>', kropp):
        legg('index', bit)
    return dict(sorted(funnet.items()))


def tekstkatalog_fil(prefiks: str, fil: str, kilde: str) -> dict:
    """Som tekstkatalog(), for én fil med eget nøkkelprefiks (Egne roller: prefikset begynner med «roller.»)."""
    funnet = {}
    for k, x in tekstkatalog(kilde, '', '').items():
        if k.startswith('app.'):
            funnet[prefiks + k[3:]] = {'fil': fil, 'tekst': x['tekst']}
    return funnet


def pakk_maler(mallist):
    """Malene i en kompakt form for tekster.js: alternativene samlet i én liste (ALT), kildeteksten for seg."""
    alternativer = []
    alt_nr = {}
    kilder = {}

    def alt_ref(a):
        nokkel_a = json.dumps(a, ensure_ascii=False, sort_keys=True)
        if nokkel_a not in alt_nr:
            x = {'id': a['id'], 't': a['t']}
            if a.get('ph'):
                x['a'] = {n: [alt_ref(b) for b in liste] for n, liste in a['ph'].items()}
            alt_nr[nokkel_a] = len(alternativer)
            alternativer.append(x)
        return alt_nr[nokkel_a]

    ut = []
    for m in sorted(mallist, key=lambda x: x['k']):
        x = {'k': m['k'], 'r': m['r'], 'm': m['m']}
        if m.get('rk'):
            x['rk'] = m['rk']
        if m['a']:
            x['a'] = {n: [alt_ref(a) for a in liste] for n, liste in m['a'].items()}
        if m['h']:
            x['h'] = m['h']
        if m.get('pr'):
            x['pr'] = m['pr']
        ut.append(x)
        kilder[m['k']] = {'fil': m['f'], 'kilde': m['kilde']}
    return ut, alternativer, kilder


# Personlige e-postadresser (fornavn.etternavn@…) i kontaktpunktene fra ressursregisteret tas ikke med i testutgaven.
# En adresse regnes som personlig når lokaldelen er to eller flere navneledd skilt med punktum (uten et ledd som viser
# at den er en funksjonsadresse), eller er et av de få kjente personnavnene uten punktum i uttrekket.
# Samme regel står i test-testutgave-api.js (maskerEpost), som bruker den på PHP-svaret før sammenligningen.
EPOST_RE = re.compile(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}')
FUNKSJONSLEDD = {'nav', 'post', 'postmottak', 'mottak', 'team', 'prosjektet', 'digitalisering', 'export', 'security', 'jirasw',
                 'varslingsombudet', 'osk', 'kommune', 'it', 'support', 'api'}
PERSONNAVN_UTEN_PUNKTUM = {'rune', 'dan', 'agloppestad'}
EPOST_FJERNET = '(personlig e-postadresse er fjernet i testutgaven)'


def personlig_epost(adr: str) -> bool:
    lokal = adr.split('@', 1)[0].lower()
    if lokal in PERSONNAVN_UTEN_PUNKTUM:
        return True
    ledd = [x for x in re.split(r'[.]', re.sub(r'\d+$', '', lokal)) if x]
    if len(ledd) < 2 or not all(re.fullmatch(r'[a-zæøå]+(?:-[a-zæøå]+)*', x) for x in ledd):
        return False
    return not any(y in FUNKSJONSLEDD for x in ledd for y in x.split('-'))


def masker_epost(v):
    if isinstance(v, str):
        return EPOST_RE.sub(lambda m: EPOST_FJERNET if personlig_epost(m.group(0)) else m.group(0), v)
    if isinstance(v, list):
        return [masker_epost(x) for x in v]
    if isinstance(v, dict):
        return {k: masker_epost(x) for k, x in v.items()}
    return v


def altinntekster(katalogtekster: set) -> list:
    """Tekster i katalogene som også står som tekst fra Altinn i dataene: navn, titler og beskrivelser av områder,
    pakker, roller, tjenesteeiere og tjenester, navnene på handlingene og alle tekstfeltene fra ressursregisteret
    (detaljene). Slike tekster kjennes bare igjen som tekst i grensesnittet der en mal viser at de står fast i koden (eller i
    Egne roller når de ikke er navn), for «Rediger tekster» bytter tekst etter ordlyd og ville ellers endret data fra Altinn.
    Etiketter og koder som bygg-data.php lager (f.eks. «Gjelder for», «Privatperson»), regnes ikke som Altinn-tekst."""
    funnet = set()

    def sjekk(v):
        if isinstance(v, str):
            n = re.sub(r'\s+', ' ', v).strip()
            if n in katalogtekster:
                funnet.add(n)
        elif isinstance(v, list):
            for x in v:
                sjekk(x)
        elif isinstance(v, dict):
            for x in v.values():
                sjekk(x)

    def les(f):
        with open(os.path.join(DATA, f + '.json'), encoding='utf-8') as fil:
            return json.load(fil)
    for f in ('omrader', 'pakker', 'roller', 'eiere'):
        for x in les(f):
            for k in ('navn', 'beskrivelse', 'gruppe'):
                sjekk(x.get(k))
    for x in les('tjenester').values():
        for k in ('tittel', 'beskrivelse', 'eier'):
            sjekk(x.get(k))
    for x in les('tjenester-detaljer').values():
        sjekk(x.get('felt'))
    # Navnene på handlingene (Les, Skriv, Tilgang …) i meta.json er navn fra Altinn (som i figuren på forsiden).
    sjekk(list((les('meta').get('handlinger') or {}).values()))
    return sorted(funnet)


def altinnnavn() -> set:
    """Navnene på områder, pakker, roller, tjenesteeiere og tjenester (normalisert). En tekst i grensesnittet som er lik et
    slikt navn, kjennes bare igjen når en mal viser at den står fast i koden (se tekster.js)."""
    ut = set()

    def les(f):
        with open(os.path.join(DATA, f + '.json'), encoding='utf-8') as fil:
            return json.load(fil)
    for f in ('omrader', 'pakker', 'roller', 'eiere'):
        for x in les(f):
            for k in ('navn', 'gruppe'):
                if isinstance(x.get(k), str):
                    ut.add(re.sub(r'\s+', ' ', x[k]).strip())
    for x in les('tjenester').values():
        for k in ('tittel', 'eier'):
            if isinstance(x.get(k), str):
                ut.add(re.sub(r'\s+', ' ', x[k]).strip())
    for v in (les('meta').get('handlinger') or {}).values():
        if isinstance(v, str):
            ut.add(re.sub(r'\s+', ' ', v).strip())
    return ut


def fnv_utf16(t: str) -> int:
    """FNV-1a (32 bit) over UTF-16-kodeenhetene; samme som fnv() i tekster.js."""
    h = 0x811c9dc5
    b = t.encode('utf-16-le')
    for i in range(0, len(b), 2):
        h ^= b[i] | (b[i + 1] << 8)
        h = (h * 0x01000193) & 0xffffffff
    return h


def datahasher() -> str:
    """Hash (FNV-1a, base 36, skilt med komma) av alle tekstene fra Altinn i datafilene som kan stå i siden (navn, titler,
    beskrivelser, id-er og detaljene om tjenestene). tekster.js bruker dem til å se at en tekstnode er data fra
    Altinn: en slik tekstnode deles aldri i fast tekst og plassholder (en mal kan ikke gjøre deler av den redigerbar)."""
    sett = set()

    def gaa(v):
        if isinstance(v, str):
            n = re.sub(r'\s+', ' ', v).strip()
            if len(n) >= 3 and re.search(r'[^\W\d_]', n):
                sett.add(fnv_utf16(n))
        elif isinstance(v, list):
            for x in v:
                gaa(x)
        elif isinstance(v, dict):
            for k, x in v.items():
                gaa(k)
                gaa(x)
    for f in DATAFILER:
        with open(os.path.join(DATA, f + '.json'), encoding='utf-8') as fil:
            gaa(json.load(fil))
    with open(os.path.join(DATA, 'tjenester-detaljer.json'), encoding='utf-8') as fil:
        for x in json.load(fil).values():
            gaa({k: v for k, v in x.items() if k != 'felt'})

    def b36(n):
        t = ''
        while True:
            n, r = divmod(n, 36)
            t = '0123456789abcdefghijklmnopqrstuvwxyz'[r] + t
            if not n:
                return t
    return ','.join(b36(h) for h in sorted(sett))


def rollertekster(kilde: str) -> set:
    """Strengene i roller-tekster.js (omtrent: alle '…'- og `…`-bitene), normalisert som i tekster.js."""
    ut = set()
    for m in re.finditer(r"'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`", kilde):
        s = m.group(1) if m.group(1) is not None else m.group(2)
        for bit in re.split(r'\$\{(?:[^{}]|\{[^{}]*\})*\}|\\n', s.replace("\\'", "'")):
            n = re.sub(r'\s+', ' ', bit).strip()
            if len(n) >= 3:
                ut.add(n)
    return ut


def les(*deler) -> str:
    with open(os.path.join(*deler), encoding='utf-8') as f:
        return f.read()


def lag_tekstfiler(ut: str, app_js: str, indeks: str, indeks_t: str, roller_js: str, roller_lokal: str = '') -> None:
    """navigator-tekster.js og navigator-tekstkilder.js i mappa ut, fra kildetekstene (indeks_t: med testutgavens bytter)."""
    katalog = tekstkatalog(app_js, indeks, les(NAV, 'assets', 'kart.js'))
    utelatt = altinntekster({x['tekst'] for x in katalog.values()} | rollertekster(les(NAV, 'assets', 'roller-tekster.js')))
    # Tekster som også står i dataene, tas med, men merkes (tekster.js bruker dem bare der de ikke kan være data).
    # Faste tekster i Egne roller som ikke står i roller-tekster.js (roller.js og testutgavens egne roller-filer).
    for prefiks, fil, kilde in (('roller.rjs', 'assets/roller.js', roller_js), ('roller.rl', 'testutgave/roller-lokal.js', roller_lokal)):
        for k, x in tekstkatalog_fil(prefiks, fil, kilde).items():
            katalog.setdefault(k, x)
    katalog = dict(sorted(katalog.items()))
    # Maler for tekster med markup eller plassholdere (se tekstmaler.py): avsnitt med lenker, tekster med tall og navn.
    kropp = re.sub(r'<script.*?</script>', '', indeks_t.split('<body>', 1)[-1].split('</body>')[0], flags=re.S)
    mallist = tekstmaler.maler([
        ('app', 'assets/app.js', app_js), ('kart', 'assets/kart.js', les(NAV, 'assets', 'kart.js')),
        ('index', 'index.html', '`' + kropp.replace('\\', '\\\\').replace('`', '\\`').replace('${', '\\${') + '`'),
        ('roller.rjs', 'assets/roller.js', roller_js), ('roller.rt', 'assets/roller-tekster.js', les(NAV, 'assets', 'roller-tekster.js')),
        ('roller.rl', 'testutgave/roller-lokal.js', roller_lokal),
    ])
    # Datoen (datoTekst i app.js) er data: én endret dato ville gitt samme tekst for alle datoer i måneden.
    mallist = [m for m in mallist if '${MANEDER[' not in m['kilde']]
    maler_ut, alternativer, kilder = pakk_maler(mallist)
    skriv(os.path.join(ut, 'navigator-tekster.js'),
          '/* tilganger.no – samlet tekstfil for resten av tilganger.no (alt utenom roller-tekster.js).\n'
          ' * Laget av verktoy/bygg-testutgave.py fra app.js, kart.js og index.html. Brukes av «Rediger tekster».\n'
          ' * UTELATT: tekster som også står i dataene fra Altinn (NAVN: de av dem som er navn på områder, pakker, roller, eiere\n'
          ' * eller tjenester); se tekster.js for når de kan redigeres. DATA: hash av alle tekstene fra Altinn i dataene.\n'
          ' * MALER: tekster med markup og plassholdere (se verktoy/tekstmaler.py); ALT: alternativene i plassholderne. */\n'
          'export const TEKSTER = ' + json.dumps(katalog, ensure_ascii=False, indent=1) + ';\n'
          'export const UTELATT = ' + json.dumps(utelatt, ensure_ascii=False, indent=1) + ';\n'
          'export const NAVN = ' + json.dumps(sorted(set(utelatt) & altinnnavn()), ensure_ascii=False, indent=1) + ';\n'
          'export const DATA = ' + json.dumps(datahasher()) + ';\n'
          'export const MALER = ' + json_tekst(maler_ut) + ';\n'
          'export const ALT = ' + json_tekst(alternativer) + ';\n')
    # Kildeteksten til malene (vises i «Endrede tekster» og i eksporten), lastes bare når den trengs.
    skriv(os.path.join(ut, 'navigator-tekstkilder.js'),
          '/* tilganger.no – kildeteksten til malene i navigator-tekster.js (nøkkel → kildetekst). Laget av verktoy/bygg-testutgave.py. */\n'
          'export const KILDER = ' + json.dumps(kilder, ensure_ascii=False, indent=0) + ';\n')


def bygg(ut: str) -> None:
    ut = os.path.abspath(ut)
    if os.path.isdir(ut):
        if os.listdir(ut) and not os.path.exists(os.path.join(ut, MERKE)):
            sys.exit(f'bygg-testutgave: {ut} finnes og er ikke en testutgave (mangler {MERKE}); velg en tom mappe.')
        shutil.rmtree(ut)
    os.makedirs(ut)
    skriv(os.path.join(ut, MERKE), 'Laget av navigator/verktoy/bygg-testutgave.py. Mappa slettes og lages på nytt ved hvert bygg.\n')

    spec = importlib.util.spec_from_file_location('testutgave_patcher', os.path.join(KILDE, 'patcher.py'))
    patcher = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(patcher)

    # index.html
    indeks = les(NAV, 'index.html')
    skriv(os.path.join(ut, 'index.html'), patch(indeks, patcher.INDEX, 'index.html'))

    # assets
    for mappe in ('logo', 'uu'):
        shutil.copytree(os.path.join(NAV, 'assets', mappe), os.path.join(ut, 'assets', mappe))
    for f in APPFILER:
        tekst = les(NAV, 'assets', f)
        if f == 'app.js':
            tekst = patch(tekst, patcher.APP, f)
        elif f == 'rapport.js':
            tekst = patch(tekst, patcher.RAPPORT, f)
        elif f == 'roller.js':
            tekst = patch(tekst, patcher.ROLLER, f) + '\n' + les(KILDE, 'roller-tillegg.js')
        skriv(os.path.join(ut, 'assets', f), tekst)
    for f in EGNE:
        skriv(os.path.join(ut, 'assets', f), les(KILDE, f))
    # Katalogen lages fra filene slik de er i testutgaven (med byttene), så de byttede Om-tekstene også kan redigeres.
    lag_tekstfiler(os.path.join(ut, 'assets'), patch(les(NAV, 'assets', 'app.js'), patcher.APP, 'app.js'), indeks, patch(indeks, patcher.INDEX, 'index.html'),
                   patch(les(NAV, 'assets', 'roller.js'), patcher.ROLLER, 'roller.js') + '\n' + les(KILDE, 'roller-tillegg.js'), les(KILDE, 'roller-lokal.js'))

    # data
    os.makedirs(os.path.join(ut, 'data'), exist_ok=True)
    for f in DATAFILER:
        shutil.copyfile(os.path.join(DATA, f + '.json'), os.path.join(ut, 'data', f + '.json'))
    shutil.copyfile(os.path.join(NAV, 'api', 'innlegg-start.json'), os.path.join(ut, 'data', 'innlegg-start.json'))
    with open(os.path.join(DATA, 'tjenester-detaljer.json'), encoding='utf-8') as f:
        detaljer = json.load(f)
    deler = {}
    for tid, x in detaljer.items():
        # «felt» (rå feltliste) brukes ikke av API-et; resten tas med uendret.
        # Personlige e-postadresser i kontaktpunktene maskeres (se personlig_epost).
        deler.setdefault(detaljdel(tid), {})[tid] = masker_epost({k: v for k, v in x.items() if k != 'felt'})
    for i in range(DETALJDELER):
        navn = 'd-%02d' % i
        skriv(os.path.join(ut, 'data', 'detaljer', navn + '.json'), json_tekst(deler.get(navn, {})))
    with open(os.path.join(DATA, 'tjenester.json'), encoding='utf-8') as f:
        tjenester = json.load(f)
    skriv(os.path.join(ut, 'data', 'malsystemer.json'), json_tekst(malsystemer(tjenester, detaljer)))

    # oppsummering
    filer = []
    for rot, _, navn in os.walk(ut):
        for n in navn:
            filer.append((os.path.getsize(os.path.join(rot, n)), os.path.relpath(os.path.join(rot, n), ut)))
    filer.sort(reverse=True)
    totalt = sum(s for s, _ in filer)
    print(f'Testutgaven er bygd i {ut}: {len(filer)} filer, {totalt / 1048576:.1f} MiB. Største: {filer[0][1]} ({filer[0][0] / 1048576:.2f} MiB).')
    if filer[0][0] > 32 * 1048576:
        sys.exit('bygg-testutgave: en fil er over 32 MiB.')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    if sys.argv[1] == '--tekster':
        side = les(NAV, 'index.html')
        lag_tekstfiler(os.path.join(NAV, 'assets'), les(NAV, 'assets', 'app.js'), side, side, les(NAV, 'assets', 'roller.js'))
    else:
        bygg(sys.argv[1])
