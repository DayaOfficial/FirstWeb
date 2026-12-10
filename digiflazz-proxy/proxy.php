<?php
/**
 * Digiflazz Static-IP Proxy for cPanel / Shared Web Hosting (e.g. WarnaHost).
 *
 * Upload file ini ke public_html (misal: https://domainanda.com/proxy.php
 * atau subdomain khusus https://proxy.domainanda.com/proxy.php).
 *
 * WAJIB: Ubah PROXY_SECRET di bawah (atau samakan dengan DIGIFLAZZ_PROXY_SECRET /
 * kolom "Proxy Secret" di Panel Owner -> Koneksi & API).
 */

$PROXY_SECRET = getenv('PROXY_SECRET') ?: 'daya-proxy-secret-2026';

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Proxy-Secret');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

function get_bearer_or_secret_header() {
    if (!empty($_SERVER['HTTP_X_PROXY_SECRET'])) {
        return trim($_SERVER['HTTP_X_PROXY_SECRET']);
    }
    $auth = '';
    if (!empty($_SERVER['HTTP_AUTHORIZATION'])) {
        $auth = $_SERVER['HTTP_AUTHORIZATION'];
    } elseif (!empty($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) {
        $auth = $_SERVER['REDIRECT_HTTP_AUTHORIZATION'];
    } elseif (function_exists('getallheaders')) {
        $headers = getallheaders();
        foreach ($headers as $k => $v) {
            if (strtolower($k) === 'x-proxy-secret') {
                return trim($v);
            }
            if (strtolower($k) === 'authorization') {
                $auth = $v;
            }
        }
    }
    if (stripos($auth, 'Bearer ') === 0) {
        return trim(substr($auth, 7));
    }
    return '';
}

$providedSecret = get_bearer_or_secret_header();

// Health check & cek outbound IP hosting (gunakan ?check_ip=1 + header secret)
if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $out = [
        'ok' => true,
        'service' => 'digiflazz-proxy-php',
        'server_addr' => $_SERVER['SERVER_ADDR'] ?? null,
        'time' => gmdate('c'),
    ];
    if (!empty($_GET['check_ip'])) {
        if ($PROXY_SECRET && !hash_equals($PROXY_SECRET, $providedSecret)) {
            http_response_code(401);
            echo json_encode(['error' => 'Unauthorized']);
            exit;
        }
        $ch = curl_init('https://api.ipify.org?format=json');
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 5,
            CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4,
        ]);
        $ipRes = curl_exec($ch);
        curl_close($ch);
        $ipJson = $ipRes ? json_decode($ipRes, true) : null;
        $out['outbound_ip'] = $ipJson['ip'] ?? null;
    }
    echo json_encode($out);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['error' => 'Method not allowed']);
    exit;
}

if ($PROXY_SECRET && !hash_equals($PROXY_SECRET, $providedSecret)) {
    http_response_code(401);
    echo json_encode(['error' => 'Unauthorized']);
    exit;
}

$rawBody = file_get_contents('php://input');
$payload = json_decode($rawBody, true);
if (!is_array($payload)) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid JSON']);
    exit;
}

$url = $payload['url'] ?? '';
$data = $payload['data'] ?? null;

if (!is_string($url) || strpos($url, 'https://api.digiflazz.com/') !== 0) {
    http_response_code(400);
    echo json_encode(['error' => 'Only Digiflazz URLs allowed']);
    exit;
}

$ch = curl_init($url);
curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_POSTFIELDS => json_encode($data),
    CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_CONNECTTIMEOUT => 5,
    CURLOPT_TIMEOUT => 12,
    CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4,
]);

$response = curl_exec($ch);
$httpCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
$curlErr = curl_error($ch);
curl_close($ch);

if ($response === false) {
    http_response_code(502);
    echo json_encode(['error' => 'Proxy curl error: ' . $curlErr]);
    exit;
}

http_response_code($httpCode > 0 ? $httpCode : 200);
echo $response;
