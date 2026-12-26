"""Tekstmaler for «Rediger tekster» i testutgaven (brukes av bygg-testutgave.py).

En mal er HTML-en i en streng eller malstreng i kildekoden (app.js, kart.js, roller.js, …), med ${…} som plassholdere.
Testutgaven (tekster-lokal.js) kjenner igjen et element i siden når innholdet passer med malen, og kan da redigere
den faste teksten i elementet (med lenker og utheving) mens plassholderne (tall, navn fra Altinn, ikoner) står fast.

Hver mal har en stabil nøkkel: filnavn + kort hash av malens kildetekst (for et element: tag, klasser, elementet rundt og
elementets eget innhold, så nøkkelen ikke endres når noe annet i strengen endres). For en plassholder samles de faste tekstene
som kan havne der (strenglitteraler i uttrykket, i konstante lister og objekter uttrykket viser til, i argumentene til
kall av funksjonen plassholderen er parameter i, og malstrenger inne i uttrykket). En tekst i siden som er lik en slik
tekst, er fast tekst fra koden og kan redigeres; alt annet i en plassholder (data fra Altinn) står fast.

Ingen kjøring av JavaScript: en enkel skanner for strenger, malstrenger, kommentarer og regulære uttrykk.
"""
import hashlib
import html
import json
import re

KEYWORDS_FOR_REGEX = {'return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'instanceof', 'yield', 'await'}
JS_ORD = KEYWORDS_FOR_REGEX | {'const', 'let', 'var', 'function', 'if', 'for', 'while', 'true', 'false', 'null', 'undefined', 'this',
                                'async', 'break', 'continue', 'switch', 'try', 'catch', 'finally', 'class', 'extends', 'super', 'import', 'export', 'default', 'from'}
TOMME = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'}
PH = '\x00'  # plassholdermerke i malteksten: \x00<nr>\x00


def kok(raa: str, mal: bool) -> str:
    """Tolker JavaScript-escapes i en streng (rå tekst mellom anførselstegnene)."""
    ut = []
    i = 0
    while i < len(raa):
        c = raa[i]
        if c != '\\' or i + 1 >= len(raa):
            ut.append(c)
            i += 1
            continue
        n = raa[i + 1]
        i += 2
        if n == 'n':
            ut.append('\n')
        elif n == 't':
            ut.append('\t')
        elif n == 'r':
            ut.append('\r')
        elif n == 'u':
            if i < len(raa) and raa[i] == '{':
                j = raa.index('}', i)
                ut.append(chr(int(raa[i + 1:j], 16)))
                i = j + 1
            else:
                ut.append(chr(int(raa[i:i + 4], 16)))
                i += 4
        elif n == 'x':
            ut.append(chr(int(raa[i:i + 2], 16)))
            i += 2
        elif n == '\n':
            pass
        else:
            ut.append(n)
    return ''.join(ut)


class Lit:
    __slots__ = ('art', 'deler', 'uttrykk', 'spenn', 'start', 'slutt', 'foreldre')

    def __init__(self, art, start):
        self.art = art          # 'str' eller 'mal'
        self.deler = []         # kokte tekstbiter (mal: én mer enn uttrykk)
        self.uttrykk = []       # kildeteksten i ${…}
        self.spenn = []         # (start, slutt) for hvert uttrykk i kilden
        self.start = start
        self.slutt = start
        self.foreldre = []      # kildeteksten i uttrykkene denne literalen står inne i (innerst sist)


def skann(kilde: str):
    """Alle streng- og malstrenglitteraler i kilden, også de inne i ${…}."""
    funnet = []

    def regex_tillatt(j):
        k = j - 1
        while k >= 0 and kilde[k] in ' \t\r\n':
            k -= 1
        if k < 0:
            return True
        c = kilde[k]
        if c in '(,=:[!&|?{};+-*%<>~^':
            return True
        if c.isalnum() or c in '_$':
            m = re.search(r'[A-Za-z_$][\w$]*$', kilde[:k + 1])
            return bool(m and m.group(0) in KEYWORDS_FOR_REGEX)
        return False

    def kode(i, slutt_paa, foreldre):
        """Skanner kode fra i til en ubalansert '}' (slutt_paa='}') eller slutten. Returnerer posisjonen etter."""
        dybde = 0
        n = len(kilde)
        while i < n:
            c = kilde[i]
            if c in '\'"':
                i = streng(i, foreldre)
                continue
            if c == '`':
                i = malstreng(i, foreldre)
                continue
            if c == '/' and i + 1 < n and kilde[i + 1] == '/':
                j = kilde.find('\n', i)
                i = n if j < 0 else j
                continue
            if c == '/' and i + 1 < n and kilde[i + 1] == '*':
                j = kilde.find('*/', i + 2)
                i = n if j < 0 else j + 2
                continue
            if c == '/' and regex_tillatt(i):
                j = i + 1
                klasse = False
                while j < n:
                    d = kilde[j]
                    if d == '\\':
                        j += 2
                        continue
                    if d == '[':
                        klasse = True
                    elif d == ']':
                        klasse = False
                    elif d == '/' and not klasse:
                        break
                    elif d == '\n':
                        break
                    j += 1
                i = j + 1
                while i < n and (kilde[i].isalpha()):
                    i += 1
                continue
            if c in '{([':
                dybde += 1
            elif c in '})]':
                if dybde == 0 and slutt_paa == c:
                    return i + 1
                dybde -= 1
            i += 1
        return i

    def streng(i, foreldre):
        q = kilde[i]
        j = i + 1
        while j < len(kilde) and kilde[j] != q:
            if kilde[j] == '\\':
                j += 1
            elif kilde[j] == '\n':
                break
            j += 1
        lit = Lit('str', i)
        lit.deler = [kok(kilde[i + 1:j], False)]
        lit.slutt = j + 1
        lit.foreldre = list(foreldre)
        funnet.append(lit)
        return j + 1

    def malstreng(i, foreldre):
        lit = Lit('mal', i)
        lit.foreldre = list(foreldre)
        funnet.append(lit)
        j = i + 1
        bit = []
        while j < len(kilde):
            c = kilde[j]
            if c == '\\':
                bit.append(kilde[j:j + 2])
                j += 2
                continue
            if c == '`':
                break
            if c == '$' and j + 1 < len(kilde) and kilde[j + 1] == '{':
                lit.deler.append(kok(''.join(bit), True))
                bit = []
                start = j + 2
                slutt = kode(start, '}', foreldre)  # foreldre settes under
                uttrykk = kilde[start:slutt - 1]
                lit.uttrykk.append(uttrykk)
                lit.spenn.append((start, slutt - 1))
                j = slutt
                continue
            bit.append(c)
            j += 1
        lit.deler.append(kok(''.join(bit), True))
        lit.slutt = j + 1
        return j + 1

    # Foreldrekjeden: literaler funnet inne i et ${…} får uttrykket som forelder. Enklest: andre pass under.
    kode(0, None, [])
    # Sett foreldre ut fra posisjon: en literal inne i en annen literals ${…} har den som forelder.
    funnet.sort(key=lambda x: x.start)
    stakk = []
    for lit in funnet:
        while stakk and stakk[-1].slutt <= lit.start:
            stakk.pop()
        lit.foreldre = [u for f in stakk for u, (a, b) in zip(f.uttrykk, f.spenn) if a <= lit.start < b]
        if lit.art == 'mal':
            stakk.append(lit)
    return funnet


def _operand_bak(t: str, i: int) -> int:
    """Start på operanden som slutter rett før posisjon i (bakover over medlemskjeder, kall og parenteser)."""
    j = i
    while j > 0 and t[j - 1] in ' \t\n':
        j -= 1
    slutt = j
    while j > 0:
        c = t[j - 1]
        if c in ')]':
            par = {')': '(', ']': '['}[c]
            d = 0
            k = j - 1
            while k >= 0:
                if t[k] == c:
                    d += 1
                elif t[k] == par:
                    d -= 1
                    if d == 0:
                        break
                k -= 1
            j = k
            continue
        if c.isalnum() or c in '_$.':
            j -= 1
            continue
        break
    return j if j < slutt else slutt


def _operand_frem(t: str, i: int) -> int:
    """Slutten på operanden som starter i posisjon i (til +, komma, semikolon, ?, : eller en lukkende parentes på øverste nivå)."""
    j = i
    n = len(t)
    while j < n and t[j] in ' \t\n':
        j += 1
    while j < n:
        c = t[j]
        if c in '([{':
            j = balansert(t, j)
            continue
        if c in '\'"`':
            lit = skann(t[j:j + 4000])
            j += max(1, lit[0].slutt) if lit else 1
            continue
        if c in '+,;?:)]}\n' or (c in '|&' and t[j:j + 2] in ('||', '&&')) or t[j:j + 3] in ('===', '!=='):
            break
        j += 1
    return j


def kjeder(tekst: str):
    """Strengsammensetninger med + («'+ ' + n + ' flere'»): hver kjede som en malstreng (Lit 'mal') med uttrykkene som plassholdere."""
    ut = []
    sett = set()
    alle = skann(tekst)
    lits = [x for x in alle if x.art == 'str' or not x.uttrykk]
    ved_start = {x.start: x for x in alle}
    for lit in lits:
        # er literalen del av en kjede? (+ rett før eller etter, men ikke ++ eller +=)
        f = lit.start - 1
        while f >= 0 and tekst[f] in ' \t\n':
            f -= 1
        e = lit.slutt
        while e < len(tekst) and tekst[e] in ' \t\n':
            e += 1
        foran = f >= 0 and tekst[f] == '+' and tekst[f - 1:f + 1] != '++'
        bak = e < len(tekst) and tekst[e] == '+' and tekst[e:e + 2] not in ('++', '+=')
        if not foran and not bak:
            continue
        # finn starten på kjeden: gå bakover over «operand +»
        start = lit.start
        while True:
            f = start - 1
            while f >= 0 and tekst[f] in ' \t\n':
                f -= 1
            if f < 1 or tekst[f] != '+' or tekst[f - 1] in '+=':
                break
            start = _operand_bak(tekst, f)
            if start >= f:
                break
        if start in sett:
            continue
        sett.add(start)
        # gå framover og samle delene
        deler = []
        i = start
        while True:
            while i < len(tekst) and tekst[i] in ' \t\n':
                i += 1
            if i in ved_start:
                x = ved_start[i]
                for nr, d in enumerate(x.deler):
                    deler.append(('t', d))
                    if nr < len(x.uttrykk):
                        deler.append(('u', x.uttrykk[nr]))
                i = x.slutt
            else:
                j = _operand_frem(tekst, i)
                if j <= i:
                    break
                deler.append(('u', tekst[i:j].strip()))
                i = j
            k = i
            while k < len(tekst) and tekst[k] in ' \t\n':
                k += 1
            if k < len(tekst) and tekst[k] == '+' and tekst[k:k + 2] not in ('++', '+='):
                i = k + 1
                continue
            break
        if len(deler) < 2 or not any((d[0] == 't' and d[1].strip()) or (d[0] == 'u' and any(re.search(r'[^\W\d_]', x) for x in strenger_i(d[1]))) for d in deler):
            continue
        m = Lit('mal', start)
        m.slutt = i
        tekstbit = ''
        for art, v in deler:
            if art == 't':
                tekstbit += v
            else:
                m.deler.append(tekstbit)
                tekstbit = ''
                m.uttrykk.append(v)
                m.spenn.append((start, i))
        m.deler.append(tekstbit)
        if m.uttrykk:
            ut.append(m)
    return ut


def flertall(tekst: str):
    """pl(n, 'tjeneste', 'tjenester') og lignende: en malstreng «n ord» der ordet er ett av alternativene."""
    ut = []
    for m in re.finditer(r'(?<![\w$])[A-Za-z_$][\w$.]*\(\s*([^,()\n]+(?:\([^()\n]*\))?[^,()\n]*)\s*,\s*\'([^\'\n]*[^\W\d_][^\'\n]*)\'\s*,\s*\'([^\'\n]*[^\W\d_][^\'\n]*)\'\s*\)', tekst):
        lit = Lit('mal', m.start())
        lit.slutt = m.end()
        lit.deler = ['', ' ', '']
        lit.uttrykk = [m.group(1).strip(), "'" + m.group(2) + "' || '" + m.group(3) + "'"]
        lit.spenn = [(m.start(), m.end())] * 2
        ut.append(lit)
    return ut


def sammenføyninger(tekst: str):
    """[a, b, c].join(' · ') med en liste rett i koden: en malstreng a · b · c med elementene som plassholdere."""
    ut = []
    for m in re.finditer(r'\]\s*(?:\.filter\([^()]*\)\s*)?\.join\(\s*(\'(?:[^\'\\\n]|\\.)*\'|"(?:[^"\\\n]|\\.)*")\s*\)', tekst):
        j = m.start()
        d = 0
        k = j
        while k >= 0:
            c = tekst[k]
            if c == ']':
                d += 1
            elif c == '[':
                d -= 1
                if d == 0:
                    break
            k -= 1
        if k < 0 or j - k > 3000:
            continue
        filtrert = '.filter(' in tekst[j:m.end()]
        elementer = []
        for x in (x.strip() for x in del_args(tekst[k + 1:j])):
            if not x:
                continue
            valgfri = filtrert
            if x.startswith('...'):
                # ...(betingelse ? [X] : []): et valgfritt element
                mm = re.fullmatch(r'\.\.\.\(?\s*[^?]*\?\s*\[(.*)\]\s*:\s*\[\s*\]\s*\)?', x, re.S)
                if not mm:
                    elementer = None
                    break
                x = mm.group(1).strip()
                valgfri = True
            elementer.append((x, valgfri))
        if not elementer or len(elementer) > 8:
            continue
        sep = kok(m.group(1)[1:-1], False)
        valgfrie = [i for i, (_, v) in enumerate(elementer) if v]
        if len(valgfrie) > 4:
            valgfrie = valgfrie[:4]
        for maske in range(1 << len(valgfrie)):
            ut_av = {valgfrie[b] for b in range(len(valgfrie)) if maske >> b & 1}
            med = [x for i, (x, _) in enumerate(elementer) if i not in ut_av]
            if len(med) < 2:
                continue
            lit = Lit('mal', k)
            lit.slutt = m.end()
            lit.deler = [''] + [sep] * (len(med) - 1) + ['']
            lit.uttrykk = med
            lit.spenn = [(k, j)] * len(med)
            ut.append(lit)
    return ut


def strenger_i(tekst: str):
    """Kokte strenglitteraler (og malstrenger uten ${…}) i en bit kildekode."""
    ut = []
    for lit in skann(tekst):
        if lit.art == 'str' or not lit.uttrykk:
            ut.append(lit.deler[0])
    return ut


def balansert(kilde: str, i: int) -> int:
    """Posisjonen etter den balanserte parentesen/klammen som starter i kilde[i]."""
    par = {'(': ')', '[': ']', '{': '}'}
    stakk = [par[kilde[i]]]
    j = i + 1
    n = len(kilde)
    while j < n and stakk:
        c = kilde[j]
        if c in '\'"':
            q = c
            j += 1
            while j < n and kilde[j] != q:
                j += 2 if kilde[j] == '\\' else 1
        elif c == '`':
            j += 1
            d = 0
            while j < n:
                if kilde[j] == '\\':
                    j += 2
                    continue
                if kilde[j] == '`' and d == 0:
                    break
                if kilde[j:j + 2] == '${':
                    d += 1
                    j += 2
                    continue
                if kilde[j] == '}' and d:
                    d -= 1
                j += 1
        elif c == '/' and j + 1 < n and kilde[j + 1] == '/':
            k = kilde.find('\n', j)
            j = n if k < 0 else k
            continue
        elif c == '/' and j + 1 < n and kilde[j + 1] == '*':
            k = kilde.find('*/', j + 2)
            j = n if k < 0 else k + 2
            continue
        elif c in par:
            stakk.append(par[c])
        elif c in ')]}':
            if stakk and stakk[-1] == c:
                stakk.pop()
        j += 1
    return j


class Kilde:
    """En kildefil med oppslag for konstante lister/objekter og funksjonsparametere."""

    def __init__(self, tekst: str):
        self.tekst = tekst
        self.konst = {}     # navn → set av strenger
        self.funk = []      # (navn, [parametere], start, slutt)
        for m in re.finditer(r'\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([\[{])', tekst):
            slutt = balansert(tekst, m.start(2))
            self.konst.setdefault(m.group(1), set()).update(strenger_i(tekst[m.start(2):slutt]))
        for m in re.finditer(r'\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(\(|[A-Za-z_$][\w$]*\s*=>)', tekst):
            if m.group(2) == '(':
                p_slutt = balansert(tekst, m.start(2))
                pil = re.match(r'\s*=>', tekst[p_slutt:])
                if not pil:
                    continue
                params = tekst[m.start(2) + 1:p_slutt - 1]
                kropp = p_slutt + pil.end()
            else:
                params = m.group(2).split('=')[0]
                kropp = m.end()
            self.funk.append((m.group(1), self._params(params), m.start(), self._uttrykk_slutt(kropp)))
        for m in re.finditer(r'\bfunction\s+([A-Za-z_$][\w$]*)\s*\(', tekst):
            p_slutt = balansert(tekst, m.end() - 1)
            k = tekst.find('{', p_slutt)
            self.funk.append((m.group(1), self._params(tekst[m.end():p_slutt - 1]), m.start(), balansert(tekst, k) if k >= 0 else p_slutt))
        for m in re.finditer(r'(?<![\w$.])([A-Za-z_$][\w$]*)\s*:\s*\(([^()]*)\)\s*=>', tekst):
            self.funk.append((m.group(1), self._params(m.group(2)), m.start(), self._uttrykk_slutt(m.end())))
        self._kall = {}
        # Egenskaper i objektlitteraler (navn: 'tekst') og alias (const s = LISTER[x]).
        self.egenskap = {}
        for m in re.finditer(r'(?<![\w$.])([A-Za-z_$][\w$]*|\'[^\'\n]*\'|"[^"\n]*")\s*:\s*(\'(?:[^\'\\\n]|\\.)*\'|"(?:[^"\\\n]|\\.)*"|`[^`$]*`)', tekst):
            self.egenskap.setdefault(m.group(1).strip('\'"'), set()).add(kok(m.group(2)[1:-1], False))
        for m in re.finditer(r'(?<![\w$.])([A-Za-z_$][\w$]*)\s*:\s*(?:\([^()]*\)|[A-Za-z_$][\w$]*)\s*=>', tekst):
            slutt = self._uttrykk_slutt(m.end())
            if slutt - m.end() < 1500:
                self.egenskap.setdefault(m.group(1), set()).update(strenger_i(tekst[m.end():slutt]))
        self.alias = {}
        for m in re.finditer(r'\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)\s*[\[.;]', tekst):
            self.alias.setdefault(m.group(1), set()).add(m.group(2))

    @staticmethod
    def _params(p: str):
        ut = []
        for d in p.split(','):
            d = d.strip().lstrip('[{(').rstrip(']})').strip()
            d = d.split('=')[0].strip()
            ut.append(d if re.fullmatch(r'[A-Za-z_$][\w$]*', d or '') else None)
        return ut

    def _uttrykk_slutt(self, i: int) -> int:
        """Slutten av et pilfunksjonsuttrykk som starter i i (til ; , ) eller } på dybde 0, eller en hel { … }-blokk)."""
        t = self.tekst
        while i < len(t) and t[i] in ' \t\n':
            i += 1
        if i < len(t) and t[i] == '{':
            return balansert(t, i)
        j = i
        while j < len(t):
            c = t[j]
            if c in '([{':
                j = balansert(t, j)
                continue
            if c in '\'"`':
                # hopp over strengen
                if c == '`':
                    k = j + 1
                    d = 0
                    while k < len(t):
                        if t[k] == '\\':
                            k += 2
                            continue
                        if t[k] == '`' and d == 0:
                            break
                        if t[k:k + 2] == '${':
                            d += 1
                        elif t[k] == '}' and d:
                            d -= 1
                        k += 1
                    j = k + 1
                else:
                    k = j + 1
                    while k < len(t) and t[k] != c:
                        k += 2 if t[k] == '\\' else 1
                    j = k + 1
                continue
            if c in ';,)}]\n' and not (c == '\n' and t[j - 1] in '?:+(,|&=>'):
                return j
            j += 1
        return j

    def kall_args(self, navn: str):
        """Argumentlistene (posisjon → strenger) i alle kall navn(…)."""
        if navn in self._kall:
            return self._kall[navn]
        ut = []
        tekster = getattr(self, 'felles_tekster', [self.tekst])
        eg = getattr(self, 'felles_egenskap', self.egenskap)
        # kall som navn(…) i filen, og som obj.navn(…) i alle filene når navn er en egenskap (T.pakkeInfo(…))
        for t in tekster:
            if t is not self.tekst and navn not in self.egenskap:
                continue
            monster = r'(?<![\w$])' if navn in self.egenskap else r'(?<![\w$.])'
            for m in re.finditer(monster + re.escape(navn) + r'\s*\(', t):
                s = balansert(t, m.end() - 1)
                deler = del_args(t[m.end():s - 1])
                arg = []
                for x in deler:
                    v = set(strenger_i(x))
                    for mm in re.finditer(r'\.([A-Za-z_$][\w$]*)\s*\(', x):
                        v |= eg.get(mm.group(1), set())
                    arg.append(v)
                ut.append(arg)
        self._kall[navn] = ut
        return ut


def del_args(args: str):
    """Deler en argumentliste på kommaer på øverste nivå."""
    deler = []
    sist = 0
    i = 0
    n = len(args)
    while i < n:
        c = args[i]
        if c in '([{':
            i = balansert(args, i)
            continue
        if c in '\'"`':
            k = i + 1
            if c == '`':
                d = 0
                while k < n:
                    if args[k] == '\\':
                        k += 2
                        continue
                    if args[k] == '`' and d == 0:
                        break
                    if args[k:k + 2] == '${':
                        d += 1
                    elif args[k] == '}' and d:
                        d -= 1
                    k += 1
            else:
                while k < n and args[k] != c:
                    k += 2 if args[k] == '\\' else 1
            i = k + 1
            continue
        if c == ',':
            deler.append(args[sist:i])
            sist = i + 1
        i += 1
    deler.append(args[sist:])
    return deler


def ident_i(uttrykk: str):
    u = re.sub(r"'(?:[^'\\]|\\.)*'|\"(?:[^\"\\]|\\.)*\"|`(?:[^`\\]|\\.)*`", ' ', uttrykk)
    return {m.group(1) for m in re.finditer(r'(?<![\w$.])([A-Za-z_$][\w$]*)', u) if m.group(1) not in JS_ORD}


def literaler_for(kilde: Kilde, uttrykk: str, foreldre, pos: int):
    """Faste tekster som kan havne i plassholderen ${uttrykk} (se modulteksten)."""
    ut = set(strenger_i(uttrykk))
    # x.egenskap: verdiene til egenskapen i objektlitteralene i filen (f.eks. s.etikett i en konstant liste med sider)
    for m in re.finditer(r'\.([A-Za-z_$][\w$]*)\b', re.sub(r"'(?:[^'\\]|\\.)*'|\"(?:[^\"\\]|\\.)*\"", ' ', uttrykk)):
        ut |= getattr(kilde, 'felles_egenskap', kilde.egenskap).get(m.group(1), set())
    for idn in ident_i(uttrykk):
        if idn in kilde.konst:
            ut |= kilde.konst[idn]
        for a in kilde.alias.get(idn, ()):
            ut |= kilde.konst.get(a, set())
        # en funksjon i filen: tekstene den kan returnere (strengene i en kort funksjonskropp)
        for navn, params, start, slutt in kilde.funk:
            if navn == idn and slutt - start < 3000:
                ut |= set(strenger_i(kilde.tekst[start:slutt]))
        # parameter i en tilbakekalling: liste.map((idn, …) => …) i en av foreldrene
        for f in foreldre:
            for m in re.finditer(r'([A-Za-z_$][\w$]*)(?:\.[\w$]+\([^()]*\))*\.(?:map|flatMap|forEach|filter|find|some|every)\(\s*\(?\s*\[?([^()=]*?)\]?\s*\)?\s*=>', f):
                if idn in re.findall(r'[A-Za-z_$][\w$]*', m.group(2)) and m.group(1) in kilde.konst:
                    ut |= kilde.konst[m.group(1)]
            # [ … ].map(([k, t]) => …): en liste rett i koden
            for m in re.finditer(r'\]\s*\.(?:map|flatMap|forEach|filter)\(\s*\(?\s*\[?([^()=]*?)\]?\s*\)?\s*=>', f):
                if idn in re.findall(r'[A-Za-z_$][\w$]*', m.group(1)):
                    j = m.start()
                    d = 0
                    k = j
                    while k >= 0:
                        if f[k] == ']':
                            d += 1
                        elif f[k] == '[':
                            d -= 1
                            if d == 0:
                                break
                        k -= 1
                    if k >= 0:
                        ut |= set(strenger_i(f[k:j + 1]))
        # parameter i en navngitt funksjon som omslutter malen: argumentene i kallene
        for navn, params, start, slutt in kilde.funk:
            if start <= pos < slutt and idn in params:
                i = params.index(idn)
                for args in kilde.kall_args(navn):
                    if i < len(args):
                        ut |= args[i]
    return {x for x in ut if re.search(r'[^\W\d_]{2}', x)}


TAG_RE = re.compile(r'<!--.*?-->|<(/?)([a-zA-Z][\w-]*)((?:[^>"\']|"[^"]*"|\'[^\']*\')*)>', re.S)


def norm(t: str) -> str:
    return re.sub(r'\s+', ' ', t)


def attr(a: str, navn: str):
    m = re.search(r'(?:^|\s)' + navn + r'\s*=\s*("([^"]*)"|\'([^\']*)\')', a)
    if not m:
        return None
    return m.group(2) if m.group(2) is not None else m.group(3)


def tokens(innhold: str):
    """Malteksten (med \\x00n\\x00-plassholdere) som tokener: ['t', tekst] | ['o', tag, klasser|None, href|None] | ['c', tag] | ['p', n].
    svg-elementer er ett token (innholdet tas ikke med). Returnerer None hvis taggene ikke er balansert."""
    ut = []
    stakk = []
    pos = 0
    svg = 0

    def tekst(t):
        if svg:
            return
        for i, bit in enumerate(t.split(PH)):
            if i % 2:
                ut.append(['p', int(bit)])
            elif bit:
                ut.append(['t', html.unescape(bit)])

    for m in TAG_RE.finditer(innhold):
        tekst(innhold[pos:m.start()])
        pos = m.end()
        if not m.group(2):
            continue
        slutt, tag, a = m.group(1), m.group(2).lower(), m.group(3) or ''
        if svg:
            if tag == 'svg':
                svg += -1 if slutt else (0 if a.rstrip().endswith('/') else 1)
                if svg == 0:
                    ut.append(['c', 'svg'])
                    if not stakk or stakk.pop() != 'svg':
                        return None
            continue
        if slutt:
            if not stakk or stakk[-1] != tag:
                return None
            stakk.pop()
            ut.append(['c', tag])
            continue
        kl = attr(a, 'class')
        klasser = None if kl is not None and PH in kl else sorted(set((kl or '').split()))
        href = attr(a, 'href')
        if href is not None and PH in href:
            href = None
        ut.append(['o', tag, klasser, href])
        if tag == 'svg':
            if not a.rstrip().endswith('/'):
                svg = 1
                stakk.append('svg')
            else:
                ut.append(['c', 'svg'])
        elif tag in TOMME or a.rstrip().endswith('/'):
            if tag not in TOMME:
                ut.append(['c', tag])
        else:
            stakk.append(tag)
    tekst(innhold[pos:])
    if stakk:
        return None
    return ut


def har_bokstaver(toks) -> bool:
    return any(t[0] == 't' and re.search(r'[^\W\d_]', t[1]) for t in toks)


def elementer(toks):
    """(tag, klasser, href, innhold-tokener, forelder) for hvert element i tokenlisten. forelder er [tag, klasser] for
    elementet rundt i samme streng, eller None når elementet står øverst i strengen."""
    ut = []
    stakk = []
    for i, t in enumerate(toks):
        if t[0] == 'o':
            if t[1] in TOMME:
                continue
            stakk.append(i)
        elif t[0] == 'c':
            j = stakk.pop()
            o = toks[j]
            if o[1] != 'svg':
                f = toks[stakk[-1]] if stakk else None
                ut.append((o[1], o[2], o[3], toks[j + 1:i], [f[1], f[2]] if f else None))
    return ut


def egen_kilde(toks, uttr) -> str:
    """Kildeteksten for innholdet i ett element (tokenene skrevet ut igjen, ${…} for plassholderne). Nøkkelen til en mal
    for et element regnes av denne, så den endres bare når innholdet i elementet endres, ikke når noe annet i strengen
    rundt endres."""
    ut = []
    for t in toks:
        if t[0] == 't':
            ut.append(t[1])
        elif t[0] == 'p':
            ut.append('${' + (uttr[t[1]] if t[1] < len(uttr) else '?') + '}')
        elif t[0] == 'o':
            a = (' class="' + ' '.join(t[2]) + '"' if t[2] else '') + (' href="' + t[3] + '"' if t[3] else '')
            ut.append('<' + t[1] + a + '>')
        elif t[0] == 'c':
            ut.append('</' + t[1] + '>')
    return ''.join(ut)


def nokkel(prefiks: str, kildetekst: str) -> str:
    return prefiks + '.' + hashlib.sha1(kildetekst.encode('utf-8')).hexdigest()[:10]


def kort_id(t: str) -> str:
    return hashlib.sha1(t.encode('utf-8')).hexdigest()[:6]


def maler(filer):
    """filer: [(prefiks, filnavn, kildetekst)]. Gir listen over maler for tekster-lokal.js."""
    ut = {}

    def legg(prefiks, fil, rot, toks, ph, kildetekst, rk=None, pr=None):
        # Plassholdere som brukes, med alternativer (faste tekster) som tokenlister.
        brukt = sorted({t[1] for t in toks if t[0] == 'p'})
        alt = {}
        for n in brukt:
            a = []
            for x in sorted(ph[n]['alt']):
                xt = tokens(x.replace(PH, ''))
                if xt and har_bokstaver(xt) and len(a) < 200:
                    a.append({'id': kort_id(x), 't': xt})
            for nm in ph[n]['nestet']:
                if nm['t'] and len(a) < 200:
                    a.append({'id': nm['id'], 't': nm['t'], 'ph': nm['ph']})
            if a:
                alt[str(n)] = a
        if not har_bokstaver(toks) and not alt:
            return
        if not any(t[0] in 'tp' for t in toks):
            return
        # Nøkkelen: rot (tag og klasser), forelder og elementets egen kildetekst. Like elementer på ulike steder i koden
        # (samme tag, klasser, forelder, innhold og alternativer) får samme nøkkel, som like tekster i tekstkatalogen.
        # De faste tekstene som kan stå i plassholderne, er også med: like plassholdere (f.eks. ${t}) kan ha ulike
        # alternativer på ulike steder.
        signatur = sorted((n, sorted(a['id'] for a in liste)) for n, liste in alt.items())
        k = nokkel(prefiks + '.mal', json.dumps([rot or '', rk or [], pr, kildetekst, signatur], ensure_ascii=False))
        hrefs = sorted({t[3] for t in toks if t[0] == 'o' and t[1] == 'a' and t[3]})
        ut.setdefault(k, {'k': k, 'f': fil, 'r': rot, 'rk': rk, 'pr': pr, 'm': toks, 'a': alt, 'h': hrefs, 'kilde': kildetekst[:400]})

    kilder_ = [Kilde(tekst) for _, _, tekst in filer]
    felles = {}
    for k in kilder_:
        for navn, verdier in k.egenskap.items():
            felles.setdefault(navn, set()).update(verdier)
    for k in kilder_:
        k.felles_egenskap = felles
        k.felles_tekster = [x.tekst for x in kilder_]
    for (prefiks, fil, tekst), kilde in zip(filer, kilder_):
        literaler = skann(tekst) + kjeder(tekst) + sammenføyninger(tekst) + flertall(tekst)
        # Først nestede malstrenger (som alternativer i foreldrenes plassholdere): (start, slutt) → token-alternativ
        nestet_ved = {}
        for lit in literaler:
            if lit.art != 'mal':
                continue
            innhold = ''.join(d + (PH + str(i) + PH if i < len(lit.uttrykk) else '') for i, d in enumerate(lit.deler))
            toks = tokens(innhold)
            nestet_ved[id(lit)] = (lit, innhold, toks)
        for lit in literaler:
            if lit.art == 'str':
                s = lit.deler[0]
                if '<' not in s or not re.search(r'[^\W\d_]', s):
                    continue
                innhold = s
                uttr = []
            else:
                innhold = nestet_ved[id(lit)][1]
                uttr = lit.uttrykk
            toks = tokens(innhold)
            if toks is None:
                continue
            ph = []
            for i, u in enumerate(uttr):
                pos = lit.start
                alt = literaler_for(kilde, u, lit.foreldre + [u], pos)
                nest = []
                for sub in skann(u) + kjeder(u) + flertall(u):
                    if sub.art == 'mal':
                        s_innhold = ''.join(d + (PH + str(j) + PH if j < len(sub.uttrykk) else '') for j, d in enumerate(sub.deler))
                        st = tokens(s_innhold)
                        if st and any(t[0] == 't' and t[1].strip() for t in st):
                            sph = {}
                            for j, su in enumerate(sub.uttrykk):
                                sa = literaler_for(kilde, su, lit.foreldre + [u, su], pos)
                                sl = []
                                for x in sorted(sa):
                                    xt = tokens(x)
                                    if xt and har_bokstaver(xt) and len(sl) < 40:
                                        sl.append({'id': kort_id(x), 't': xt})
                                if sl:
                                    sph[str(j)] = sl
                            if har_bokstaver(st) or sph:
                                nest.append({'id': kort_id(s_innhold), 't': st, 'ph': sph})
                ph.append({'alt': alt, 'nestet': nest})
            kildetekst = innhold.replace(PH, '\x01')
            for i, u in enumerate(uttr):
                kildetekst = kildetekst.replace('\x01' + str(i) + '\x01', '${' + u + '}', 1)
            # Hele strengen som fragment (kan passe innholdet i et hvilket som helst element) …
            legg(prefiks, fil, '', toks, ph, kildetekst)
            # … og hvert element i den.
            for tag, klasser, href, inn, forelder in elementer(toks):
                legg(prefiks, fil, tag, inn, ph, egen_kilde(inn, uttr), klasser, forelder)
    return list(ut.values())
