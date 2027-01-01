#!/usr/bin/env python3
"""Språkpakkene: nynorsk og engelsk utgave av grensesnittet.

    python3 navigator/verktoy/sprak.py            bygger assets/nn/, assets/en/, index-nn.html, index-en.html og api/ord-*.json
    python3 navigator/verktoy/sprak.py --sjekk    feiler hvis en tekst mangler oversettelse, en plassholder er borte, eller
                                                  en oversettelse ikke er i bruk lenger
    python3 navigator/verktoy/sprak.py --mangler  skriver tekstene uten oversettelse (JSON: tekst → hvor den står)

Koden er skrevet på bokmål. Oversettelsene står i navigator/sprak/<språk>.json: { "bokmål": "oversatt" }. Her byttes tekstene i
en kopi av JavaScript-filene, så grensesnittet er likt på alle språk, og bokmål går aldri gjennom denne koden. {0}, {1} … er
det som settes inn (tall, navn, lenkeadresser), og kan stå i en annen rekkefølge i oversettelsen. null: ikke tekst til brukeren
(en kode eller id); den står som den er. En tekst uten oversettelse vises på bokmål.
"""
import json
import os
import re
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tekstmaler  # noqa: E402

NAV = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SPRAK = {'nn': 'nn-NO', 'en': 'en-GB'}
SITAT = {'en': '‘’'}  # for «» som koden setter rundt et navn
# Filene med tekst, og modulene de importerer (relative adresser, så hver språkmappe må ha sin egen kopi).
FILER = ['app.js', 'kart.js', 'roller.js', 'roller-tekster.js', 'rapport.js', 'innlegg.js', 'virksomhet.js', 'tilgjengelighet.js']
KOPIER = ['adresse.js', 'logoer.js']

INLINE = re.compile(r'</?(?:a|strong|b|em|code|br)\b[^>]*>|<span data-fast=[^>]*>', re.I)
TAGG = re.compile(r'<!--.*?-->|<[A-Za-z/!][^>]*>', re.S)
TEKSTATTR = re.compile(r'(\s(?:aria-label|aria-description|aria-roledescription|title|placeholder|alt|data-boble|data-full|label)=")([^"]*)(")')
BOKSTAV = re.compile(r'[A-Za-zÆØÅæøå]{2}')
PH = re.compile('\x00(\\d+)\x00')
# Rett foran strengen: den er en kode, ikke tekst.
KODE_FORAN = re.compile(
    r'(?:[=!]==?|\bcase|\bin|\bfrom|\bimport|\bimport\()\s*$'
    r'|(?:querySelector(?:All)?|getElementById|closest|matches|(?:add|remove)EventListener|(?:get|set|remove)Item|getAttribute|setAttribute|removeAttribute|hasAttribute|toggleAttribute'
    r'|classList\.\w+|createElement(?:NS)?|getPropertyValue|setProperty|getContext|(?<![\w.])h|(?<![\w.])el|(?<![\w.])\$\$?|(?<![\w.])(?:kloss|typeKloss|radIkon|etikettIkon|lenke|ovSti|api|param|URLSearchParams|RegExp|encodeURIComponent)|\.(?:get|set|has|append|delete|startsWith|endsWith|indexOf|split|join|replace|replaceAll|test|match|toggle|dispatchEvent))\(\s*$'
    r'|\b(?:class|id|role|type|href|style|for|rel|target|key|kl|art|fyll|stroke|fill|lang|method|credentials|cache|mode|sensitivity|timeZone|day|month|year|hour|minute|weekday|behavior|block|inline|tabindex|autocomplete|inputmode|spellcheck|value|\'(?:data|aria)-(?!label|boble|description|full)[\w-]+\'|className|ikon)\s*:\s*$')
# Et navn det sammenlignes med: byttes når det er oversatt et annet sted, så begge sider er like. Koder har liten forbokstav.
LIKT_FORAN = re.compile(r'[=!]==?\s*$')
LIKT = re.compile(r'[A-ZÆØÅ][a-zæøå]+(?: [a-zæøå/]+)*')
KODE_BAK = re.compile(r'^\s*(?:[=!]==?|\bin\b)')
# Ord med bare små bokstaver kan være både en kode og et ord i en setning. De tas med der kallet viser at det er et ord.
ORD_FORAN = re.compile(r'\b(?:pl|fl|flertall|mmTall|amTall|antall|tall)\(|\b(?:MANEDER|UKEDAGER) = \[')

# Andre steder der et ord med små bokstaver er tekst (ORD_TEKST), og biter som limer sammen setninger (LIM).
ORD_TEKST = re.compile(r"\b(?:ordn?|kindWord) = [^;]*$|(?:delt inn etter|underinndelt etter|delt etter) ' \+ \(\{[^}]*$|default: return $|'\], '$|\], $|\.slice\(1\) : $|\b(?:tn|HL_VERB) = [^;]*$|\.(?:ui|kind) === 'p' \? $|\bt: $|inndeling\(\) \{[^}]*$|\['M[^']*', $|'områder' : $|'Digitalt dødsbo', (?:'rolle', )?$|\.slice\(2\)\)\] : $|kildeTekst = \{ tjenesteregisteret: $|\(\$\{kt === 'pakke' \? $")
# Ord som aldri er koder.
BARE_TEKST = set('brukertypen registreringen koblingen koden gruppen pakken pakkene vises standardutsnittet tilgangspakken enkelttilgangen tilgangsprofilen tilgangsprofilene realiserer eksponerer betjener'.split())
LIM = re.compile(r',? (?:og|eller|i) ')


def i_ordkall(foran):
    """Står strengen som argument i pl(n, 'tjeneste', 'tjenester') e.l.?"""
    m = None
    for m in ORD_FORAN.finditer(foran):
        pass
    rest = foran[m.end():] if m else ')'
    return rest.count('(') >= rest.count(')') and ';' not in rest


def _segmenter(raa):
    """Delene av en rå streng som er tekst: [(start, slutt)]. raa har \\x00n\\x00 der uttrykkene står."""
    ut = []
    hode = re.match(r'[^<>]*"\s*/?>', raa)  # resten av en tagg som begynte i en annen streng
    start = hode.end() if hode and '<' not in hode.group(0) and re.search(r'=|^"', hode.group(0)) else 0
    hale = re.search(r'<[A-Za-z/!][^>]*$', raa[start:])
    slutt = start + hale.start() if hale else len(raa)

    def tekst(a, b):
        while a < b and (raa[a].isspace() or raa.startswith('\\n', a)):
            a += 2 if raa[a] == '\\' else 1
        while b > a and (raa[b - 1].isspace() or raa.endswith('\\n', a, b)):
            b -= 2 if raa.endswith('\\n', a, b) else 1
        rent = re.sub(r'&\w+;|\\.', ' ', TAGG.sub('', PH.sub('', raa[a:b])))
        if BOKSTAV.search(rent) or rent.strip() == 'i' and re.search(r'(?:^| )i(?: |$)', raa[a:b]) and raa[a - 1:a] in ('', ' '):
            ut.append((a, b))

    def attributter(a, b):
        for m in TEKSTATTR.finditer(raa, a, b):
            if BOKSTAV.search(PH.sub('', m.group(2))):
                ut.append((m.start(2), m.end(2)))

    attributter(0, start)
    fra = start
    apen = 0  # <span data-fast> er en del av setningen, og da også </span>
    for m in TAGG.finditer(raa, start, slutt):
        t = m.group(0)
        if INLINE.fullmatch(t) and not TEKSTATTR.search(t):
            apen += t.startswith('<span')
            continue
        if t.lower() == '</span>' and apen:
            apen -= 1
            continue
        tekst(fra, m.start())
        attributter(m.start(), m.end())
        fra = m.end()
        apen = 0
    tekst(fra, slutt)
    attributter(slutt, len(raa))
    return sorted(ut)


class Fil:
    def __init__(self, navn, kilde):
        self.navn, self.kilde = navn, kilde
        self.lit = tekstmaler.skann(kilde)
        self.barn = {id(x): [] for x in self.lit}
        self.topp = []
        self.kode = {}  # literalene som er kode, eller står i en tagg eller en kodestreng
        stakk = []
        for x in self.lit:
            while stakk and stakk[-1].slutt <= x.start:
                stakk.pop()
            (self.barn[id(stakk[-1])] if stakk else self.topp).append(x)
            self.kode[id(x)] = self.er_kode(x, self.raa(x)) or bool(stakk) and self.i_kode(stakk[-1], x)
            if x.art == 'mal':
                stakk.append(x)

    def raa(self, x):
        """Kildeteksten i literalen, med \\x00n\\x00 der uttrykk nummer n står."""
        a, biter = x.start + 1, []
        for n, (s, e) in enumerate(x.spenn):
            biter.append(self.kilde[a:s - 2] + f'\x00{n}\x00')
            a = e + 1
        return ''.join(biter) + self.kilde[a:x.slutt - 1]

    def i_kode(self, mor, x):
        """Står x i et uttrykk inne i en tagg (class="a${…}"), eller i en streng som selv er kode?"""
        if self.kode[id(mor)]:
            return True
        n = next(i for i, (a, b) in enumerate(mor.spenn) if a <= x.start < b)
        raa = self.raa(mor)
        i = raa.index(f'\x00{n}\x00')
        if any(m.start(2) <= i < m.end(2) for m in TEKSTATTR.finditer(raa)):
            return False
        hode = re.match(r'[^<>]*"\s*/?>', raa)
        return bool(hode and i < hode.end() or any(m.start() < i < m.end() for m in TAGG.finditer(raa)) or re.search(r'<[A-Za-z/!][^>]*$', raa[:i]))

    def linje(self, i):
        return self.kilde.count('\n', 0, i) + 1

    def er_kode(self, x, raa):
        k = self.kilde
        foran, bak = k[max(0, x.start - 160):x.start], k[x.slutt:x.slutt + 20]
        if self.navn == 'rapport.js' and re.search(r'(?:\b(?:pstil|kode)\(|(?:wP|odP|celle|rad)\([^;]*, )$', foran.split('\n')[-1]) and re.fullmatch(r'[A-Z][a-z]+\d?', raa):
            return True  # stilnavn i Word og ODF
        if LIM.fullmatch(raa):
            return False
        if KODE_FORAN.search(foran) or KODE_BAK.match(bak):
            return True
        if re.match(r'\s*:', bak) and re.search(r'[{,]\s*$', foran):
            return True  # nøkkel i et objekt
        fast = PH.sub('', raa).strip()
        if re.match(r'(?:[\w-]+="|[a-z-]+: ?[^ ]*(?:;|$)|https?:|#|[;:](?! ?$| (?![a-z-]+[:=])[«a-zæøå])|url\(|px\b)', fast) or re.fullmatch(r'[a-z]*-[a-z-]*|[a-z]+-[\w.-]*', fast) or re.search(r'[a-z-]+: [^;]*; [a-z-]+: ', fast):
            return True  # attributter, CSS og klassenavn
        if x.art == 'str':
            if re.fullmatch(r'[A-ZÆØÅ][a-zæøå]*(?:-[a-zæøå]+)+', raa):
                return False  # et ord med bindestrek: «E-postadresse», «Tjeneste-id»
            if re.fullmatch(r'[a-z0-9_.:/#?=&+*%,;()\[\]\\|^$@!~-]*', raa) or re.fullmatch(r'[\w./:#?=&%-]*[\d_./#=&-][\w./:#?=&%-]*', raa):
                return not (re.fullmatch(r'[a-z]+', raa) and (raa in BARE_TEKST or i_ordkall(foran) or ORD_TEKST.search(k[max(0, x.start - 900):x.start]) or self.navn == 'roller-tekster.js' and re.search(r'\w: $', foran)))
            if not fast.startswith('tilganger.no') and re.match(r'\s*(?:[.#\[*:]|[a-z]+[.#\[:>][\w\[-])', raa) and not re.match(r'\s*[.:]\s', raa):
                return True  # CSS-velger
        return False

    def enheter(self, x):
        """[(start i raa, slutt, nøkkel, nummer på uttrykkene)] og raa for en literal."""
        raa = self.raa(x)
        ut = []
        for s, e in _segmenter(raa) if not self.kode[id(x)] else [m.span(2) for m in TEKSTATTR.finditer(raa) if BOKSTAV.search(PH.sub('', m.group(2)))]:
            nr = []

            def ph(m):
                if m.group(1) not in nr:
                    nr.append(m.group(1))
                return '{%d}' % nr.index(m.group(1))
            ut.append((s, e, tekstmaler.kok(PH.sub(ph, raa[s:e]), True), nr))
        return raa, ut

    def tekster(self):
        for x in self.lit:
            for _, _, t, _ in self.enheter(x)[1]:
                yield t, self.linje(x.start)

    def oversett(self, ordbok, sitat='«»'):
        def uttrykk(x, a, b):
            ut, i = [], a
            for y in self.barn[id(x)] if x else self.topp:
                if a <= y.start < b:
                    ut += [self.kilde[i:y.start], literal(y)]
                    i = y.slutt
            return ''.join(ut) + self.kilde[i:b]

        def literal(x):
            raa, enh = self.enheter(x)
            if not enh and x.art == 'str' and LIKT.fullmatch(raa) and LIKT_FORAN.search(self.kilde[max(0, x.start - 6):x.start]):
                enh = [(0, len(raa), raa, [])]
            ut, i = [], 0
            for s, e, t, nr in enh:
                ny = ordbok.get(t)
                if ny is None:
                    continue
                ny = ny.replace('\\', '\\\\').replace('\n', '\\n')
                if x.art == 'mal':
                    ny = ny.replace('`', '\\`').replace('${', '\\${')
                else:
                    q = self.kilde[x.start]
                    ny = ny.replace(q, '\\' + q)
                ut += [raa[i:s], re.sub(r'\{(\d+)\}', lambda m: f'\x00{nr[int(m.group(1))]}\x00' if int(m.group(1)) < len(nr) else m.group(0), ny)]
                i = e
            raa = ''.join(ut) + raa[i:]
            if not self.kode[id(x)]:
                raa = raa.replace('«', sitat[0]).replace('»', sitat[1])
            raa = PH.sub(lambda m: '${' + uttrykk(x, *x.spenn[int(m.group(1))]) + '}', raa)
            return self.kilde[x.start] + raa + self.kilde[x.slutt - 1]
        return uttrykk(None, 0, len(self.kilde))


def les(*deler):
    with open(os.path.join(NAV, *deler), encoding='utf-8') as f:
        return f.read()


def html_enheter(kilde):
    """Tekstene i index.html utenom <script> og <style>."""
    skjul = re.sub(r'<(script|style)\b.*?</\1>', lambda m: ' ' * len(m.group(0)), kilde, flags=re.S)
    skjul = re.sub(r'<!--.*?-->', lambda m: ' ' * len(m.group(0)), skjul, flags=re.S)
    ut = [(s, e, kilde[s:e]) for s, e in _segmenter(skjul)]
    for m in re.finditer(r'<meta (?:name|property)="(?:description|claude:search|og:title|og:description|og:image:alt)" content="([^"]*)"', skjul):
        ut.append((m.start(1), m.end(1), m.group(1)))
    return sorted(x for x in ut if x[2] != 'tilganger')  # navnet i logoen


def php_feil(kilde):
    """Feilmeldingene i api/: første argument til RFeil og ApiFeil, med {0}, {1} … for det som settes inn."""
    for m in re.finditer(r'new (?:RFeil|ApiFeil)\(', kilde):
        i, dybde, ut, n, uttrykk = m.end(), 0, '', 0, False
        while i < len(kilde):
            c = kilde[i]
            if dybde == 0 and c in ',)':
                break
            if c in '\'"':
                j = i + 1
                while kilde[j] != c:
                    j += 2 if kilde[j] == '\\' else 1
                if dybde == 0:
                    t = kilde[i + 1:j]
                    if c == '"':
                        def ph(_):
                            nonlocal n
                            n += 1
                            return '{%d}' % (n - 1)
                        t = re.sub(r'\{\$[^}]*\}|\$\w+(?:\[\w+\])?', ph, t)
                    ut += t.replace("\\'", "'").replace('\\"', '"').replace('\\n', '\n')
                    uttrykk = False
                i = j + 1
                continue
            if c in '([{':
                dybde += 1
            elif c in ')]}':
                dybde -= 1
            if dybde == 0 and c == '.':
                uttrykk = False
            elif not c.isspace() and not uttrykk and kilde[i - 1] != '.' or (kilde[i - 1] == '.' and c not in '\'" '):
                ut += '{%d}' % n
                n += 1
                uttrykk = True
            i += 1
        if BOKSTAV.search(ut) and not re.search(r'\{\d+\}\w', ut):  # et valg (a ? b : c) står i sprak/server.json
            yield ut, kilde.count('\n', 0, m.start()) + 1


def server_tekster():
    """Tekstene fra serveren: feilmeldingene i api/, og sprak/server.json med det som ellers står i svarene (etiketter, statuser, loggen)."""
    for navn in ('index.php', 'roller.php', 'innlogging.php', 'varsler.php', 'virksomhet.php'):
        for t, linje in php_feil(les('api', navn)):
            yield t, f'api/{navn}:{linje}'
    for t in json.loads(les('sprak', 'server.json')):
        yield t, 'sprak/server.json'


def alle_tekster():
    """{ tekst: ['fil:linje', …] }"""
    ut = {}
    for navn in FILER:
        for t, linje in Fil(navn, les('assets', navn)).tekster():
            ut.setdefault(t, []).append(f'{navn}:{linje}')
    kilde = les('index.html')
    for s, _, t in html_enheter(kilde):
        ut.setdefault(t, []).append(f'index.html:{kilde.count(chr(10), 0, s) + 1}')
    for t, hvor in server_tekster():
        ut.setdefault(t, []).append(hvor)
    return ut


def ordbok(l):
    return json.loads(les('sprak', f'{l}.json'))


def lokal(kilde, l):
    """Språkkoden i sortering, datoer og lang-attributter."""
    land = SPRAK[l].split('-')[1]
    if l == 'en':  # rollenavn har stor forbokstav også inne i en setning
        kilde = kilde.replace(".charAt(0).toLocaleLowerCase('nb')", '.charAt(0)')
    kilde = kilde.replace('fo:language="nb" fo:country="NO"', f'fo:language="{l}" fo:country="{land}"')
    kilde = re.sub(r'''(\blang(?:=|: )['"])nb(?=['"])''', rf'\g<1>{SPRAK[l]}', kilde)
    # Sortering og oppramsing: nettleserne mangler nynorsk og ville brukt sitt eget språk. «no» er bokmål, med samme alfabet.
    return re.sub(r"\bnb-NO\b|(?<!== ['\"])(?<!\[\[['\"])(?<=['\"])nb(?=['\"])", 'no' if l == 'nn' else SPRAK[l], kilde)  # ikke sammenligninger og lista over språk


def bygg():
    def skriv(tekst, *deler):
        sti = os.path.join(NAV, *deler)
        os.makedirs(os.path.dirname(sti), exist_ok=True)
        with open(sti + '.tmp', 'w', encoding='utf-8') as f:
            f.write(tekst)
        os.replace(sti + '.tmp', sti)
    server = {t for t, _ in server_tekster()}
    for l in SPRAK:
        ord_ = ordbok(l)
        for navn in FILER:
            skriv(Fil(navn, lokal(les('assets', navn), l)).oversett(ord_, SITAT.get(l, '«»')), 'assets', l, navn)
        for navn in KOPIER:  # mappen nettstedet ligger i, er ett nivå lenger opp herfra
            kilde = les('assets', navn)
            assert kilde.count("new URL('../', import.meta.url)") == (navn == 'adresse.js'), navn
            skriv(kilde.replace("new URL('../', import.meta.url)", "new URL('../../', import.meta.url)"), 'assets', l, navn)
        html = les('index.html')
        for s, e, t in reversed(html_enheter(html)):
            if ord_.get(t) is not None:
                html = html[:s] + ord_[t] + html[e:]
        for fra, til in (('<html lang="nb"', f'<html lang="{l}"'), ('content="nb_NO"', f'content="{SPRAK[l].replace("-", "_")}"'), ('src="assets/app.js"', f'src="assets/{l}/app.js"')):
            assert html.count(fra) == 1, fra
            html = html.replace(fra, til)
        skriv(html, f'index-{l}.html')
        skriv(json.dumps({k: v for k, v in ord_.items() if k in server and v is not None}, ensure_ascii=False, separators=(',', ':')), 'api', f'ord-{l}.json')


def feil():
    alle, ut = alle_tekster(), []
    for l in SPRAK:
        ord_ = ordbok(l)
        ut += [f'{l}: mangler oversettelse av «{t[:90]}» ({hvor[0]})' for t, hvor in alle.items() if t not in ord_]
        ut += [f'{l}: ikke i bruk lenger: «{t[:90]}»' for t in ord_ if t not in alle]
        for t, o in ord_.items():
            for m in (r'\{\d+\}', r'</?[a-zA-Z][^>]*>', r'&\w+;'):
                if o is not None and sorted(re.findall(m, t)) != sorted(re.findall(m, o)):
                    ut.append(f'{l}: plassholdere eller tagger er ulike i «{t[:60]}» → «{o[:60]}»')
    return ut


if __name__ == '__main__':
    if '--mangler' in sys.argv:
        alle = alle_tekster()
        print(json.dumps({t: hvor[0] for t, hvor in alle.items() if any(t not in ordbok(l) for l in SPRAK)}, ensure_ascii=False, indent=1))
    elif '--sjekk' in sys.argv:
        f = feil()
        print('\n'.join(f) or 'Språkpakkene er komplette.')
        sys.exit(bool(f))
    else:
        bygg()
