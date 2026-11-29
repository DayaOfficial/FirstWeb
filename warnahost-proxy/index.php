<?php
/**
 * DayaMart Reverse Proxy
 * 
 * File ini dipasang di shared hosting WarnaHost (cPanel).
 * Semua request ke dayamartofficial.my.id akan di-forward ke Vercel.
 * 
 * GANTI $VERCEL_HOST dengan subdomain Vercel kamu.
 */

// ═══════════════════════════════════════════════════════
// KONFIGURASI — GANTI SESUAI DEPLOYMENT KAMU
// ═══════════════════════════════════════════════════════
$VERCEL_HOST = 'dayamart.vercel.app'; // <-- GANTI dengan subdomain Vercel kamu
$TIMEOUT     = 30; // detik

// ═══════════════════════════════════════════════════════
// JANGAN EDIT DI BAWAH INI
// ═══════════════════════════════════════════════════════

$method  = $_SERVER['REQUEST_METHOD'];
$path    = $_SERVER['REQUEST_URI'];
$url     = "https://{$VERCEL_HOST}{$path}";

// Forward request headers
$reqHeaders = [];
foreach (getallheaders() as $key => $val) {
    $lower = strtolower($key);
    // Skip host (akan diset manual) dan beberapa header yang tidak perlu
    if (in_array($lower, ['host', 'connection', 'accept-encoding', 'transfer-encoding'])) continue;
    $reqHeaders[] = "{$key}: {$val}";
}
// Set host header ke Vercel
$reqHeaders[] = "Host: {$VERCEL_HOST}";
// Forward client IP
$reqHeaders[] = "X-Forwarded-For: " . ($_SERVER['REMOTE_ADDR'] ?? '');
$reqHeaders[] = "X-Forwarded-Proto: " . (isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off' ? 'https' : 'http');
$reqHeaders[] = "X-Real-IP: " . ($_SERVER['REMOTE_ADDR'] ?? '');

// Read request body for POST/PUT/PATCH
$body = null;
if (in_array($method, ['POST', 'PUT', 'PATCH', 'DELETE'])) {
    $body = file_get_contents('php://input');
}

// cURL request ke Vercel
$ch = curl_init($url);
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HEADER         => true,
    CURLOPT_FOLLOWLOCATION => true,
    CURLOPT_MAXREDIRS      => 5,
    CURLOPT_TIMEOUT        => $TIMEOUT,
    CURLOPT_CONNECTTIMEOUT => 10,
    CURLOPT_CUSTOMREQUEST  => $method,
    CURLOPT_HTTPHEADER     => $reqHeaders,
    CURLOPT_SSL_VERIFYPEER => true,
    CURLOPT_ENCODING       => '', // auto-decode gzip/br
]);

if ($body !== null && strlen($body) > 0) {
    curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
}

$response = curl_exec($ch);

if (curl_errno($ch)) {
    http_response_code(502);
    header('Content-Type: text/html; charset=UTF-8');
    echo '<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head><body>';
    echo '<h1>502 Bad Gateway</h1>';
    echo '<p>Gagal menghubungi server backend. Coba lagi nanti.</p>';
    echo '</body></html>';
    curl_close($ch);
    exit;
}

$httpCode   = curl_getinfo($ch, CURLINFO_HTTP_CODE);
$headerSize = curl_getinfo($ch, CURLINFO_HEADER_SIZE);
curl_close($ch);

$resHeaders = substr($response, 0, $headerSize);
$resBody    = substr($response, $headerSize);

// Set HTTP status code
http_response_code($httpCode);

// Forward response headers
$headerLines = explode("\r\n", $resHeaders);
$skipHeaders = ['transfer-encoding', 'connection', 'keep-alive', 'content-encoding', 'content-length'];

foreach ($headerLines as $line) {
    if (empty(trim($line))) continue;
    if (strpos($line, 'HTTP/') === 0) continue; // skip status line

    $colonPos = strpos($line, ':');
    if ($colonPos === false) continue;

    $headerName = strtolower(substr($line, 0, $colonPos));
    if (in_array($headerName, $skipHeaders)) continue;

    // Rewrite set-cookie domain jika ada
    if ($headerName === 'set-cookie') {
        $line = str_replace("domain={$VERCEL_HOST}", "domain=dayamartofficial.my.id", $line);
    }

    header($line, false);
}

// Output body
echo $resBody;
