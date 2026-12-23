"""Plasseringene i Datakart-visningen (data/kart.json og data/kart-altinn2.json).

Brukes av bygg-data.py. Ren Python (bare standardbiblioteket), deterministisk.

Dette er en port av forslag 6 («fortløpende nettverkskart», N6-Fortlopende.py), som brukte numpy.
Porten gir de samme tallene som numpy-versjonen, bit for bit: summer tas i samme rekkefølge,
round(x, 1) på numpy-tall etterlignes med round(x * 10) / 10, og prikkproduktet i rdp() med fma,
slik numpy/OpenBLAS regnet det. Kraftsimuleringene hopper bare over ledd som er nøyaktig 0.

Hva som regnes ut:
  - tema for hver tjeneste: fullmaktsområdet med flest av tjenestens pakker (særskilte områder teller bare
    når tjenesten ikke har andre pakker), ellers en enkel ordmatch mot områdenavn og pakkenavn (vår
    inndeling), ellers «Uten tema»;
  - et jevnt sekskantgitter der hvert tema får et sammenhengende felt med plass til sine tjenester
    (kapasitetsbalansert power-diagram), og fast plass for hver tjeneste i feltet;
  - omrisset av temafeltene (SVG-sti), etikettpunkt og tone (naboer får ulik tone);
  - plassering av tjenesteeiere, tilgangspakker og roller (kraftutlegging rundt tjenestene deres).
Altinn 2-tjenestene får egne plasser i en kantsone under kartet. Hele utlegget regnes med alt, så
plassene er de samme uansett hva som vises; standardfila (kart.json) inneholder bare det som ikke er
Altinn 2, og kart-altinn2.json inneholder alt.
"""
import collections
import hashlib
import math
import re
from fractions import Fraction

try:
    _fma = math.fma  # Python 3.13+
except AttributeError:  # pragma: no cover - eldre Python: eksakt fma via brøker
    def _fma(a, b, c):
        return float(Fraction(a) * Fraction(b) + Fraction(c))


def _h01(s, k=''):
    return int(hashlib.md5((k + s).encode()).hexdigest()[:8], 16) / 0xffffffff


def _plain_sum(vals):
    """Vanlig summering fra venstre (slik sum() gjør for numpy-tall)."""
    t = 0.0
    for v in vals:
        t += v
    return t


def _py_sum(vals):
    """sum() slik CPython 3.12+ gjør det for float (Neumaier-kompensasjon), uavhengig av Python-versjon."""
    f = 0.0
    c = 0.0
    for x in vals:
        t = f + x
        if abs(f) >= abs(x):
            c += (f - t) + x
        else:
            c += (x - t) + f
        f = t
    if c and math.isfinite(c):
        f += c
    return f


def _r1(x):
    """round(x, 1) slik numpy gjør det for float64 (x*10, rint, /10)."""
    return round(x * 10.0) / 10.0


W, H = 1380.0, 1000.0
X0, Y0, X1, Y1 = 14.0, 14.0, W - 14, H - 14
HB = 300.0
BY0, BY1 = H + 34, H + HB - 12
GR = ['Allment', 'Bransje', 'Innbygger', 'Særskilt', 'Vergemål']
TINTER = 5  # antall toner for temafeltene (fargene settes i assets/kart.css per fargetema)

STOP = set(('og tilgang tilganger tjenester tjeneste virksomhet virksomheten andre annen utvidet generelle generell for med til ved fra eller '
            'bruke behandle skjema søknader søknad motta privatperson privatpersoner næring næringer informasjon virksomhetens rapportering '
            'offentlige godkjenning personell leder ordningen oppgi kategori lignende produsere overføre innhold ordinær støtte kommunale '
            'elektronisk kommunikasjon institusjon tilskudd politikk personopplysninger dialoger hendelser scopes maskinporten administrere '
            'administrator forhold innspilte').split())

ACT_NB = {'orgnrSearchAction': 'Søk på organisasjonsnummer', 'fnrSearchAction': 'Søk på fødselsnummer', 'customKopier': 'Kopier',
  'patchDialogTask': 'Oppdater dialogoppgave', 'sftp': 'SFTP-overføring', 'fiksArkiv': 'Fiks arkiv', 'SfagApiServiceTask': 'SFAG API-oppgave',
  'hentEnhetsregisteret': 'Hent fra Enhetsregisteret', 'probate-read-write': 'Skifte: les og skriv', 'setStyremedlemmer': 'Sett styremedlemmer',
  'analyzeImages': 'Analyser bilder', 'saveandnextpageaction': 'Lagre og gå videre', 'submitdeclaration': 'Send inn erklæring',
  'personLookup': 'Slå opp person', 'fetchEiendom': 'Hent eiendom', 'fetchHytte': 'Hent hytte', 'fetchProperty': 'Hent eiendom',
  'correspondence-ansvarshavende': 'Korrespondanse til ansvarshavende', 'correspondence-organisasjon': 'Korrespondanse til organisasjon',
  'brreg': 'Brønnøysundregistrene', 'parallel_signing': 'Parallell signering', 'RemoveAdminAction': 'Fjern administrator',
  'RemoveSokerAction': 'Fjern søker', 'ShowAdminPersonLookupAction': 'Vis personoppslag for administrator',
  'chooseFormAndNavigate': 'Velg skjema og gå videre', 'updateAllApplications': 'Oppdater alle søknader',
  'HentApotekerKontaktinformasjon': 'Hent apotekers kontaktinformasjon', 'searchEktefelleSamboer': 'Søk ektefelle eller samboer',
  'lookup-parties': 'Slå opp parter', 'expenseVerification': 'Utgiftskontroll', 'externalApproval': 'Ekstern godkjenning',
  'apiBobel': 'API (bobel)', 'apiBobes': 'API (bobes)', 'removePanel': 'Fjern panel', 'searchParty': 'Søk part', 'searchUser': 'Søk bruker',
  'signAndSend': 'Signer og send', 'signing': 'Signering', 'gettaxinfo': 'Hent skatteopplysninger', 'send-message': 'Send melding',
  'searchSoekerEktefellePartnerBarn': 'Søk søker, ektefelle, partner og barn', 'fill': 'Fyll ut', 'newfill': 'Fyll ut på nytt',
  'lookupPersonForDelegatedAuthority1': 'Slå opp person med delegert myndighet 1', 'lookupPersonForDelegatedAuthority2': 'Slå opp person med delegert myndighet 2',
  'lookupPersonForElectionOfficer1': 'Slå opp person for valgfunksjonær 1', 'lookupPersonForElectionOfficer2': 'Slå opp person for valgfunksjonær 2',
  'manage-datasets': 'Administrer datasett', 'manage-services': 'Administrer tjenester', 'register-building-blocks': 'Registrer byggeklosser',
  'use-services': 'Bruk tjenester', 'view-usage': 'Se bruk', 'resetAarligBudsjettAction': 'Nullstill årlig budsjett',
  'resetAarligUtbetalingAction': 'Nullstill årlig utbetaling', 'resetAnsvarligDepartementAction': 'Nullstill ansvarlig departement',
  'resetGarantibeloepAction': 'Nullstill garantibeløp', 'resetTotaltBudsjettAction': 'Nullstill totalt budsjett', 'resetVarighetAction': 'Nullstill varighet',
  'hent utestående arbeidsprogram/vilkår': 'Hent utestående arbeidsprogram eller vilkår', 'se_saker_begrenset': 'Se saker (begrenset)', 'se_saker_full': 'Se saker (full)',
  'soke_transportutbetalinger': 'Søke transportutbetalinger', 'beregnBetalingsevneEgenandel': 'Beregn betalingsevne for egenandel'}
WORD_NB = {'fetch': 'hent', 'get': 'hent', 'search': 'søk', 'lookup': 'slå opp', 'delete': 'slett', 'remove': 'fjern', 'update': 'oppdater', 'read': 'les',
  'write': 'skriv', 'sign': 'signer', 'send': 'send', 'submit': 'send inn', 'view': 'se', 'show': 'vis', 'manage': 'administrer', 'reset': 'nullstill',
  'choose': 'velg', 'and': 'og', 'for': 'for', 'action': '', 'task': 'oppgave', 'all': 'alle', 'message': 'melding', 'person': 'person', 'party': 'part',
  'user': 'bruker', 'approval': 'godkjenning', 'aarlig': 'årlig', 'soke': 'søke', 'soeker': 'søker'}
ORD = ['read', 'write', 'sign', 'subscribe', 'instantiate', 'confirm', 'delete', 'access', 'scopeaccess']
TY = {'MaskinportenSchema': 'Maskinporten-skjema', 'GenericAccessResource': 'Generisk tilgangsressurs', 'CorrespondenceService': 'Korrespondanse',
      'BrokerService': 'Formidlingstjeneste', 'Systemresource': 'Systemressurs', 'MigratedApp': 'Migrert app', 'AltinnApp': 'Altinn-app', 'Consent': 'Samtykke'}
B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'


# ---------------- kompakt koding (samme som i N6; dekodes i assets/kart.js) ----------------
def enc(vals):
    """Varint i base64-alfabet: 5 bit per tegn + fortsettelsesbit."""
    out = []
    for v in vals:
        v = int(v)
        assert v >= 0
        while True:
            g = v & 31
            v >>= 5
            out.append(B64[g + (32 if v else 0)])
            if not v:
                break
    return ''.join(out)


def enc_set(idx):
    """Sortert indeksliste: 'd' + deltaer, eller 'r' + (gap, løpelengde)-par; det korteste vinner."""
    idx = sorted(idx)
    d = []
    prev = -1
    for i in idx:
        d.append(i - prev - 1)
        prev = i
    a = 'd' + enc(d)
    rl = []
    prev = -1
    k = 0
    while k < len(idx):
        j = k
        while j + 1 < len(idx) and idx[j + 1] == idx[j] + 1:
            j += 1
        rl += [idx[k] - prev - 1, j - k + 1]
        prev = idx[j]
        k = j + 1
    b = 'r' + enc(rl)
    return a if len(a) <= len(b) else b


def fcode(liste):
    """Frontkoding av sortert liste: første tegn (B64) = antall tegn felles med forrige linje."""
    out = []
    prev = ''
    for u in liste:
        k = 0
        while k < min(len(u), len(prev), 63) and u[k] == prev[k]:
            k += 1
        out.append(B64[k] + u[k:])
        prev = u
    assert all('\n' not in u for u in liste)
    return '\n'.join(out)


def _wrap(txt, n):
    lines = ['']
    for w in txt.split():
        if lines[-1] and len(lines[-1]) + 1 + len(w) > n:
            lines.append(w)
        else:
            lines[-1] = (lines[-1] + ' ' + w).strip()
    return lines


def _short(t, n=78):
    t = (t or '').strip()
    return t if len(t) <= n else t[:n - 1].rstrip() + '…'


# ---------------- geometri for omrissene ----------------
def _chaikin(pts, n=2):
    for _ in range(n):
        q = []
        for i in range(len(pts)):
            a, b = pts[i], pts[(i + 1) % len(pts)]
            q.append((a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25))
            q.append((a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75))
        pts = q
    return pts


def _rdp(pts, eps):
    if len(pts) < 3:
        return pts
    a0, a1 = pts[0]
    ab0, ab1 = pts[-1][0] - a0, pts[-1][1] - a1
    L2 = ab0 * ab0 + ab1 * ab1
    best, bi = -1, 0
    for i in range(1, len(pts) - 1):
        p = pts[i]
        if L2 == 0:
            dd_ = math.dist(p, pts[0])
        else:
            tt = max(0, min(1, _fma(p[1] - a1, ab1, (p[0] - a0) * ab0) / L2))
            dd_ = math.dist(p, (a0 + tt * ab0, a1 + tt * ab1))
        if dd_ > best:
            best, bi = dd_, i
    if best > eps:
        return _rdp(pts[:bi + 1], eps)[:-1] + _rdp(pts[bi:], eps)
    return [pts[0], pts[-1]]


def _clampb(p):
    return (min(max(p[0], X0 - 4), X1 + 4), min(max(p[1], Y0 - 4), Y1 + 4))


def _key(p):
    # Unklemte verdier var numpy-tall (numpy-avrunding); klemte verdier er hele tall og runder likt.
    return (_r1(p[0]), _r1(p[1]))


# ---------------- frastøting (kraftutlegging av noder) ----------------
def _frastot(P, R, P0, iterasjoner, gap, styrke, klem, fast=None, fast_gap=0.0, fast_styrke=0.0):
    """Noder i P (liste av [x, y]) med radius R skyves fra hverandre (og fra faste noder), med fjær mot P0.
    Samme regnestykke og summeringsrekkefølge som numpy-versjonen; par uten overlapp (ledd = 0) hoppes over."""
    n = len(P)
    rmax = max(R) if R else 0.0
    if fast:
        FPx = [q[0] for q in fast[0]]
        FPy = [q[1] for q in fast[0]]
        FR = fast[1]
        frmax = max(FR)
        fcelle = rmax + frmax + fast_gap + 1.0
        fb = collections.defaultdict(list)
        for j in range(len(FPx)):
            fb[(math.floor(FPx[j] / fcelle), math.floor(FPy[j] / fcelle))].append(j)
    celle = 2 * rmax + gap + 1.0
    for _ in range(iterasjoner):
        Px = [p[0] for p in P]
        Py = [p[1] for p in P]
        b = collections.defaultdict(list)
        for j in range(n):
            b[(math.floor(Px[j] / celle), math.floor(Py[j] / celle))].append(j)
        Fx = [0.0] * n
        Fy = [0.0] * n
        for i in range(n):
            xi, yi, ri = Px[i], Py[i], R[i]
            cx, cy = math.floor(xi / celle), math.floor(yi / celle)
            kand = []
            for gx in (cx - 1, cx, cx + 1):
                for gy in (cy - 1, cy, cy + 1):
                    kand.extend(b.get((gx, gy), ()))
            kand.sort()
            sx = sy = 0.0
            for j in kand:
                if j == i:
                    continue
                dx = Px[j] - xi
                dy = Py[j] - yi
                dist = math.sqrt(dx * dx + dy * dy) + 1e-6
                ov = ((ri + R[j]) + gap) - dist
                if ov > 0:
                    sx += ov * styrke * dx / dist
                    sy += ov * styrke * dy / dist
            fx, fy = -sx, -sy
            if fast:
                cx, cy = math.floor(xi / fcelle), math.floor(yi / fcelle)
                kand = []
                for gx in (cx - 1, cx, cx + 1):
                    for gy in (cy - 1, cy, cy + 1):
                        kand.extend(fb.get((gx, gy), ()))
                kand.sort()
                sx = sy = 0.0
                for j in kand:
                    dx = FPx[j] - xi
                    dy = FPy[j] - yi
                    dist = math.sqrt(dx * dx + dy * dy) + 1e-6
                    ov = ((ri + FR[j]) + fast_gap) - dist
                    if ov > 0:
                        sx += ov * fast_styrke * dx / dist
                        sy += ov * fast_styrke * dy / dist
                fx -= sx
                fy -= sy
            Fx[i] = fx + (P0[i][0] - xi) * 0.01
            Fy[i] = fy + (P0[i][1] - yi) * 0.01
        for i in range(n):
            x = Px[i] + Fx[i]
            y = Py[i] + Fy[i]
            lo, hi = klem[i]
            P[i] = [min(max(x, X0 + R[i]), X1 - R[i]), min(max(y, lo), hi)]
    return P


# ---------------- hovedberegning ----------------
def beregn(d):
    """d: dict med omrader, pakker, tjenester, tilganger, eiere, meta, roller, tjenester-detaljer
    (samme form som data/*.json). Returnerer alt som trengs for å lage kartdataene."""
    om, pa, tj, ti, ei, me = d['omrader'], d['pakker'], d['tjenester'], d['tilganger'], d['eiere'], d['meta']
    ro, det = d['roller'], d['tjenester-detaljer']
    P = {p['id']: p for p in pa}
    O = {o['id']: o for o in om}
    HN = me['handlinger']

    def pks(t):
        return [s[6:] for s in ti.get(t, {}) if s.startswith('pakke:')]
    npk = collections.Counter(p for t in tj for p in pks(t))

    # ---- tema ----
    SAER = {o['id'] for o in om if o['gruppe'] == 'Særskilt'}

    def main_theme(t):
        ps = pks(t)
        if not ps:
            return None
        use = [p for p in ps if P[p]['omrade'] not in SAER] or ps
        c = collections.Counter(P[p]['omrade'] for p in use)
        best = max(c.values())
        cand = sorted(o for o in c if c[o] == best)
        cand.sort(key=lambda o: min(npk[p] for p in use if P[p]['omrade'] == o))
        return cand[0]

    def toks(s):
        return re.findall(r'[a-zæøå]+', (s or '').lower())
    TK = {}
    for o in om:
        if o['gruppe'] in ('Særskilt', 'Vergemål'):
            continue
        ws = set(w for w in toks(o['navn']) if len(w) >= 4 and w not in STOP)
        for pid in o.get('pakker') or []:
            if pid in P:
                ws |= set(w for w in toks(P[pid]['navn']) if len(w) >= 5 and w not in STOP)
        TK[o['id']] = sorted(ws)

    def text_theme(t):
        v = tj[t]
        f = det.get(t, {}).get('felt', {})
        kw = ' '.join(k['word'] for k in (f.get('keywords') or []) if isinstance(k, dict))
        words = toks((v['tittel'] or '') + ' ' + (v['beskrivelse'] or '') + ' ' + kw)
        sc = collections.Counter()
        for o, ws in TK.items():
            for w in ws:
                st = w[:max(5, len(w) - 2)]
                if any(x.startswith(st) for x in words):
                    sc[o] += 1
        if not sc:
            return None
        best = max(sc.values())
        return sorted(o for o in sc if sc[o] == best)[0]

    THEME = {}
    KILDE = {}  # 0 pakke, 1 tekst (vår inndeling), 2 uten tema
    for t in tj:
        m = main_theme(t)
        if m:
            THEME[t] = m
            KILDE[t] = 0
            continue
        m = text_theme(t)
        if m:
            THEME[t] = m
            KILDE[t] = 1
            continue
        THEME[t] = 'uten'
        KILDE[t] = 2

    A3 = sorted([t for t in tj if not tj[t]['altinn2']], key=lambda t: _h01(t))
    A2 = sorted([t for t in tj if tj[t]['altinn2']], key=lambda t: _h01(t))
    cnt = collections.Counter(THEME[t] for t in A3)
    TH = sorted(cnt, key=lambda o: -cnt[o])
    K = len(TH)
    TI = {o: i for i, o in enumerate(TH)}

    sim = [[0.0] * K for _ in range(K)]
    for t in A3:
        a = TI[THEME[t]]
        for b in set(P[p]['omrade'] for p in pks(t)):
            if b in TI and TI[b] != a:
                sim[a][TI[b]] += 1
                sim[TI[b]][a] += 1
    for e in ei:
        v = collections.Counter(TI[THEME[t]] for t in e['tjenester'] if not tj[t]['altinn2'])
        ks = list(v)
        for i in ks:
            for j in ks:
                if i < j:
                    s_ = min(v[i], v[j]) * 0.5
                    sim[i][j] += s_
                    sim[j][i] += s_
    nv = [float(cnt[o]) for o in TH]
    simn = [[sim[i][j] / math.sqrt(nv[i] * nv[j]) for j in range(K)] for i in range(K)]

    # ---- sekskantgitter ----
    NC_T = int(len(A3) * 1.075)
    s = math.sqrt((X1 - X0) * (Y1 - Y0) / (NC_T * math.sqrt(3) / 2))
    for _ in range(40):
        cells = []
        rader = []
        dy = s * math.sqrt(3) / 2
        r = 0
        y = Y0 + dy / 2
        while y <= Y1 - dy / 2 + 1e-6:
            x = X0 + s / 2 + (s / 2 if r % 2 else 0)
            rader.append(len(cells))
            while x <= X1 - s / 2 + 1e-6:
                cells.append((x, y))
                x += s
            y += dy
            r += 1
        if len(cells) >= NC_T:
            break
        s *= 0.995
    C = cells
    NC = len(C)
    Cx = [c[0] for c in C]
    Cy = [c[1] for c in C]
    tot = sum(nv)
    cap = [v / tot * NC for v in nv]

    # ---- frø: kraftsimulering der like temaer trekkes sammen ----
    rad = [math.sqrt(c * s * s * 0.866 / math.pi) for c in cap]
    Sx = [0.0] * K
    Sy = [0.0] * K
    order = [0]
    left = set(range(1, K))
    while left:
        j = max(left, key=lambda j: simn[order[-1]][j] + 1e-6 * -j)
        order.append(j)
        left.remove(j)
    for k, i in enumerate(order):
        a = 2 * math.pi * k / K
        Sx[i] = W / 2 + 420 * math.cos(a)
        Sy[i] = H / 2 + 330 * math.sin(a)
    klo = [X0 + min(r_, 300) * 0.6 for r_ in rad]
    khi = [X1 - min(r_, 300) * 0.6 for r_ in rad]
    kloy = [Y0 + min(r_, 300) * 0.6 for r_ in rad]
    khiy = [Y1 - min(r_, 300) * 0.6 for r_ in rad]
    for _ in range(900):
        Fx = [0.0] * K
        Fy = [0.0] * K
        for i in range(K):
            ax = ay = 0.0
            ox = oy = 0.0
            si = simn[i]
            for j in range(K):
                dx = Sx[j] - Sx[i]
                dy_ = Sy[j] - Sy[i]
                dist = math.sqrt(dx * dx + dy_ * dy_) + 1e-6
                rr = (rad[i] + rad[j]) * 0.92
                g = dist - rr
                att = si[j] * (g if g > 0 else 0.0) * 0.02
                ax += att * dx / dist
                ay += att * dy_ / dist
                if j != i:
                    ov = rr - dist
                    if ov > 0:
                        ox += ov * 0.25 * dx / dist
                        oy += ov * 0.25 * dy_ / dist
            Fx[i] = (ax - ox) + (W / 2 - Sx[i]) * 0.002
            Fy[i] = (ay - oy) + (H / 2 - Sy[i]) * 0.002
        for i in range(K):
            Sx[i] = min(max(Sx[i] + Fx[i], klo[i]), khi[i])
            Sy[i] = min(max(Sy[i] + Fy[i], kloy[i]), khiy[i])

    # ---- power-diagram med vekter til hvert tema får sin kapasitet; Lloyd-steg gir kompakte felt ----
    Wt = [0.0] * K
    RK = range(K)
    wfakt = 0.6 * s * s
    capr = [math.sqrt(max(c, 1)) for c in cap]
    for it in range(1400):
        kol = []
        for k in RK:
            sx, sy, w = Sx[k], Sy[k], Wt[k]
            kol.append([(cx - sx) * (cx - sx) + (cy - sy) * (cy - sy) - w for cx, cy in C])
        asg = [min(zip(v, RK))[1] for v in zip(*kol)]
        got = [0] * K
        for a in asg:
            got[a] += 1
        for k in RK:
            Wt[k] += wfakt * (cap[k] - got[k]) / capr[k]
        if it % 10 == 5 and it < 1100:
            sumx = [0.0] * K
            sumy = [0.0] * K
            first = [True] * K
            for i, a in enumerate(asg):
                if first[a]:
                    sumx[a] = Cx[i]
                    sumy[a] = Cy[i]
                    first[a] = False
                else:
                    sumx[a] += Cx[i]
                    sumy[a] += Cy[i]
            for k in RK:
                if got[k]:
                    Sx[k] = Sx[k] * 0.6 + (sumx[k] / got[k]) * 0.4
                    Sy[k] = Sy[k] * 0.6 + (sumy[k] / got[k]) * 0.4
    need = [cnt[o] for o in TH]

    # naboer i gitteret
    lim = s * 1.1
    radlengde = max(b - a for a, b in zip(rader, rader[1:] + [NC]))
    vindu = 2 * radlengde + 2
    NB = []
    for i in range(NC):
        nb_ = []
        for j in range(max(0, i - vindu), min(NC, i + vindu + 1)):
            dx = Cx[i] - Cx[j]
            dy_ = Cy[i] - Cy[j]
            dd = math.sqrt(dx * dx + dy_ * dy_)
            if dd > 0 and dd < lim:
                nb_.append(j)
        NB.append(nb_)

    # rett opp underskudd: ta nabocelle fra et tema med overskudd
    for _ in range(5000):
        got = [0] * K
        for a in asg:
            got[a] += 1
        short = [k for k in RK if got[k] < need[k]]
        if not short:
            break
        k = short[0]
        best = None
        for i in range(NC):
            if asg[i] != k:
                continue
            for j in NB[i]:
                o = asg[j]
                if o != k and got[o] > need[o]:
                    dx = Cx[j] - Sx[k]
                    dy_ = Cy[j] - Sy[k]
                    dj = dx * dx + dy_ * dy_
                    if best is None or dj < best[0]:
                        best = (dj, j)
        if best is None:
            cand = [j for j in range(NC) if asg[j] != k and got[asg[j]] > need[asg[j]]]
            j = min(cand, key=lambda j: (Cx[j] - Sx[k]) * (Cx[j] - Sx[k]) + (Cy[j] - Sy[k]) * (Cy[j] - Sy[k]))
            best = (0, j)
        asg[best[1]] = k
    got = [0] * K
    for a in asg:
        got[a] += 1
    assert all(got[k] >= need[k] for k in RK), (got, need)

    # tomme celler: overskuddet i hvert tema tas fra grensen (stille renner mellom temaene)
    foreign = [sum(1 for j in NB[i] if asg[j] != asg[i]) + (6 - len(NB[i])) * 0.5 for i in range(NC)]
    empty = [False] * NC
    for k in RK:
        idx = [i for i in range(NC) if asg[i] == k]
        idx.sort(key=lambda i: (-foreign[i], _h01(str(i), 'e')))
        for i in idx[:got[k] - need[k]]:
            empty[i] = True

    # tjenester til celler innen tema: deterministisk stokking
    pos = {}
    for k, o in enumerate(TH):
        cs = [i for i in range(NC) if asg[i] == k and not empty[i]]
        cs.sort(key=lambda i: _h01(str(i), 'c'))
        ts = sorted([t for t in A3 if THEME[t] == o], key=lambda t: _h01(t, 'p'))
        for t, i in zip(ts, cs):
            jx = (_h01(t, 'jx') - 0.5) * s * 0.34
            jy = (_h01(t, 'jy') - 0.5) * s * 0.34
            pos[t] = (_r1(Cx[i] + jx), _r1(Cy[i] + jy))
    assert len(pos) == len(A3)

    # ---- temafelt som omriss ----
    R_ = s / math.sqrt(3)
    HEXV = [(R_ * math.cos(math.radians(90 + 60 * j)), R_ * math.sin(math.radians(90 + 60 * j))) for j in range(6)]
    REG = []
    for k, o in enumerate(TH):
        cs = [i for i in range(NC) if asg[i] == k]
        es = set()
        for i in cs:
            vs = [_key(_clampb((Cx[i] + vx, Cy[i] + vy))) for vx, vy in HEXV]
            for j in range(6):
                es.add((vs[j], vs[(j + 1) % 6]))
        bd = [e for e in es if (e[1], e[0]) not in es and e[0] != e[1]]
        nxt = collections.defaultdict(list)
        for a, b in bd:
            nxt[a].append(b)
        used = set()
        loops = []
        for a, b in bd:
            if (a, b) in used:
                continue
            loop = [a]
            cur = (a, b)
            while cur not in used:
                used.add(cur)
                loop.append(cur[1])
                cands = [c for c in nxt[cur[1]] if (cur[1], c) not in used]
                if not cands:
                    break
                cur = (cur[1], cands[0])
            if len(loop) > 3:
                loops.append(loop[:-1])
        dpath = ''
        for lp in loops:
            sm = _chaikin(lp, 2)
            sm = _rdp(sm + [sm[0]], 0.9)[:-1]
            if len(sm) < 3:
                continue
            ip = [(int(round(x)), int(round(y))) for x, y in sm]
            t = ''
            for a, b in zip(ip, ip[1:]):
                q = '%d%s%d' % (b[0] - a[0], ' ' if b[1] - a[1] >= 0 else '', b[1] - a[1])
                t += q if (not t or q[0] == '-') else ' ' + q
            dpath += 'M%d %dl' % ip[0] + t + 'z'
        inside = set(cs)
        dist = {}
        frontier = [i for i in cs if any(asg[j] != k for j in NB[i]) or len(NB[i]) < 6]
        for i in frontier:
            dist[i] = 0
        q = list(frontier)
        while q:
            nq = []
            for i in q:
                for j in NB[i]:
                    if j in inside and j not in dist:
                        dist[j] = dist[i] + 1
                        nq.append(j)
            q = nq
        mx = my = 0.0
        for n_, i in enumerate(cs):
            if n_ == 0:
                mx, my = Cx[i], Cy[i]
            else:
                mx += Cx[i]
                my += Cy[i]
        cen = (mx / len(cs), my / len(cs))
        li = max(cs, key=lambda i: (dist.get(i, 0) * 3 - math.dist(C[i], cen) / s * 0.8))
        xs = [Cx[i] for i in cs]
        ys = [Cy[i] for i in cs]
        REG.append({'d': dpath, 'lx': round(Cx[li], 1), 'ly': round(Cy[li], 1),
                    'cx': round(cen[0], 1), 'cy': round(cen[1], 1), 'depth': dist.get(li, 0),
                    'x0': round(min(xs)), 'x1': round(max(xs)), 'y0': round(min(ys)), 'y1': round(max(ys))})
    # toner: grådig fargelegging så naboer får ulik tone
    adj = collections.defaultdict(set)
    for i in range(NC):
        for j in NB[i]:
            if asg[i] != asg[j]:
                adj[asg[i]].add(asg[j])
    tint = {}
    for k in sorted(RK, key=lambda k: -len(adj[k])):
        usedc = {tint[j] for j in adj[k] if j in tint}
        tint[k] = next((c for c in range(TINTER) if c not in usedc), 0)

    # ---- Altinn 2: egen kantsone under hovedkartet ----
    thx = {o: REG[TI[o]]['cx'] for o in TH}
    a2s = sorted(A2, key=lambda t: (thx.get(THEME[t], W + 1), _h01(t)))
    nA2 = len(a2s)
    if nA2:
        s2 = math.sqrt((X1 - X0) * (BY1 - BY0) / (nA2 * 1.04))
        rows = max(1, int((BY1 - BY0) / (s2 * 0.866)))
        cols = math.ceil(nA2 / rows)
        sx = (X1 - X0) / cols
        sy = (BY1 - BY0) / rows
        for i, t in enumerate(a2s):
            c, r_ = divmod(i, rows)
            x = X0 + sx * (c + 0.5) + (sx * 0.25 if r_ % 2 else -sx * 0.25) * 0.0 + (_h01(t, 'jx') - 0.5) * sx * 0.3
            y = BY0 + sy * (r_ + 0.5) + (_h01(t, 'jy') - 0.5) * sy * 0.3
            pos[t] = (round(x, 1), round(y, 1))

    # ---- dimensjoner: tjenesteeiere og pakker ----
    SV = A3 + a2s
    SI = {t: i for i, t in enumerate(SV)}
    EV = [e for e in ei if e['tjenester']]
    EV.sort(key=lambda e: -len([t for t in e['tjenester'] if not tj[t]['altinn2']]))
    pk_svcs = collections.defaultdict(list)
    for t in SV:
        for s_, a in ti.get(t, {}).items():
            if s_.startswith('pakke:'):
                pk_svcs[s_[6:]].append((t, a))
    PV = [p for p in pa if pk_svcs[p['id']]]
    PV.sort(key=lambda p: -len([1 for t, a in pk_svcs[p['id']] if not tj[t]['altinn2']]))

    def cen_(ts):
        # I N6 var plassene til Altinn 3-tjenester numpy-tall (vanlig summering i sum()) og plassene til
        # Altinn 2-tjenester Python-tall (kompensert summering); ts er alltid bare den ene sorten.
        sm = _py_sum if tj[ts[0]]['altinn2'] else _plain_sum
        return sm(pos[t][0] for t in ts) / len(ts), sm(pos[t][1] for t in ts) / len(ts)
    nodes = []  # [type, id, x, y, r, i hovedkartet]
    for e in EV:
        a3 = [t for t in e['tjenester'] if not tj[t]['altinn2']]
        ts = a3 or e['tjenester']
        x, y = cen_(ts)
        nodes.append(['e', e['id'], x, y, 5 + 1.5 * math.sqrt(len(ts)), bool(a3)])
    for p in PV:
        a3 = [t for t, a in pk_svcs[p['id']] if not tj[t]['altinn2']]
        ts = a3 or [t for t, a in pk_svcs[p['id']]]
        x, y = cen_(ts)
        nodes.append(['p', p['id'], x, y, 5 + 0.75 * math.sqrt(len(ts)), bool(a3)])
    NP = [[n[2], n[3]] for n in nodes]
    NR = [n[4] for n in nodes]
    NP0 = [list(q) for q in NP]
    klem = [((Y0 + NR[i], Y1 - NR[i]) if n[5] else (BY0 + NR[i], BY1 - NR[i])) for i, n in enumerate(nodes)]
    NP = _frastot(NP, NR, NP0, 500, 7, 0.35, klem)
    for i, n in enumerate(nodes):
        n[2], n[3] = round(NP[i][0], 1), round(NP[i][1], 1)

    # ---- roller (regler rolle -> tjeneste og rolle -> pakke), lagt ut med pakker og eiere holdt fast ----
    PI = {p['id']: j for j, p in enumerate(PV)}
    r_svcs = collections.defaultdict(list)
    for t in SV:
        for s_, a in ti.get(t, {}).items():
            if s_.startswith('rolle:'):
                r_svcs[s_[6:]].append((t, a))
    RV = [r_ for r_ in ro if r_svcs[r_['id']] or any(p in PI for p in r_['pakker'])]

    def r_a3(r_):
        return [t for t, a in r_svcs[r_['id']] if not tj[t]['altinn2']]
    RV.sort(key=lambda r_: (r_['altinn2'], -len(r_a3(r_)), -len(r_svcs[r_['id']]), r_['navn']))
    rnodes = []
    for r_ in RV:
        a3 = r_a3(r_)
        al = [t for t, a in r_svcs[r_['id']]]
        pp = [nodes[len(EV) + PI[p]] for p in r_['pakker'] if p in PI]
        pm = [q for q in pp if q[5]]
        if a3:
            x, y = cen_(a3)
            main = True
            n_ = len(a3)
        elif pm:
            x = _py_sum(q[2] for q in pm) / len(pm)
            y = _py_sum(q[3] for q in pm) / len(pm)
            main = True
            n_ = len(al) or len(pm)
        elif al:
            x, y = cen_(al)
            main = False
            n_ = len(al)
        else:
            x = _py_sum(q[2] for q in pp) / len(pp)
            y = _py_sum(q[3] for q in pp) / len(pp)
            main = False
            n_ = len(pp)
        rnodes.append([x, y, 5 + 0.75 * math.sqrt(n_), main])
    FP = [[n[2], n[3]] for n in nodes]
    FR = [n[4] for n in nodes]
    RP = [[n[0], n[1]] for n in rnodes]
    RR = [n[2] for n in rnodes]
    RP0 = [list(q) for q in RP]
    klem = [((Y0 + RR[i], Y1 - RR[i]) if n[3] else (BY0 + RR[i], BY1 - RR[i])) for i, n in enumerate(rnodes)]
    RGAP = 44  # romslig avstand mellom rollenoder, så lenkene til nabo-roller kan treffes hver for seg
    if RP:
        RP = _frastot(RP, RR, RP0, 600, RGAP, 0.35, klem, fast=(FP, FR), fast_gap=8, fast_styrke=0.5)

    # ---- lesbare handlingsnavn ----
    def readable(a):
        if a in ACT_NB:
            return ACT_NB[a]
        if HN.get(a, a) != a:
            return HN[a]
        ws = re.sub(r'([a-zæøå0-9])([A-ZÆØÅ])', r'\1 \2', a).replace('-', ' ').replace('_', ' ').split()
        ws = [WORD_NB.get(w.lower(), w.lower()) for w in ws]
        t = ' '.join(w for w in ws if w)
        return (t[:1].upper() + t[1:]) if t else a

    return {
        'd': d, 'P': P, 'O': O, 'THEME': THEME, 'KILDE': KILDE, 'TH': TH, 'cnt': cnt, 'A3': A3, 'a2s': a2s,
        'pos': pos, 'REG': REG, 'tint': tint, 'EV': EV, 'PV': PV, 'RV': RV, 'nodes': nodes, 'rnodes': rnodes,
        'RP': RP, 'pk_svcs': pk_svcs, 'r_svcs': r_svcs, 'readable': readable, 's': s, 'NC': NC,
    }


# ---------------- data til klienten ----------------
def lag_data(L, med_a2):
    """Kartdata i samme form som i N6 (pluss id-er, omriss og filterfelt).
    med_a2=False: bare det som ikke er Altinn 2 (ingen Altinn 2-tjenester, -roller, -tilganger eller felt).
    med_a2=True: alt, identisk med N6s data."""
    d = L['d']
    tj, ti, ro, om = d['tjenester'], d['tilganger'], d['roller'], d['omrader']
    P, O, THEME, TH, cnt, pos = L['P'], L['O'], L['THEME'], L['TH'], L['cnt'], L['pos']
    readable = L['readable']
    A3 = L['A3']
    SV = A3 + L['a2s'] if med_a2 else list(A3)
    SI = {t: i for i, t in enumerate(SV)}
    nodes = L['nodes']
    nE = len(L['EV'])
    ecoord = {n[1]: n for n in nodes[:nE]}
    pcoord = {n[1]: n for n in nodes[nE:]}
    rcoord = {r_['id']: (L['RP'][j], L['rnodes'][j][3]) for j, r_ in enumerate(L['RV'])}

    def i_sv(t):
        return t in SI
    pk_svcs = {p: [x for x in v if i_sv(x[0])] for p, v in L['pk_svcs'].items()}
    EV = [e for e in L['EV'] if any(i_sv(t) for t in e['tjenester'])]
    PV = [p for p in L['PV'] if pk_svcs.get(p['id'])]
    PI = {p['id']: j for j, p in enumerate(PV)}
    if med_a2:
        RV = list(L['RV'])
    else:
        # Som i API-et: Altinn 2-roller og ukjente rollekoder som bare finnes på grunn av Altinn 2-tjenester er ikke med.
        alle = collections.defaultdict(list)
        for t, m in ti.items():
            for k in m:
                if k.startswith('rolle:'):
                    alle[k[6:]].append(t)
        a2avledet = {r_['id'] for r_ in ro if not r_['altinn2'] and r_['kilde'] == 'Ukjent' and not r_.get('pakker')
                     and alle[r_['id']] and all(tj.get(t, {}).get('altinn2') for t in alle[r_['id']])}
        RV = [r_ for r_ in L['RV'] if not r_['altinn2'] and r_['id'] not in a2avledet
              and (any(i_sv(t) for t, a in L['r_svcs'][r_['id']]) or any(p in PI for p in r_['pakker']))]
    RIDS = {r_['id'] for r_ in RV}
    r_svcs = {r_['id']: [x for x in L['r_svcs'][r_['id']] if i_sv(x[0])] for r_ in RV}

    # handlinger
    acts_brukt = set(x for t in SV for s_ in ti.get(t, {}) for x in ti[t][s_]
                     if not s_.startswith('rolle:') or s_[6:] in RIDS)
    HNB = {a: readable(a) for a in acts_brukt}
    ACTS = []
    AI = {}

    def combo(alist):
        lab = ' · '.join(HNB.get(a) or readable(a) for a in sorted(alist, key=lambda a: (ORD + [a]).index(a)))
        k = lab + '|' + str(len(alist))
        if k not in AI:
            AI[k] = len(ACTS)
            ACTS.append([lab, len(alist)])
        return AI[k]

    EI = {e['id']: i for i, e in enumerate(EV)}
    TYL = sorted(set(TY.get(tj[t]['type'], tj[t]['type']) for t in SV))
    TYI = {x: i for i, x in enumerate(TYL)}
    TH2 = list(TH)
    if med_a2:
        TH2 += sorted(set(THEME[t] for t in L['a2s']) - set(TH))
    TH2 += sorted(set(P[p['id']]['omrade'] for p in PV) - set(TH2), key=lambda o: O[o]['navn'])
    TI2 = {o: i for i, o in enumerate(TH2)}

    def tname(o):
        return 'Uten tema' if o == 'uten' else O[o]['navn']
    eier_of = {}
    for e in EV:
        for t in e['tjenester']:
            eier_of[t] = EI[e['id']]
    xy = []
    for t in SV:
        xy += [int(round(pos[t][0] * 10)), int(round(pos[t][1] * 10))]
    WL = sorted(set(tj[t]['lenke'] for t in SV if tj[t].get('lenke')))
    wsv = [i for i, t in enumerate(SV) if tj[t].get('lenke')]
    asv = [i for i, t in enumerate(SV) if tj[t].get('altinnApp')]

    def stripw(u):
        return u[8:] if u.startswith('https://') else u
    WLs = sorted(set(stripw(u) for u in WL))
    WLSI = {u: i for i, u in enumerate(WLs)}
    ASs = sorted(set(tj[SV[i]]['altinnApp'] for i in asv))
    ASI = {u: i for i, u in enumerate(ASs)}
    EXT = {'w': fcode(WLs), 'wi': enc_set(wsv), 'wu': enc([WLSI[stripw(tj[SV[i]]['lenke'])] for i in wsv]),
           'ai': enc_set(asv), 'a': fcode(ASs), 'au': enc([ASI[tj[SV[i]]['altinnApp']] for i in asv])}
    REG = L['REG']
    DATA = {'nA3': len(A3), 'W': W, 'H': H}
    if med_a2:
        DATA['HB'] = HB
    DATA.update({
        'th': [[tname(o), _wrap(tname(o), 22 if cnt.get(o, 0) >= 60 else 16), cnt.get(o, 0), GR.index(O[o]['gruppe']) if o in O else -1] for o in TH2],
        'gr': GR,
        'reg': [[r['lx'], r['ly'], r['depth'], r['x0'], r['x1'], r['y0'], r['y1']] for r in REG],
        's': {
            'n': [(tj[t]['tittel'] or '').strip() for t in SV],
            'xy': enc(xy),
            't': enc([TI2[THEME[t]] for t in SV]),
            'e': enc([eier_of.get(t, -1) + 1 for t in SV]),
            # ressurstype og temakilde i ett tegn: type * 3 + kilde (0 pakke, 1 tekst, 2 uten tema)
            'ty': enc([TYI[TY.get(tj[t]['type'], tj[t]['type'])] * 3 + L['KILDE'][t] for t in SV]),
            # tjenester som kan delegeres enkeltvis (enkelttilganger; Vis: Enkelttilganger). Påvirker ikke plassene.
            'i': enc_set([i for i, t in enumerate(SV) if tj[t].get('enkeltvis')]),
        },
        'ty': TYL,
        'e': [[e['navn'], ecoord[e['id']][2], ecoord[e['id']][3]] for e in EV],
        'p': [], 'acts': ACTS, 'x': EXT,
    })
    for p in PV:
        n = pcoord[p['id']]
        lst = sorted(pk_svcs[p['id']], key=lambda x: SI[x[0]])
        DATA['p'].append([p['navn'], n[2], n[3], O[p['omrade']]['navn'], enc_set([SI[t] for t, a in lst]),
                          enc([combo(a) for t, a in lst]), TI2[p['omrade']]])
    # roller: standardhandlinger per tjeneste (vanligste blant tjenestens rolleregler) + unntak per rolle
    rc_cnt = collections.Counter()
    svc_def = {}
    for t in SV:
        ss = [combo(a) for s_, a in ti.get(t, {}).items() if s_.startswith('rolle:') and s_[6:] in RIDS]
        if ss:
            c_ = collections.Counter(ss)
            svc_def[t] = max(sorted(c_), key=lambda k: c_[k])
            rc_cnt.update(ss)
    RCA = [k for k, _ in rc_cnt.most_common()]
    RCI = {k: i for i, k in enumerate(RCA)}
    DATA['rca'] = RCA
    DATA['rd'] = enc([RCI[svc_def[t]] + 1 if t in svc_def else 0 for t in SV])
    DATA['rk'] = sorted(set(r_['kilde'] for r_ in RV))
    RKI = {k: i for i, k in enumerate(DATA['rk'])}
    DATA['r'] = []
    for r_ in RV:
        lst = sorted(r_svcs[r_['id']], key=lambda x: SI[x[0]])
        exc = []
        prev = -1
        for k, (t, a) in enumerate(lst):
            c_ = combo(a)
            if c_ != svc_def[t]:
                exc += [k - prev - 1, RCI[c_]]
                prev = k
        (rx, ry), main = rcoord[r_['id']]
        DATA['r'].append([r_['navn'], round(rx, 1), round(ry, 1), (1 if r_['altinn2'] else 0) + (2 if main else 0),
                          RKI[r_['kilde']], enc_set([PI[p] for p in r_['pakker'] if p in PI]), enc_set([SI[t] for t, a in lst]), enc(exc)])

    # ---- tillegg for Navigatøren (ikke i N6) ----
    gtype = {o['id']: o.get('gruppetype') or '' for o in om}
    kilde = collections.Counter(L['KILDE'][t] for t in A3)
    DATA['id'] = {'s': SV, 'p': [p['id'] for p in PV], 'e': [e['id'] for e in EV], 'r': [r_['id'] for r_ in RV], 'th': TH2}
    DATA['regd'] = [r['d'] for r in REG]          # omriss av temafeltene (SVG-sti, samme rekkefølge som reg/th)
    DATA['regt'] = [L['tint'][k] for k in range(len(REG))]  # tone 0–4 per temafelt (farge fra fargetemaet)
    DATA['thg'] = [gtype.get(o, '') for o in TH2]  # gruppetype (Organisasjon/Person) per tema, for «Gjelder for»
    DATA['tema'] = {'antall': len(TH), 'pakke': kilde[0], 'tekst': kilde[1], 'uten': kilde[2]}
    return DATA


def lag_kart(d):
    """Returnerer (standard, med Altinn 2) som dict-er klare for json.dump."""
    L = beregn(d)
    return lag_data(L, False), lag_data(L, True)
