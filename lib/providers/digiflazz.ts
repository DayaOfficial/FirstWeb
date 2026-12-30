import crypto from 'crypto';
import { getDigiflazz, fetchJson, getServerOutboundIp, getProxyOutboundIp, type DigiflazzFetchMeta } from '@/lib/server-config';

const BASE = 'https://api.digiflazz.com/v1';

/**
 * Hilangkan prefix namespace DB (`df:`) agar kode SKU asli siap dikirim ke API Digiflazz.
 */
export function normalizeDigiflazzSku(code?: string | null): string {
  return String(code || '').replace(/^df:/i, '').trim();
}

export function isDigiflazzKeyError(rc?: string | null, message?: string | null): boolean {
  const rcStr = String(rc || '').trim();
  const msgLower = String(message || '').toLowerCase();
  return (
    rcStr === '41' ||
    rcStr === '44' ||
    rcStr === '45' ||
    msgLower.includes('signature') ||
    msgLower.includes('development') ||
    msgLower.includes('production') ||
    msgLower.includes('ip tidak') ||
    msgLower.includes('api key') ||
    msgLower.includes('apikey')
  );
}

function maskKeyPreview(key: string): string {
  if (!key) return '-';
  if (key.length <= 8) return `${key.slice(0, 2)}...(${key.length})`;
  return `${key.slice(0, 6)}...${key.slice(-3)} (${key.length}c)`;
}

export interface DigiflazzBalanceCheckResult {
  ok: boolean;
  configured: boolean;
  balance: number;
  username: string;
  usernameSource: string;
  keyLabel?: string;
  triedKeys: string[];
  rc?: string;
  error?: string;
  hint?: string;
  outboundIp?: string | null;
  transport?: DigiflazzFetchMeta;
  raw?: unknown;
}

/**
 * Cek saldo Digiflazz dengan fallback otomatis across Production/Development key
 * serta validasi `rc` dan parsing `deposit` / `saldo` secara akurat.
 */
export async function fetchDigiflazzBalance(
  opts?: { includeOutboundIp?: boolean },
): Promise<DigiflazzBalanceCheckResult> {
  const outboundIpPromise = opts?.includeOutboundIp
    ? getServerOutboundIp(2000)
    : Promise.resolve(null);

  const cfg = await getDigiflazz();
  if (!cfg.username || cfg.readKeyEntries.length === 0) {
    return {
      ok: false,
      configured: false,
      balance: 0,
      username: cfg.username,
      usernameSource: cfg.usernameSource,
      triedKeys: [],
      outboundIp: await outboundIpPromise,
      error: 'Konfigurasi Digiflazz belum ada. Simpan Username & API Key di Koneksi & API.',
    };
  }

  let lastError = 'Digiflazz menolak permintaan cek saldo';
  let lastRc = '';
  let lastRaw: unknown = null;
  let lastMeta: DigiflazzFetchMeta | undefined;
  let proxyFailedInCall = false;
  let firstProxyError: string | undefined;
  const triedKeys: string[] = [];
  const startedAt = Date.now();
  const MAX_TOTAL_MS = 6500;

  for (const entry of cfg.readKeyEntries) {
    if (triedKeys.length > 0 && Date.now() - startedAt > MAX_TOTAL_MS) {
      break;
    }
    triedKeys.push(`${entry.label}: ${maskKeyPreview(entry.key)}`);

    const sign = crypto
      .createHash('md5')
      .update(cfg.username + entry.key + 'depo')
      .digest('hex');

    try {
      const json = await fetchJson(
        `${BASE}/cek-saldo`,
        {
          cmd: 'deposit',
          username: cfg.username,
          sign,
        },
        {
          timeoutMs: 4500,
          skipProxy: proxyFailedInCall,
          onMeta: (m) => {
            if (!proxyFailedInCall) {
              lastMeta = m;
              if (m.proxyError) {
                proxyFailedInCall = true;
                firstProxyError = m.proxyError;
              }
            }
          },
        },
      );

      lastRaw = json;
      const d = (json && typeof json === 'object' ? json.data : null) as Record<string, unknown> | null;
      const rc = d?.rc !== undefined && d?.rc !== null ? String(d.rc) : '';
      const msg = String(d?.message ?? (json as Record<string, unknown>)?.message ?? '');

      if (rc && rc !== '00') {
        lastRc = rc;
        lastError = msg || `Digiflazz error (rc: ${rc})`;
        if (isDigiflazzKeyError(rc, msg)) {
          continue;
        }
        break;
      }

      const rawDeposit = d?.deposit ?? d?.saldo ?? (json as Record<string, unknown>)?.deposit ?? (json as Record<string, unknown>)?.saldo;
      if (rawDeposit !== undefined && rawDeposit !== null && rawDeposit !== '') {
        const parsed = Number(String(rawDeposit).replace(/,/g, ''));
        if (Number.isFinite(parsed)) {
          return {
            ok: true,
            configured: true,
            balance: parsed,
            username: cfg.username,
            usernameSource: cfg.usernameSource,
            keyLabel: entry.label,
            triedKeys,
            rc: rc || '00',
            outboundIp: opts?.includeOutboundIp
              ? (lastMeta?.via === 'proxy' ? await getProxyOutboundIp(2000) : await outboundIpPromise)
              : null,
            transport: lastMeta,
            raw: json,
          };
        }
      }

      lastRc = rc;
      lastError = msg || 'Field deposit tidak ditemukan pada respons Digiflazz';
      if (isDigiflazzKeyError(rc, lastError)) {
        continue;
      }
      break;
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : 'Gagal menghubungi API Digiflazz';
      // Error jaringan / timeout tidak akan sembuh dengan ganti key — langsung stop
      break;
    }
  }

  const effectiveMeta: DigiflazzFetchMeta | undefined = lastMeta
    ? { ...lastMeta, ...(firstProxyError ? { proxyError: firstProxyError } : {}) }
    : undefined;
  const outboundIp = opts?.includeOutboundIp
    ? (effectiveMeta?.via === 'proxy' ? await getProxyOutboundIp(2000) : await outboundIpPromise)
    : null;

  const transportDesc = effectiveMeta
    ? effectiveMeta.via === 'proxy'
      ? `Proxy (${effectiveMeta.proxyHost}) tersambung ke Digiflazz.`
      : effectiveMeta.proxyConfigured
        ? `Direct fallback (Proxy ${effectiveMeta.proxyHost} gagal: ${effectiveMeta.proxyError}).`
        : 'Direct tanpa proxy.'
    : 'Status proxy tidak diketahui.';

  const ipNote = outboundIp
    ? (effectiveMeta?.via === 'proxy'
      ? `IP keluar proxy: ${outboundIp}.`
      : `IP keluar hosting ini: ${outboundIp}.`)
    : (effectiveMeta?.via === 'proxy'
      ? 'IP keluar mengikuti server proxy.'
      : 'IP keluar hosting tidak terdeteksi.');

  const isSigErr = isDigiflazzKeyError(lastRc, lastError) && (lastRc === '41' || lastError.toLowerCase().includes('signature'));
  const isIpErr = lastRc === '45' || lastError.toLowerCase().includes('ip tidak');

  let hint: string | undefined;
  if (isSigErr) {
    hint =
      `Jalur: ${transportDesc} ${ipNote}\n` +
      `Username dipakai: "${cfg.username}" (${cfg.usernameSource}). Key dicoba: ${triedKeys.join(', ')}.\n` +
      `Tips: 1) Jika proxy lama (${effectiveMeta?.proxyHost || 'VPS'}) sudah tidak dipakai, isi "off" di Proxy URL lalu Simpan. ` +
      `2) Daftarkan IP keluar hosting di Whitelist IP Digiflazz (${outboundIp || 'cek panel hosting'}). ` +
      `3) Salin ulang Username & Production Key terbaru dari Dashboard Digiflazz → Atur Koneksi → API karena Digiflazz menolak signature (rc: 41).`;
  } else if (isIpErr) {
    hint =
      `Jalur: ${transportDesc} ${ipNote}\n` +
      `Daftarkan IP ${outboundIp || 'keluar server ini'} ke Whitelist IP Dashboard Digiflazz → Atur Koneksi → API.`;
  } else if (effectiveMeta?.proxyError || outboundIp) {
    hint = `Jalur: ${transportDesc} ${ipNote}`;
  }

  return {
    ok: false,
    configured: true,
    balance: 0,
    username: cfg.username,
    usernameSource: cfg.usernameSource,
    triedKeys,
    rc: lastRc || undefined,
    error: lastError,
    hint,
    outboundIp,
    transport: effectiveMeta,
    raw: lastRaw,
  };
}

export interface DigiflazzPriceListResult {
  items: DigiflazzProduct[];
  raw: Record<string, unknown>;
  rc?: string;
  message?: string;
  error?: string;
  keyLabel?: string;
  triedKeys: string[];
  transport?: DigiflazzFetchMeta;
  fromCache?: boolean;
}

const PRICE_LIST_CACHE_TTL_MS = 90_000;
const priceListCache = new Map<string, { expiresAt: number; result: DigiflazzPriceListResult }>();

/**
 * Ambil daftar harga Digiflazz beserta metadata transport, key, dan error API asli.
 */
export async function fetchPriceListWithMeta(
  cmd: 'prepaid' | 'pasca' = 'prepaid',
): Promise<DigiflazzPriceListResult> {
  const cfg = await getDigiflazz();
  if (!cfg.username || cfg.readKeyEntries.length === 0) {
    throw new Error('Konfigurasi Digiflazz belum ada. Simpan di halaman Koneksi & API.');
  }

  const cacheKey = `${cfg.username}:${cmd}`;
  const cached = priceListCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.result, fromCache: true };
  }

  let lastResponse: Record<string, unknown> = {};
  let lastMeta: DigiflazzFetchMeta | undefined;
  let proxyFailedInCall = false;
  let firstProxyError: string | undefined;
  let lastTransportError: string | undefined;
  const triedKeys: string[] = [];

  for (const entry of cfg.readKeyEntries) {
    triedKeys.push(`${entry.label}: ${maskKeyPreview(entry.key)}`);
    const sign = crypto
      .createHash('md5')
      .update(cfg.username + entry.key + 'pricelist')
      .digest('hex');

    try {
      let attemptMeta: DigiflazzFetchMeta | undefined;
      const json = (await fetchJson(
        `${BASE}/price-list`,
        {
          cmd,
          username: cfg.username,
          sign,
        },
        {
          timeoutMs: 18000,
          skipProxy: proxyFailedInCall,
          onMeta: (m) => {
            attemptMeta = m;
            if (!proxyFailedInCall) {
              lastMeta = m;
              if (m.proxyError) {
                proxyFailedInCall = true;
                firstProxyError = m.proxyError;
              }
            }
          },
        },
      )) as Record<string, unknown>;

      const effectiveAttemptMeta: DigiflazzFetchMeta | undefined = attemptMeta
        ? { ...attemptMeta, ...(firstProxyError ? { proxyError: firstProxyError } : {}) }
        : lastMeta;

      lastResponse = json;
      if (Array.isArray(json?.data)) {
        const okResult: DigiflazzPriceListResult = {
          items: json.data as DigiflazzProduct[],
          raw: json,
          rc: '00',
          keyLabel: entry.label,
          triedKeys,
          transport: effectiveAttemptMeta,
        };
        if (okResult.items.length > 0) {
          priceListCache.set(cacheKey, {
            expiresAt: Date.now() + PRICE_LIST_CACHE_TTL_MS,
            result: okResult,
          });
        }
        return okResult;
      }

      const d = (json?.data && typeof json.data === 'object' ? json.data : null) as Record<string, unknown> | null;
      const rc = d?.rc !== undefined && d?.rc !== null ? String(d.rc).trim() : '';
      const msg = String(d?.message ?? json?.message ?? '').trim();

      // Rate limit (rc: 83) tidak akan membaik dengan ganti key — langsung stop agar limit tidak bertambah
      if (rc === '83') {
        break;
      }

      // Jangan spam key lain lewat IP direct yang tidak di-whitelist saat proxy baru saja gagal
      const isIpMismatch = rc === '45' || msg.toLowerCase().includes('ip tidak');
      if (isDigiflazzKeyError(rc, msg) && !(effectiveAttemptMeta?.via === 'direct' && isIpMismatch)) {
        continue;
      }
      break;
    } catch (err: unknown) {
      lastTransportError = err instanceof Error ? err.message : 'Gagal menghubungi API Digiflazz';
      break;
    }
  }

  const effectiveMeta: DigiflazzFetchMeta | undefined = lastMeta
    ? { ...lastMeta, ...(firstProxyError ? { proxyError: firstProxyError } : {}) }
    : undefined;

  const d = (lastResponse?.data && typeof lastResponse.data === 'object' ? lastResponse.data : null) as Record<string, unknown> | null;
  const rc = d?.rc !== undefined && d?.rc !== null ? String(d.rc).trim() : '';
  const msg = String(d?.message ?? lastResponse?.message ?? '').trim();

  let errorMsg: string;
  if (lastTransportError) {
    errorMsg = firstProxyError
      ? `Proxy (${lastMeta?.proxyHost || 'proxy'}) gagal (${firstProxyError}), dan koneksi direct gagal: ${lastTransportError}`
      : lastTransportError;
  } else if (firstProxyError && (rc === '45' || msg.toLowerCase().includes('ip tidak'))) {
    errorMsg = `Proxy (${lastMeta?.proxyHost || 'proxy'}) gagal (${firstProxyError}), lalu fallback direct ditolak Digiflazz (rc: ${rc || '45'}): ${msg || 'IP server tidak di-whitelist'}`;
  } else if (rc === '83') {
    errorMsg = `Digiflazz membatasi pengecekan harga (rc: 83): ${msg || 'Limitasi pengecekan pricelist'}. Tunggu 2–5 menit lalu klik Sinkronkan 1 kali saja (1 klik menyinkronkan semua kategori sekaligus).`;
  } else if (rc || msg) {
    errorMsg = `Digiflazz menolak permintaan${rc ? ` (rc: ${rc})` : ''}: ${msg || 'Respons tidak berisi daftar produk'}`;
  } else {
    errorMsg = 'Respons Digiflazz tidak berisi daftar produk yang valid.';
  }

  return {
    items: [],
    raw: lastResponse,
    rc: rc || undefined,
    message: msg || undefined,
    error: errorMsg,
    triedKeys,
    transport: effectiveMeta,
  };
}

/**
 * Ambil raw response price-list Digiflazz dengan fallback otomatis across read keys.
 */
export async function fetchPriceListRaw(cmd: 'prepaid' | 'pasca' = 'prepaid'): Promise<Record<string, unknown>> {
  const res = await fetchPriceListWithMeta(cmd);
  if (Object.keys(res.raw).length > 0) {
    return res.raw;
  }
  throw new Error(res.error || 'Gagal mengambil data Digiflazz');
}

/**
 * Ambil daftar harga produk Digiflazz
 * Reads credentials from Supabase settings (fallback: process.env)
 * Sign: md5(username + apiKey + "pricelist")
 */
export async function fetchPriceList(cmd: 'prepaid' | 'pasca' = 'prepaid'): Promise<DigiflazzProduct[]> {
  const res = await fetchPriceListWithMeta(cmd);
  if (res.error) {
    throw new Error(res.error);
  }
  return res.items;
}

/**
 * Kirim transaksi top-up Digiflazz
 * Reads credentials from Supabase settings (fallback: process.env)
 * Sign: md5(username + apiKey + ref_id)
 */
export async function sendTopup(params: {
  buyer_sku_code: string;
  customer_no: string;
  ref_id: string;
  allow_dot?: boolean;
}): Promise<DigiflazzTransaction> {
  const cfg = await getDigiflazz();
  const key = cfg.transactionKeys[0] || '';
  if (!cfg.username || !key) {
    throw new Error('Konfigurasi Digiflazz belum ada. Simpan di halaman Koneksi & API.');
  }

  const testing = process.env.DIGIFLAZZ_TESTING === 'true';
  const sign = crypto
    .createHash('md5')
    .update(cfg.username + key + params.ref_id)
    .digest('hex');

  const json = await fetchJson(`${BASE}/transaction`, {
    username: cfg.username,
    buyer_sku_code: params.buyer_sku_code,
    customer_no: params.customer_no,
    ref_id: params.ref_id,
    sign,
    allow_dot: params.allow_dot,
    testing,
  });

  return json.data as DigiflazzTransaction;
}

// === Types ===

export interface DigiflazzProduct {
  product_name: string;
  category: string;
  brand: string;
  type: string;
  seller_name: string;
  price: number;
  buyer_sku_code: string;
  buyer_product_status: boolean;
  seller_product_status: boolean;
  unlimited_stock: boolean;
  stock: number;
  multi: boolean;
  start_cut_off: string;
  end_cut_off: string;
  desc: string;
}

export interface DigiflazzTransaction {
  ref_id: string;
  customer_no: string;
  buyer_sku_code: string;
  message: string;
  status: 'Sukses' | 'Pending' | 'Gagal';
  rc: string;
  sn: string;
  buyer_last_saldo: number;
  price: number;
  tele: string;
  wa: string;
}
