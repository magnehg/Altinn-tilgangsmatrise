<?php
/**
 * Ruter for PHPs innebygde utviklingsserver (ikke for produksjon; bruk Apache og .htaccess der):
 *   php -S 127.0.0.1:8765 -t navigator navigator/router.php
 * Sender /api/* til api/index.php, nekter verktoy/, data/, lagring/ og konfig/, og serverer øvrige filer som de er.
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
return false; // la den innebygde serveren levere statiske filer (index.html, assets/ …)
