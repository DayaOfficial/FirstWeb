/**
 * SMSCode.gg API Client — v1 (IDR)
 *
 * Base URL:  https://api.smscode.gg/v1
 * Auth:      Bearer token
 * Money:     IDR integer (e.g. 15000 = Rp 15.000)
 */

import { getSettings } from './server-config';

const BASE = 'https://api.smscode.gg/v1';

async function getToken(): Promise<string> {
  const s = await getSettings(['smscode_token']);
  const token = s.smscode_token || process.env.SMSCODE_TOKEN || '';
  if (!token) throw new Error('SMSCode API token belum dikonfigurasi');
  return token;
}

async function api<T>(
  path: string,
  opts: { method?: string; body?: unknown; token?: string; idempotencyKey?: string; timeoutMs?: number } = {},
): Promise<T> {
  const token = opts.token ?? (await getToken());
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;

  const res = await fetch(`${BASE}${path}`, {
    method: opts.method || 'GET',
    headers,
    signal: AbortSignal.timeout(opts.timeoutMs ?? 10000),
    ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
  });

  const json = await res.json();
  if (!json.success) {
    const code = json.error?.code || 'UNKNOWN';
    const msg = json.error?.message || 'Unknown SMSCode error';
    throw new SmsCodeError(code, msg, res.status);
  }
  return json.data as T;
}

export class SmsCodeError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = 'SmsCodeError';
  }
}

/* ═══ Catalog ═══ */

export interface SmsCountry {
  id: number;
  code: string;
  name: string;
  dial_code: string;
  emoji: string;
  active: boolean;
}

export interface SmsService {
  id: number;
  code: string;
  name: string;
  active: boolean;
}

export interface SmsOperator {
  operator_id: number | null;
  code: string;
  name: string;
  local_name: string | null;
}

export interface SmsProduct {
  id: number;
  name: string;
  country_id: number;
  platform_id: number;
  catalog_product_id: number;
  operator_id: number | null;
  operator_name: string | null;
  available: number;
  price: number;        // IDR integer
  active: boolean;
}

export async function getCountries(): Promise<SmsCountry[]> {
  return api('/catalog/countries');
}

export async function getServices(countryId?: number): Promise<SmsService[]> {
  const q = countryId ? `?country_id=${countryId}` : '';
  return api(`/catalog/services${q}`);
}

export async function getOperators(countryId: number, platformId: number): Promise<SmsOperator[]> {
  return api(`/catalog/operators?country_id=${countryId}&platform_id=${platformId}`);
}

export async function getProducts(opts: {
  countryId?: number;
  platformId?: number;
  operatorId?: number;
  sort?: string;
  limit?: number;
  page?: number;
}): Promise<SmsProduct[]> {
  const params = new URLSearchParams();
  if (opts.countryId) params.set('country_id', String(opts.countryId));
  if (opts.platformId) params.set('platform_id', String(opts.platformId));
  if (opts.operatorId) params.set('operator_id', String(opts.operatorId));
  if (opts.sort) params.set('sort', opts.sort);
  if (opts.limit) params.set('limit', String(opts.limit));
  if (opts.page) params.set('page', String(opts.page));
  const q = params.toString();
  return api(`/catalog/products${q ? '?' + q : ''}`);
}

/* ═══ Balance ═══ */

export interface SmsBalance {
  currency: string;
  balance: number;     // IDR integer
}

export async function getBalance(): Promise<SmsBalance> {
  return api('/balance', { timeoutMs: 5500 });
}

/* ═══ Pricing ═══ */

export async function getNokosProfitRp(): Promise<number> {
  const s = await getSettings(['nokos_markup_flat']);
  const parsed = Number(s.nokos_markup_flat || '0');
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.round(parsed);
}

export function calcNokosSellPrice(costPrice: number, profitRp: number): number {
  const base = Number(costPrice);
  if (!Number.isFinite(base)) return 0;
  return Math.round(base) + Math.max(0, Math.round(profitRp));
}

/* ═══ Orders ═══ */

export interface SmsOrder {
  id: number;
  status: 'ACTIVE' | 'OTP_RECEIVED' | 'COMPLETED' | 'CANCELED' | 'EXPIRED';
  created_at: string;
  product_id: number;
  catalog_product_id: number;
  phone_number: string;
  amount: number;
  otp_code: string | null;
  otp_received_at: string | null;
  expires_at: string;
  canceled_at: string | null;
  failed_reason: string | null;
  operator_id: number | null;
  operator_name: string | null;
}

export interface SmsActiveOrder {
  id: number;
  status: 'ACTIVE' | 'OTP_RECEIVED';
  otp_code: string | null;
  otp_message: string | null;
  sms_revision: number;
  otp_received_at: string | null;
  expires_at: string;
  failed_reason: string | null;
}

export interface SmsCreateResult {
  orders: SmsOrder[];
  failed_count: number;
}

export async function createOrder(opts: {
  productId?: number;
  catalogProductId?: number;
  operatorId?: number;
  minPrice?: number;
  maxPrice?: number;
  quantity?: number;
  idempotencyKey?: string;
}): Promise<SmsCreateResult> {
  const body: Record<string, unknown> = {};
  if (opts.productId) body.product_id = opts.productId;
  if (opts.catalogProductId) body.catalog_product_id = opts.catalogProductId;
  if (opts.operatorId) body.operator_id = opts.operatorId;
  if (opts.minPrice) body.min_price = opts.minPrice;
  if (opts.maxPrice) body.max_price = opts.maxPrice;
  body.quantity = opts.quantity || 1;

  return api('/orders/create', {
    method: 'POST',
    body,
    idempotencyKey: opts.idempotencyKey,
  });
}

export async function getOrder(id: number): Promise<SmsOrder> {
  return api(`/orders/${id}`);
}

export async function getActiveOrders(): Promise<SmsActiveOrder[]> {
  return api('/orders/active');
}

export async function cancelOrder(id: number): Promise<{ order_id: number; status: string; refund_amount: number; new_balance: number }> {
  return api('/orders/cancel', { method: 'POST', body: { id } });
}

export async function finishOrder(id: number): Promise<{ order_id: number; status: string }> {
  return api('/orders/finish', { method: 'POST', body: { id } });
}

export async function resendOrder(id: number): Promise<{ order_id: number; status: string; resent: boolean }> {
  return api('/orders/resend', { method: 'POST', body: { id } });
}

/* ═══ Webhook ═══ */

export interface SmsWebhookConfig {
  webhook_url: string;
  webhook_secret: string;
}

export async function getWebhook(): Promise<SmsWebhookConfig> {
  return api('/webhook');
}

export async function updateWebhook(url: string, secret?: string): Promise<SmsWebhookConfig> {
  const body: Record<string, string> = { webhook_url: url };
  if (secret) body.webhook_secret = secret;
  return api('/webhook', { method: 'PATCH', body });
}

/* ═══ Signature verification ═══ */

export async function verifyWebhookSignature(
  rawBody: string,
  signature: string,
  secret: string,
): Promise<boolean> {
  if (!secret || !signature) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(rawBody));
  const hex = Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('');
  const expectedBytes = enc.encode(`sha256=${hex}`);
  const actualBytes = enc.encode(signature.trim().toLowerCase());
  if (expectedBytes.length !== actualBytes.length) return false;
  let diff = 0;
  for (let i = 0; i < expectedBytes.length; i++) {
    diff |= expectedBytes[i] ^ actualBytes[i];
  }
  return diff === 0;
}
