/**
 * Server Config — single source of truth for API credentials.
 *
 * Priority: Supabase `settings` table → process.env (fallback).
 *
 * ALL server routes (balance, sync, topup, smm) MUST use this helper.
 * NEVER read process.env directly for username/API key/base URL.
 */

import { createClient } from '@supabase/supabase-js';

function admin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

/**
 * Read multiple keys from the `settings` table.
 */
export async function getSettings(keys: string[]): Promise<Record<string, string>> {
  const { data } = await admin()
    .from('settings')
    .select('key, value')
    .in('key', keys);

  const m: Record<string, string> = {};
  for (const r of (data || []) as { key: string; value: string | null }[]) {
    if (r.value) m[r.key] = r.value;
  }
  return m;
}

function cleanCredential(val?: string | null): string {
  return (val || '').replace(/[\s\u200B-\u200D\uFEFF]/g, '');
}

export interface DigiflazzKeyEntry {
  key: string;
  label: string;
}

function dedupeKeyEntries(entries: DigiflazzKeyEntry[]): DigiflazzKeyEntry[] {
  const seen = new Set<string>();
  const out: DigiflazzKeyEntry[] = [];
  for (const e of entries) {
    if (!e.key || seen.has(e.key)) continue;
    seen.add(e.key);
    out.push(e);
  }
  return out;
}

/**
 * Get Digiflazz credentials.
 * Source priority: Supabase settings → process.env
 */
export async function getDigiflazz() {
  const m = await getSettings(['digiflazz_username', 'digiflazz_api_key', 'digiflazz_prod_key']);
  const dbUser = cleanCredential(m.digiflazz_username);
  const envUser = cleanCredential(process.env.DIGIFLAZZ_USERNAME);
  const dbDev = cleanCredential(m.digiflazz_api_key);
  const envDev = cleanCredential(process.env.DIGIFLAZZ_API_KEY);
  const dbProd = cleanCredential(m.digiflazz_prod_key);
  const envProd = cleanCredential(process.env.DIGIFLAZZ_PROD_KEY);

  const username = dbUser || envUser;
  const apiKey = dbDev || envDev;
  const prodKey = dbProd || envProd;
  const testing = process.env.DIGIFLAZZ_TESTING === 'true';

  const readKeyEntries = dedupeKeyEntries([
    { key: dbProd, label: 'Production Key (DB)' },
    { key: dbDev, label: 'Development Key (DB)' },
    { key: envProd, label: 'Production Key (ENV)' },
    { key: envDev, label: 'Development Key (ENV)' },
  ]);

  const txKeyEntries = dedupeKeyEntries(
    testing
      ? [
          { key: dbDev, label: 'Development Key (DB)' },
          { key: envDev, label: 'Development Key (ENV)' },
          { key: dbProd, label: 'Production Key (DB)' },
          { key: envProd, label: 'Production Key (ENV)' },
        ]
      : [
          { key: dbProd, label: 'Production Key (DB)' },
          { key: dbDev, label: 'Development Key (DB)' },
          { key: envProd, label: 'Production Key (ENV)' },
          { key: envDev, label: 'Development Key (ENV)' },
        ]
  );

  return {
    username,
    usernameSource: dbUser ? 'database' : envUser ? 'env' : 'none',
    /** Dev key — digunakan untuk mode testing / cadangan */
    apiKey,
    /** Prod key — digunakan untuk cek saldo, price list, dan transaksi live */
    prodKey,
    /** Daftar unik key berlabel untuk read operations */
    readKeyEntries,
    /** Daftar unik key berlabel untuk transaksi */
    txKeyEntries,
    /** Key untuk transaksi */
    transactionKeys: txKeyEntries.map(e => e.key),
    /** Key untuk read operations (prod key utama, dev key fallback) */
    readKeys: readKeyEntries.map(e => e.key),
  };
}

/**
 * Get SprintPedia credentials.
 * Source priority: Supabase settings → process.env
 * Auth: api_key + secret_key — no IP whitelist needed.
 */
export async function getSprint() {
  const m = await getSettings(['sprintpedia_api_key', 'sprintpedia_secret_key']);
  return {
    apiKey: cleanCredential(m.sprintpedia_api_key) || cleanCredential(process.env.SPRINTPEDIA_API_KEY),
    secretKey: cleanCredential(m.sprintpedia_secret_key) || cleanCredential(process.env.SPRINTPEDIA_SECRET_KEY),
  };
}

/**
 * Get KiPay (QRIS) credentials.
 * Source priority: Supabase settings → process.env
 */
export async function getKiPay() {
  const m = await getSettings(['kipay_api_key', 'kipay_webhook_secret']);
  return {
    apiKey: cleanCredential(m.kipay_api_key) || cleanCredential(process.env.KIPAY_API_KEY),
    webhookSecret: cleanCredential(m.kipay_webhook_secret) || cleanCredential(process.env.KIPAY_WEBHOOK_SECRET),
  };
}

/**
 * Safe JSON fetch — prevents "Unexpected token '<'" errors.
 * If DIGIFLAZZ_PROXY_URL is set AND the target is api.digiflazz.com,
 * routes through the proxy for fixed-IP whitelist compliance.
 */
export async function fetchJson(
  url: string,
  body: Record<string, unknown>,
  opts?: { timeoutMs?: number },
) {
  const timeoutMs = opts?.timeoutMs ?? 8000;
  const rawProxyUrl = process.env.DIGIFLAZZ_PROXY_URL;
  const proxyUrl = rawProxyUrl ? rawProxyUrl.trim().replace(/\/+$/, '') : '';
  const proxySecret = process.env.DIGIFLAZZ_PROXY_SECRET || '';

  // Direct fetch helper
  async function directFetch(directTimeoutMs: number) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(directTimeoutMs),
    });
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(
        `Respons bukan JSON (status ${res.status}). Awalan: ${text.substring(0, 120)}`
      );
    }
  }

  // Route through proxy if configured and target is Digiflazz
  if (proxyUrl && url.startsWith('https://api.digiflazz.com/')) {
    const proxyHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (proxySecret) {
      proxyHeaders['Authorization'] = `Bearer ${proxySecret}`;
    }

    const halfTimeout = Math.max(2500, Math.min(timeoutMs, 4500));
    try {
      const res = await fetch(`${proxyUrl}/proxy`, {
        method: 'POST',
        headers: proxyHeaders,
        body: JSON.stringify({ url, data: body }),
        signal: AbortSignal.timeout(halfTimeout),
      });
      const text = await res.text();
      try {
        return JSON.parse(text);
      } catch {
        throw new Error(
          `Proxy response bukan JSON (status ${res.status}). Awalan: ${text.substring(0, 120)}`
        );
      }
    } catch (proxyErr: any) {
      // Proxy gagal → fallback ke direct call dengan sisa waktu aman
      console.warn('[fetchJson] Proxy gagal, fallback direct:', proxyErr.message);
      return directFetch(halfTimeout);
    }
  }

  // Direct call (non-Digiflazz or no proxy)
  return directFetch(timeoutMs);
}
