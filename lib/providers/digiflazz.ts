import crypto from 'crypto';
import { getDigiflazz, fetchJson, getServerOutboundIp, getProxyOutboundIp, type DigiflazzFetchMeta } from '@/lib/server-config';

const BASE = 'https://api.digiflazz.com/v1';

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

/**
 * Ambil raw response price-list Digiflazz dengan fallback otomatis across read keys.
 */
export async function fetchPriceListRaw(cmd: 'prepaid' | 'pasca' = 'prepaid'): Promise<Record<string, unknown>> {
  const cfg = await getDigiflazz();
  if (!cfg.username || cfg.readKeyEntries.length === 0) {
    throw new Error('Konfigurasi Digiflazz belum ada. Simpan di halaman Koneksi & API.');
  }

  let lastResponse: Record<string, unknown> = {};
  let proxyFailedInCall = false;

  for (const entry of cfg.readKeyEntries) {
    const sign = crypto
      .createHash('md5')
      .update(cfg.username + entry.key + 'pricelist')
      .digest('hex');

    const json = (await fetchJson(
      `${BASE}/price-list`,
      {
        cmd,
        username: cfg.username,
        sign,
      },
      {
        skipProxy: proxyFailedInCall,
        onMeta: (m) => {
          if (m.proxyError) proxyFailedInCall = true;
        },
      },
    )) as Record<string, unknown>;

    lastResponse = json;
    if (Array.isArray(json?.data)) {
      return json;
    }

    const d = (json?.data && typeof json.data === 'object' ? json.data : null) as Record<string, unknown> | null;
    const rc = d?.rc !== undefined && d?.rc !== null ? String(d.rc) : '';
    const msg = String(d?.message ?? json?.message ?? '');
    if (isDigiflazzKeyError(rc, msg)) {
      continue;
    }
    break;
  }

  return lastResponse;
}

/**
 * Ambil daftar harga produk Digiflazz
 * Reads credentials from Supabase settings (fallback: process.env)
 * Sign: md5(username + apiKey + "pricelist")
 */
export async function fetchPriceList(cmd: 'prepaid' | 'pasca' = 'prepaid'): Promise<DigiflazzProduct[]> {
  const json = await fetchPriceListRaw(cmd);
  // Guard: wajib array — mencegah "e is not iterable"
  return Array.isArray(json?.data) ? (json.data as DigiflazzProduct[]) : [];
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
