/**
 * processDigiflazz — Gateway transaksi Digiflazz (prepaid).
 *
 * 1. Ambil order dari DB
 * 2. Validasi status & module
 * 3. Kirim topup ke Digiflazz API (prioritaskan Prod Key untuk transaksi produksi)
 * 4. Update order dengan result (provider_ref, SN, rc, status, pesan error)
 */
import crypto from 'crypto';
import { createServiceClient } from '@/lib/supabase/server';
import { getDigiflazz, fetchJson } from '@/lib/server-config';

const BASE = 'https://api.digiflazz.com/v1';

export async function processDigiflazz(orderId: string): Promise<{
  ok: boolean;
  error?: string;
  ref_id?: string;
  sn?: string;
  rc?: string;
  status?: string;
}> {
  const sb = createServiceClient();

  // 1. Ambil order
  const { data: order, error: orderErr } = await sb
    .from('orders')
    .select('id, module, payment_status, product_id, buyer_input, quantity, process_status, provider_ref, meta, order_code')
    .eq('id', orderId)
    .single();

  if (orderErr || !order) {
    console.error('[processDigiflazz] Order tidak ditemukan:', orderId, orderErr?.message);
    return { ok: false, error: 'Order tidak ditemukan' };
  }

  if (order.payment_status !== 'paid') {
    return { ok: false, error: 'Order belum dibayar' };
  }

  if (order.module !== 'digiflazz') {
    return { ok: false, error: 'Order ini bukan Digiflazz' };
  }

  // Sudah sukses sebelumnya -> kembalikan data yang ada
  if (order.provider_ref && order.process_status === 'success') {
    const existingMeta = (order.meta || {}) as Record<string, any>;
    return {
      ok: true,
      ref_id: order.provider_ref,
      sn: existingMeta.digi_sn || undefined,
      rc: existingMeta.digi_rc || undefined,
      status: 'success',
    };
  }

  // 2. Ambil buyer_sku_code dari meta atau product
  const meta = (order.meta || {}) as Record<string, any>;
  let buyerSkuCode = meta.buyer_sku_code || '';

  if (!buyerSkuCode && order.product_id) {
    const { data: prod } = await sb
      .from('products')
      .select('provider_code')
      .eq('id', order.product_id)
      .single();
    buyerSkuCode = prod?.provider_code || '';
  }

  if (!buyerSkuCode) {
    const errMsg = 'buyer_sku_code tidak ditemukan';
    await sb.from('orders').update({
      process_status: 'failed',
      meta: { ...meta, digi_error: errMsg },
    }).eq('id', order.id);
    return { ok: false, error: errMsg };
  }

  // 3. Ambil & normalisasi customer_no (contoh: ML format lama "123456.789" -> "123456789")
  const rawCustomerNo = String(order.buyer_input || meta.customer_no || '').trim();
  const customerNo = /^\d+\.\d+$/.test(rawCustomerNo)
    ? rawCustomerNo.replace(/\./g, '')
    : rawCustomerNo;

  if (!customerNo) {
    const errMsg = 'Nomor tujuan (customer_no) kosong';
    await sb.from('orders').update({
      process_status: 'failed',
      meta: { ...meta, digi_error: errMsg },
    }).eq('id', order.id);
    return { ok: false, error: errMsg };
  }

  // 4. Dapatkan credentials (terima prodKey walaupun devKey kosong)
  const cfg = await getDigiflazz();
  if (!cfg.username || cfg.transactionKeys.length === 0) {
    const errMsg = 'Konfigurasi Digiflazz (username / API key) belum lengkap';
    await sb.from('orders').update({
      process_status: 'failed',
      meta: { ...meta, digi_error: errMsg },
    }).eq('id', order.id);
    return { ok: false, error: errMsg };
  }

  // 5. Tentukan ref_id:
  //    - Jika order sedang processing & punya provider_ref, pakai ref_id yang sama (cek status / idempoten)
  //    - Jika order gagal sebelumnya dari respons Digiflazz (digi_status === 'Gagal'), buat suffix retry agar tidak ditolak duplicate ref_id
  const baseCode = order.order_code || `DM-${orderId.substring(0, 8)}`;
  const isRetryAfterProviderFail =
    order.process_status === 'failed' &&
    Boolean(order.provider_ref) &&
    String(meta.digi_status || '').toLowerCase() === 'gagal';

  const nextRetryCount = isRetryAfterProviderFail ? Number(meta.digi_retry_count || 0) + 1 : Number(meta.digi_retry_count || 0);
  const refId = isRetryAfterProviderFail
    ? `${baseCode}-R${nextRetryCount}`
    : (order.provider_ref || baseCode);

  // 6. Urutan key: transaksi real pakai Production Key dulu (fallback Dev Key), mode testing pakai Dev Key dulu
  const testing = process.env.DIGIFLAZZ_TESTING === 'true';
  const orderedRaw = testing
    ? [cfg.apiKey, cfg.prodKey]
    : [cfg.prodKey, cfg.apiKey];
  const keysToTry = Array.from(new Set(orderedRaw.filter(Boolean)));

  console.log('[processDigiflazz] Mengirim ke Digiflazz:', {
    buyer_sku_code: buyerSkuCode,
    customer_no: customerNo,
    ref_id: refId,
    testing,
    keys_available: keysToTry.length,
  });

  let lastError = '';
  let lastRc = '';

  for (const currentKey of keysToTry) {
    const sign = crypto
      .createHash('md5')
      .update(cfg.username + currentKey + refId)
      .digest('hex');

    try {
      const payload: Record<string, unknown> = {
        username: cfg.username,
        buyer_sku_code: buyerSkuCode,
        customer_no: customerNo,
        ref_id: refId,
        sign,
      };
      if (testing) payload.testing = true;

      const json = await fetchJson(`${BASE}/transaction`, payload);

      const d = json?.data;
      console.log('[processDigiflazz] Response:', JSON.stringify(d));

      if (!d || typeof d !== 'object') {
        lastError = json?.message || 'Response Digiflazz kosong atau tidak valid';
        continue;
      }

      const rcStr = String(d.rc || '');
      const msgStr = String(d.message || '');
      const msgLower = msgStr.toLowerCase();

      // Fallback ke key lain jika error auth/signature/IP/development key mismatch
      const isKeyOrIpError =
        rcStr === '41' ||
        rcStr === '44' ||
        rcStr === '45' ||
        msgLower.includes('signature') ||
        msgLower.includes('development') ||
        msgLower.includes('ip tidak');

      if (isKeyOrIpError && keysToTry.length > 1) {
        lastError = msgStr || `Digiflazz rc:${rcStr}`;
        lastRc = rcStr;
        continue;
      }

      const statusRaw = String(d.status || '').toLowerCase();
      let processStatus = 'processing';
      if (statusRaw === 'sukses') processStatus = 'success';
      else if (statusRaw === 'gagal') processStatus = 'failed';
      else if (statusRaw === 'pending') processStatus = 'processing';
      else if (!statusRaw && !d.sn) processStatus = 'failed';

      await sb.from('orders').update({
        provider_ref: refId,
        process_status: processStatus,
        updated_at: new Date().toISOString(),
        meta: {
          ...meta,
          buyer_sku_code: buyerSkuCode,
          customer_no: customerNo,
          digi_retry_count: nextRetryCount,
          digi_status: d?.status || (processStatus === 'failed' ? 'Gagal' : 'Pending'),
          digi_message: d?.message || null,
          digi_rc: d?.rc || null,
          digi_sn: d?.sn || null,
          digi_price: d?.price,
          digi_last_saldo: d?.buyer_last_saldo,
          digi_error: processStatus === 'failed' ? (d?.message || 'Transaksi Digiflazz gagal') : null,
          digi_last_check: new Date().toISOString(),
        },
      }).eq('id', order.id);

      if (processStatus === 'failed') {
        return {
          ok: false,
          error: d?.message ? `${d.message}${rcStr ? ` (rc: ${rcStr})` : ''}` : 'Transaksi gagal',
          ref_id: refId,
          rc: rcStr || undefined,
          status: processStatus,
        };
      }

      return {
        ok: true,
        ref_id: refId,
        sn: d?.sn || undefined,
        rc: rcStr || undefined,
        status: processStatus,
      };
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : 'Gagal menghubungi Digiflazz';
      console.error('[processDigiflazz] Error dengan key:', lastError);
      continue;
    }
  }

  // Semua key gagal
  const finalErr = lastError || 'Gagal memproses transaksi Digiflazz';
  console.error('[processDigiflazz] Semua key gagal:', finalErr);
  await sb.from('orders').update({
    process_status: 'failed',
    meta: {
      ...meta,
      customer_no: customerNo,
      digi_rc: lastRc || meta.digi_rc || null,
      digi_error: finalErr,
      digi_last_check: new Date().toISOString(),
    },
  }).eq('id', order.id);

  return { ok: false, error: finalErr, rc: lastRc || undefined };
}
