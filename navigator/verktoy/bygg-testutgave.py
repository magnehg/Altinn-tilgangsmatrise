#!/usr/bin/env python3
"""Bygger testutgaven av Navigatøren: et statisk nettsted uten PHP for en claude.ai-artifact.

    python3 navigator/verktoy/bygg-testutgave.py UTMAPPE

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
KILDE = os.path.join(NAV, 'testutgave')
DATA = os.path.join(NAV, 'data')
DETALJDELER = 64
MERKE = '.navigator-testutgave'

# Datafilene som kopieres uendret (detaljene deles opp, se under).
DATAFILER = ['meta', 'omrader', 'pakker', 'roller', 'tjenester', 'eiere', 'tilganger', 'kart', 'fjernede']
# Appens filer som kopieres (app.js, roller.js, rapport.js og index.html får testutgavens bytter).
APPFILER = ['app.css', 'app.js', 'temaer.css', 'kart.css', 'kart.js', 'roller.css', 'roller.js', 'roller-tekster.js', 'rapport.js', 'rapport.css', 'favicon.svg']
# Testutgavens egne filer (navigator/testutgave/ → assets/).
EGNE = ['testutgave.js', 'testutgave.css', 'api-lokal.js', 'roller-lokal.js', 'tekster-lokal.js', 'tilkobling.js']


def detaljdel(tid: str) -> str:
    """FNV-1a (32 bit) over bytene i id-en; samme som detaljdel() i api-lokal.js."""
    h = 0x811c9dc5
    for b in tid.encode('utf-8'):
        h ^= b
        h = (h * 0x01000193) & 0xffffffff
    return 'd-%02d' % (h % DETALJDELER)


MALSYSTEMTYPER = ('ApplicationId', 'MaskinportenScope')


def malsystemer(tjenester: dict, detaljer: dict) -> dict:
    """Svaret på GET /api/malsystemer: målsystemene (app-id og Maskinporten-scope i resourceReferences) per tjeneste.
    Samme utregning som malsystemer() i api/index.php; test-testutgave-api.js sammenligner de to."""
    tj = {}
    antall = {'tjenester': 0, 'app': 0, 'scope': 0, 'uten': 0}
    for tid in tjenester:
        antall['tjenester'] += 1
        refs = ((detaljer.get(tid) or {}).get('felt') or {}).get('resourceReferences')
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
    return {'antall': antall, 'tjenester': tj}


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
    """Samlet tekstfil for resten av Navigatøren (alt utenom roller-tekster.js): faste brukertekster hentet fra
    app.js, kart.js og index.html. Nøkkelen er fil + kort hash av teksten, så den er stabil så lenge teksten er lik."""
    funnet = {}

    def legg(fil, t):
        t = re.sub(r'\s+', ' ', t).strip()
        # Ett ord med stor forbokstav (overskrifter og etiketter som «Tjenester», «Behandling») er også brukertekst.
        ett_ord = re.fullmatch(r'[A-ZÆØÅ][a-zæøå]{3,}', t) is not None
        if not ett_ord and (len(t) < 6 or ' ' not in t or not re.search(r'[a-zæøå]', t) or re.search(r'[{}<>=;$]|=>|\\u|\.\w+\(', t)):
            return
        if re.match(r'^[a-z-]+(?: [a-z-]+)*$', t) and len(t) < 30:
            return  # klassenavn o.l.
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
    kropp = indeks.split('<body>', 1)[-1]
    for bit in re.split(r'<[^>]*>', kropp):
        legg('index', bit)
    return dict(sorted(funnet.items()))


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
    pakker, roller, tjenesteeiere og tjenester, og alle tekstfeltene fra ressursregisteret (detaljene). Slike tekster kan
    ikke redigeres, for «Rediger tekster» bytter tekst etter ordlyd og ville ellers endret data fra Altinn.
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
    return sorted(funnet)


def rollertekster(kilde: str) -> set:
    """Strengene i roller-tekster.js (omtrent: alle '…'- og `…`-bitene), normalisert som i tekster-lokal.js."""
    ut = set()
    for m in re.finditer(r"'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`", kilde):
        s = m.group(1) if m.group(1) is not None else m.group(2)
        for bit in re.split(r'\$\{(?:[^{}]|\{[^{}]*\})*\}|\\n', s.replace("\\'", "'")):
            n = re.sub(r'\s+', ' ', bit).strip()
            if len(n) >= 3:
                ut.add(n)
    return ut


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

    def les(*deler):
        with open(os.path.join(*deler), encoding='utf-8') as f:
            return f.read()

    # index.html
    indeks = les(NAV, 'index.html')
    skriv(os.path.join(ut, 'index.html'), patch(indeks, patcher.INDEX, 'index.html'))

    # assets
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
    # Katalogen lages fra app.js slik den er i testutgaven (med byttene), så de byttede Om-tekstene også kan redigeres.
    katalog = tekstkatalog(patch(les(NAV, 'assets', 'app.js'), patcher.APP, 'app.js'), indeks, les(NAV, 'assets', 'kart.js'))
    utelatt = altinntekster({x['tekst'] for x in katalog.values()} | rollertekster(les(NAV, 'assets', 'roller-tekster.js')))
    katalog = {k: x for k, x in katalog.items() if x['tekst'] not in set(utelatt)}
    skriv(os.path.join(ut, 'assets', 'navigator-tekster.js'),
          '/* Navigatøren – samlet tekstfil for resten av Navigatøren (alt utenom roller-tekster.js).\n'
          ' * Laget av verktoy/bygg-testutgave.py fra app.js, kart.js og index.html. Brukes av «Rediger tekster» i testutgaven.\n'
          ' * UTELATT: tekster som også står i dataene fra Altinn; de kan ikke redigeres (heller ikke i roller-tekster.js). */\n'
          'export const TEKSTER = ' + json.dumps(katalog, ensure_ascii=False, indent=1) + ';\n'
          'export const UTELATT = ' + json.dumps(utelatt, ensure_ascii=False, indent=1) + ';\n')

    # data
    os.makedirs(os.path.join(ut, 'data'), exist_ok=True)
    for f in DATAFILER:
        shutil.copyfile(os.path.join(DATA, f + '.json'), os.path.join(ut, 'data', f + '.json'))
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
    bygg(sys.argv[1])
