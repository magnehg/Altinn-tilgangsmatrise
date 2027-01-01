<?php
/**
 * Ruter for PHPs innebygde utviklingsserver (ikke for produksjon; bruk Apache og .htaccess der):
 *   php -S 127.0.0.1:8765 -t navigator navigator/router.php
 * Sender /api/* til api/index.php, nekter verktoy/, data/, lagring/ og konfig/, leverer index.html med sikkerhetshodene
 * (CSP m.fl.), og serverer øvrige filer som de er.
 */
// Ikke parse_url: den tolker «//data/meta.json» som vert «data» og sti «/meta.json».
$sti = rawurldecode(explode('?', $_SERVER['REQUEST_URI'] ?? '/', 2)[0]) ?: '/';
// Slå sammen doble skråstreker («//data/…»), ellers kunne sperrene under omgås.
$sti = preg_replace('#/+#', '/', $sti);

// s og \z: et kodet linjeskift (%0A) skal følge med til API-et og avvises der, ikke kuttes bort.
if (preg_match('#^/api(?:/(.*))?\z#s', $sti, $m) && !str_starts_with($sti, '/api/index.php')) {
    $_SERVER['PATH_INFO'] = '/' . ($m[1] ?? '');
    $_SERVER['SCRIPT_NAME'] = '/api/index.php';
    require __DIR__ . '/api/index.php';
    return true;
}
if (preg_match('#(^|/)(verktoy|data|lagring|konfig)(/|$)#i', $sti) || preg_match('#/\.#', $sti)
    || preg_match('#\.(py|md|php|ser|tmp|eksempel|logg|json\.tmp)$#', $sti) && $sti !== '/api/index.php') {
    http_response_code(403);
    header('Content-Type: text/plain; charset=utf-8');
    echo "Ingen tilgang.\n";
    return true;
}
if ($sti === '/api/index.php') {
    require __DIR__ . '/api/index.php';
    return true;
}
// Selve siden leveres herfra med de samme sikkerhetshodene som i .htaccess og nginx.conf.eksempel (test-api.php
// sjekker at de er like), så nettlesertestene kjører med samme CSP som i drift. Statiske filer får ikke hodene:
// den innebygde serveren dropper hoder satt i ruteren når den leverer en fil selv.
// Adressene side.php svarer på (samme liste som i .htaccess).
$side = preg_match('#^/(|index\.html|sitemap\.xml|robots\.txt|(pakke|tjeneste|rolle|eier|omrade|omrader|pakker|tjenester|rolleliste|enkelttilganger|sammenlign|figurer|datakart|endringer|sok|tips|om|virksomhet|pakkestatus|kontakt|personvern|vilkar|tilgjengelighet)(/.*)?)\z#s', $sti) === 1
    || !preg_match('#^/(api|assets)(/|$)|\.#', $sti) && !file_exists(__DIR__ . $sti); // ukjente adresser får feilsiden, med status 404
if ($side || $sti === '/index.html') {
    foreach ([
        'Content-Security-Policy' => "default-src 'self'; script-src 'self' 'sha256-V3wdtnWDUaUPfgjhhHI0ECki8HxR0m1m0wvVGXzfCn8=' https://www.googletagmanager.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https://*.google-analytics.com https://*.googletagmanager.com; connect-src 'self' https://*.analytics.google.com https://*.google-analytics.com https://*.googletagmanager.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
        'X-Content-Type-Options' => 'nosniff',
        'X-Frame-Options' => 'DENY',
        'Referrer-Policy' => 'same-origin',
        'Permissions-Policy' => 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
        'Cross-Origin-Opener-Policy' => 'same-origin',
    ] as $navn => $verdi) {
        header("$navn: $verdi");
    }
    if ($side) {
        $_SERVER['SCRIPT_NAME'] = '/side.php';
        require __DIR__ . '/side.php';
        return true;
    }
    header('Content-Type: text/html; charset=utf-8');
    readfile(__DIR__ . '/index.html');
    return true;
}
return false; // la den innebygde serveren levere statiske filer (index.html, assets/ …)
