/**
 * KiPay QRIS API helper.
 *
 * Base URL: https://api.kipay.biz.id/api/pay/<project_key>
 *
 * Endpoints:
 *   POST   /transactions                -> Buat transaksi QRIS (amount, note)
 *   GET    /transactions/:trx_id        -> Cek status transaksi
 *   GET    /transactions/:trx_id/qr.png -> Ambil gambar PNG QRIS 500x500 (backend proxy)
 *   POST   /transactions/:trx_id/cancel -> Batalkan transaksi pending (Bearer cancel_token)
 *   POST   /transactions/:trx_id/simulate -> Simulasi bayar (khusus project sandbox)
 */

import crypto from 'crypto';

const BASE = 'https://api.kipay.biz.id/api/pay';

export interface KiPayCreds {
  apiKey: string;
  webhookSecret?: string;
}

export interface KiPayCreateResult {
  ok: boolean;
  trxId: string | null;
  mode: string | null;
  requestedAmount: number | null;
  uniqueCode: number | null;
  amount: number | null;
  feeAmount: number | null;
  feeBearer: string | null;
  status: string | null;
  cancelToken: string | null;
  qrPayload: string | null;
  expiresAt: string | null;
  error?: string;
  raw?: unknown;
}

export interface KiPayStatusResult {
  ok: boolean;
  paid: boolean;
  status: string | null;
  trxId: string | null;
  mode: string | null;
  requestedAmount: number | null;
  uniqueCode: number | null;
  amount: number | null;
  feeAmount: number | null;
  provider: string | null;
  note: string | null;
  matchedAt: string | null;
  expiresAt: string | null;
  error?: string;
}

/**
 * Normalisasi timestamp KiPay ("YYYY-MM-DD HH:MM:SS" atau ISO 8601) menjadi ISO UTC string.
 * KiPay mengembalikan created_at / expires_at / matched_at dalam UTC tanpa suffix Z.
 */
export function parseKiPayTime(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Sudah punya offset / Z (mis. 2026-08-26T06:35:14Z atau +07:00)
  if (/([zZ]|[+-]\d{2}:?\d{2})$/.test(trimmed)) {
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  // Format "YYYY-MM-DD HH:MM:SS" -> anggap UTC
  const normalized = trimmed.includes(' ') ? `${trimmed.replace(' ', 'T')}Z` : `${trimmed}Z`;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

async function readJson(res: Response) {
  const text = await res.text();
  try {
    return { json: JSON.parse(text), text };
  } catch {
    return { json: null, text };
  }
}

function extractError(json: any, text: string, status: number): string {
  return (
    json?.error ||
    json?.message ||
    json?.msg ||
    `HTTP ${status}: ${text.substring(0, 150)}`
  );
}

/**
 * Buat transaksi QRIS baru di KiPay.
 */
export async function createKiPayTransaction(
  creds: KiPayCreds,
  opts: { amount: number; note?: string },
): Promise<KiPayCreateResult> {
  const empty: KiPayCreateResult = {
    ok: false,
    trxId: null,
    mode: null,
    requestedAmount: null,
    uniqueCode: null,
    amount: null,
    feeAmount: null,
    feeBearer: null,
    status: null,
    cancelToken: null,
    qrPayload: null,
    expiresAt: null,
  };

  if (!creds.apiKey) {
    return { ...empty, error: 'Project API Key KiPay belum dikonfigurasi' };
  }

  try {
    const url = `${BASE}/${encodeURIComponent(creds.apiKey)}/transactions`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: Math.round(opts.amount),
        ...(opts.note ? { note: opts.note } : {}),
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });

    const { json, text } = await readJson(res);
    if (!res.ok) {
      return { ...empty, error: extractError(json, text, res.status), raw: json };
    }

    const trx = json?.transaction || json?.data || json;
    if (!trx?.trx_id) {
      return { ...empty, error: 'Response KiPay tidak mengandung trx_id', raw: json };
    }

    return {
      ok: true,
      trxId: String(trx.trx_id),
      mode: trx.mode ? String(trx.mode) : null,
      requestedAmount: trx.requested_amount != null ? Number(trx.requested_amount) : null,
      uniqueCode: trx.unique_code != null ? Number(trx.unique_code) : null,
      amount: trx.amount != null ? Number(trx.amount) : null,
      feeAmount: trx.fee_amount != null ? Number(trx.fee_amount) : null,
      feeBearer: trx.fee_bearer ? String(trx.fee_bearer) : null,
      status: typeof trx.status === 'string' ? trx.status.trim().toLowerCase() : 'pending',
      cancelToken: trx.cancel_token ? String(trx.cancel_token) : null,
      qrPayload: trx.qr_payload ? String(trx.qr_payload) : null,
      expiresAt: parseKiPayTime(trx.expires_at),
      raw: json,
    };
  } catch (e: any) {
    return { ...empty, error: e?.message || String(e) };
  }
}

/**
 * Ambil status transaksi KiPay langsung dari server KiPay.
 */
export async function getKiPayTransaction(
  creds: KiPayCreds,
  trxId: string,
): Promise<KiPayStatusResult> {
  const empty: KiPayStatusResult = {
    ok: false,
    paid: false,
    status: null,
    trxId: null,
    mode: null,
    requestedAmount: null,
    uniqueCode: null,
    amount: null,
    feeAmount: null,
    provider: null,
    note: null,
    matchedAt: null,
    expiresAt: null,
  };

  if (!creds.apiKey || !trxId) {
    return { ...empty, error: !creds.apiKey ? 'API Key KiPay kosong' : 'trxId kosong' };
  }

  try {
    const url = `${BASE}/${encodeURIComponent(creds.apiKey)}/transactions/${encodeURIComponent(trxId)}`;
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });

    const { json, text } = await readJson(res);
    if (!res.ok) {
      return { ...empty, error: extractError(json, text, res.status) };
    }

    const trx = json?.transaction || json?.data || json;
    const status = typeof trx?.status === 'string' ? trx.status.trim().toLowerCase() : null;

    return {
      ok: true,
      paid: status === 'paid',
      status,
      trxId: trx?.trx_id ? String(trx.trx_id) : trxId,
      mode: trx?.mode ? String(trx.mode) : null,
      requestedAmount: trx?.requested_amount != null ? Number(trx.requested_amount) : null,
      uniqueCode: trx?.unique_code != null ? Number(trx.unique_code) : null,
      amount: trx?.amount != null ? Number(trx.amount) : null,
      feeAmount: trx?.fee_amount != null ? Number(trx.fee_amount) : null,
      provider: trx?.provider ? String(trx.provider) : null,
      note: trx?.note ? String(trx.note) : null,
      matchedAt: parseKiPayTime(trx?.matched_at),
      expiresAt: parseKiPayTime(trx?.expires_at),
    };
  } catch (e: any) {
    return { ...empty, error: e?.message || String(e) };
  }
}

/**
 * Ambil gambar QRIS PNG 500x500 dari KiPay via backend (tanpa mengekspos API key ke browser).
 */
export async function fetchKiPayQrPng(
  creds: KiPayCreds,
  trxId: string,
): Promise<{ ok: boolean; buffer?: ArrayBuffer; contentType?: string; error?: string }> {
  if (!creds.apiKey || !trxId) {
    return { ok: false, error: 'Kredensial atau trx_id tidak lengkap' };
  }

  try {
    const url = `${BASE}/${encodeURIComponent(creds.apiKey)}/transactions/${encodeURIComponent(trxId)}/qr.png`;
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) {
      return { ok: false, error: `Gagal memuat gambar QR (HTTP ${res.status})` };
    }

    const buffer = await res.arrayBuffer();
    return {
      ok: true,
      buffer,
      contentType: res.headers.get('content-type') || 'image/png',
    };
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) };
  }
}

/**
 * Batalkan transaksi KiPay yang masih pending menggunakan cancel_token.
 */
export async function cancelKiPayTransaction(
  creds: KiPayCreds,
  trxId: string,
  cancelToken: string,
): Promise<{ ok: boolean; status?: string; conflict?: boolean; error?: string }> {
  if (!creds.apiKey || !trxId || !cancelToken) {
    return { ok: false, error: 'Parameter pembatalan KiPay tidak lengkap' };
  }

  try {
    const url = `${BASE}/${encodeURIComponent(creds.apiKey)}/transactions/${encodeURIComponent(trxId)}/cancel`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cancelToken}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });

    const { json, text } = await readJson(res);
    if (res.status === 409) {
      return { ok: false, conflict: true, error: extractError(json, text, res.status) };
    }
    if (!res.ok) {
      return { ok: false, error: extractError(json, text, res.status) };
    }

    const trx = json?.transaction || json?.data || json;
    return { ok: true, status: trx?.status || 'cancelled' };
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) };
  }
}

/**
 * Simulasikan pembayaran transaksi sandbox di KiPay (ditolak oleh KiPay untuk project production).
 */
export async function simulateKiPayTransaction(
  creds: KiPayCreds,
  trxId: string,
  provider = 'shopeepay',
): Promise<{ ok: boolean; status?: string; error?: string }> {
  if (!creds.apiKey || !trxId) {
    return { ok: false, error: 'API Key atau trx_id KiPay kosong' };
  }

  try {
    const url = `${BASE}/${encodeURIComponent(creds.apiKey)}/transactions/${encodeURIComponent(trxId)}/simulate`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider }),
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });

    const { json, text } = await readJson(res);
    if (!res.ok) {
      return { ok: false, error: extractError(json, text, res.status) };
    }

    const trx = json?.transaction || json?.data || json;
    return { ok: true, status: trx?.status || 'paid' };
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) };
  }
}

/**
 * Verifikasi HMAC-SHA256 webhook KiPay.
 * Format resmi KiPay: sha256=hmac_sha256(secret, "{timestamp}.{deliveryId}.{rawBody}")
 */
export function verifyKiPayWebhookSignature(params: {
  rawBody: string;
  secret: string;
  timestamp: string;
  deliveryId: string;
  signature: string;
}): boolean {
  const { rawBody, secret, timestamp, deliveryId, signature } = params;
  if (!secret || !signature) return false;

  const cleanSig = signature.trim().toLowerCase().replace(/^sha256=/, '');
  if (!cleanSig) return false;

  const safeEqual = (hexDigest: string) => {
    const bufA = Buffer.from(cleanSig, 'utf8');
    const bufB = Buffer.from(hexDigest.toLowerCase(), 'utf8');
    return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
  };

  if (timestamp && deliveryId) {
    const signedPayload = `${timestamp}.${deliveryId}.${rawBody}`;
    const expected = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');
    return safeEqual(expected);
  }

  // Fallback jika relay tidak meneruskan timestamp/delivery header
  const expectedRaw = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return safeEqual(expectedRaw);
}
