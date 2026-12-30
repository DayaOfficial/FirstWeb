import crypto from 'crypto';
import { createServiceClient } from '@/lib/supabase/server';
import { getDigiflazz, getSettings, fetchJson } from '@/lib/server-config';
import { isDigiflazzKeyError, normalizeDigiflazzSku } from '@/lib/providers/digiflazz';
import { timingSafeStringEqual } from '@/lib/auth-guard';
import { NextResponse } from 'next/server';

/**
 * POST /api/digiflazz/webhook
 *
 * Callback webhook dari Digiflazz saat status transaksi berubah.
 * Keamanan:
 * - Jika digiflazz_webhook_secret dikonfigurasi, wajib validasi X-Hub-Signature (HMAC-SHA1).
 * - Selalu validasi bahwa order bertipe digiflazz & sudah lunas (paid).
 * - Jika webhook secret belum diset, lakukan verifikasi langsung status transaksi ke Digiflazz API.
 */
export async function POST(req: Request) {
  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return NextResponse.json({ error: 'Gagal membaca body' }, { status: 400 });
  }

  const { digiflazz_webhook_secret } = await getSettings(['digiflazz_webhook_secret']);
  if (digiflazz_webhook_secret) {
    const signature = (req.headers.get('x-hub-signature') || '').trim().toLowerCase();
    const expected = 'sha1=' + crypto.createHmac('sha1', digiflazz_webhook_secret).update(rawBody).digest('hex').toLowerCase();
    if (!signature || !timingSafeStringEqual(signature, expected)) {
      console.error('[digiflazz-webhook] Signature tidak valid');
      return NextResponse.json({ error: 'Signature tidak valid' }, { status: 401 });
    }
  }

  let body: any;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  let d = body.data;
  if (!d || !d.ref_id) {
    return NextResponse.json({ error: 'Invalid callback data' }, { status: 400 });
  }

  const sb = createServiceClient();

  // Cari order berdasarkan order_code atau provider_ref (= ref_id, termasuk retry -R1)
  let { data: order } = await sb
    .from('orders')
    .select('id, order_code, module, payment_status, process_status, meta')
    .eq('order_code', d.ref_id)
    .maybeSingle();

  if (!order) {
    const byRef = await sb
      .from('orders')
      .select('id, order_code, module, payment_status, process_status, meta')
      .eq('provider_ref', d.ref_id)
      .maybeSingle();
    order = byRef.data;
  }

  if (!order) {
    console.error('[digiflazz-webhook] Order tidak ditemukan:', d.ref_id);
    return NextResponse.json({ error: 'Order not found' }, { status: 404 });
  }

  if (order.module !== 'digiflazz' || order.payment_status !== 'paid') {
    return NextResponse.json({ error: 'Order tidak valid untuk callback Digiflazz' }, { status: 400 });
  }

  const meta = (order.meta || {}) as Record<string, any>;

  // Jika secret belum dikonfigurasi, verifikasi ulang langsung ke Digiflazz API agar tidak bisa dipalsukan
  if (!digiflazz_webhook_secret) {
    const cfg = await getDigiflazz();
    const buyerSkuCode = normalizeDigiflazzSku(meta.buyer_sku_code);
    const customerNo = meta.customer_no || '';
    if (!cfg.username || !cfg.transactionKeys.length || !buyerSkuCode || !customerNo) {
      return NextResponse.json({ error: 'Webhook secret belum dikonfigurasi' }, { status: 503 });
    }

    try {
      let verifiedData: any = null;
      for (const txKey of cfg.transactionKeys) {
        const sign = crypto
          .createHash('md5')
          .update(cfg.username + txKey + d.ref_id)
          .digest('hex');

        const verified = await fetchJson('https://api.digiflazz.com/v1/transaction', {
          username: cfg.username,
          buyer_sku_code: buyerSkuCode,
          customer_no: customerNo,
          ref_id: d.ref_id,
          sign,
        });

        verifiedData = verified?.data || null;
        if (isDigiflazzKeyError(verifiedData?.rc, verifiedData?.message)) {
          continue;
        }
        break;
      }

      if (!verifiedData?.ref_id) {
        return NextResponse.json({ error: 'Verifikasi status ke Digiflazz gagal' }, { status: 502 });
      }
      d = verifiedData;
    } catch (err: any) {
      console.error('[digiflazz-webhook] Verify error:', err?.message || err);
      return NextResponse.json({ error: 'Gagal verifikasi ke Digiflazz' }, { status: 502 });
    }
  }

  // Skip jika error infrastruktur (bukan perubahan status transaksi)
  if (d.rc === '41' || d.rc === '45') {
    console.log(`[digiflazz-webhook] Skip rc:${d.rc} for ${d.ref_id}`);
    return NextResponse.json({ ok: true, skipped: true });
  }

  // Map status
  const statusRaw = String(d.status).toLowerCase();
  let processStatus = 'processing';
  if (statusRaw === 'sukses') processStatus = 'success';
  else if (statusRaw === 'gagal') processStatus = 'failed';
  else if (statusRaw === 'pending') processStatus = 'processing';

  await sb.from('orders').update({
    process_status: processStatus,
    ...(processStatus === 'success' ? { completed_at: new Date().toISOString() } : {}),
    meta: {
      ...meta,
      digi_status: d.status,
      digi_message: d.message,
      digi_rc: d.rc,
      digi_sn: d.sn || meta.digi_sn || null,
      digi_price: d.price || meta.digi_price,
      digi_last_saldo: d.buyer_last_saldo,
      digi_last_check: new Date().toISOString(),
    },
  }).eq('id', order.id);

  console.log(`[digiflazz-webhook] Order ${d.ref_id} updated: ${processStatus}`);

  return NextResponse.json({ ok: true });
}
