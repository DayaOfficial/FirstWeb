import { createServiceClient } from '@/lib/supabase/server';
import { getKiPay } from '@/lib/server-config';
import { getKiPayTransaction, parseKiPayTime, verifyKiPayWebhookSignature } from '@/lib/kipay';
import { confirmOrderPaid } from '@/lib/confirm-order-paid';
import { NextResponse } from 'next/server';

/**
 * POST /api/payment/webhook
 *
 * Menerima webhook dari KiPay (event: transaction.paid, transaction.expired, transaction.cancelled).
 * Keamanan berlapis sesuai dokumentasi KiPay:
 * 1. Verifikasi header X-Webhook-Signature = HMAC-SHA256(webhookSecret, "{timestamp}.{deliveryId}.{rawBody}").
 * 2. Selalu baca ulang status transaksi dari server KiPay (GET /transactions/{trx_id}) sebelum memenuhi order.
 */
export async function POST(req: Request) {
  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return NextResponse.json({ error: 'Gagal membaca body' }, { status: 400 });
  }

  const kipay = await getKiPay();
  if (!kipay.apiKey) {
    console.error('[webhook] KiPay API key belum dikonfigurasi');
    return NextResponse.json({ error: 'Konfigurasi KiPay belum lengkap' }, { status: 503 });
  }

  let payload: any;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const headerEvent = req.headers.get('x-webhook-event') || '';
  const deliveryId = req.headers.get('x-webhook-delivery') || '';
  const timestamp = req.headers.get('x-webhook-timestamp') || '';
  const signature = req.headers.get('x-webhook-signature') || '';

  const trx = payload?.transaction || payload?.data?.transaction || payload?.data || payload || {};
  const trxId = trx?.trx_id || payload?.trx_id;
  const rawEvent = String(headerEvent || payload?.event || '').trim().toLowerCase();

  if (!trxId) {
    return NextResponse.json({ error: 'trx_id wajib' }, { status: 400 });
  }

  if (kipay.webhookSecret && signature) {
    const valid = verifyKiPayWebhookSignature({
      rawBody,
      secret: kipay.webhookSecret,
      timestamp,
      deliveryId,
      signature,
    });
    if (!valid) {
      console.error('[webhook] Signature KiPay tidak valid:', { trxId, deliveryId });
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
    }
  }

  // Sesuai dokumentasi KiPay: verifikasi status langsung ke API KiPay sebelum mengubah/memenuhi order
  const live = await getKiPayTransaction(kipay, String(trxId));
  if (!live.ok) {
    console.error('[webhook] Gagal verifikasi transaksi KiPay:', { trxId, error: live.error });
    return NextResponse.json({ error: 'Verifikasi status KiPay gagal' }, { status: signature ? 502 : 401 });
  }

  const sb = createServiceClient();

  let order: any = null;
  const { data: byRef } = await sb
    .from('orders')
    .select('id, order_code, amount, payment_status, module, meta')
    .eq('payment_ref', String(trxId))
    .maybeSingle();

  if (byRef) {
    order = byRef;
  } else {
    const { data: byMeta } = await sb
      .from('orders')
      .select('id, order_code, amount, payment_status, module, meta')
      .contains('meta', { kipay_trx_id: String(trxId) })
      .maybeSingle();

    if (byMeta) {
      order = byMeta;
    } else if (typeof live.note === 'string' && live.note.trim()) {
      const { data: byNote } = await sb
        .from('orders')
        .select('id, order_code, amount, payment_status, module, meta')
        .eq('order_code', live.note.trim())
        .maybeSingle();
      order = byNote;
    }
  }

  if (!order) {
    console.error('[webhook] Order tidak ditemukan untuk trx_id:', trxId);
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  if (order.meta?.kipay_trx_id && String(order.meta.kipay_trx_id) !== String(trxId)) {
    return NextResponse.json({ error: 'trx_id tidak sesuai' }, { status: 409 });
  }

  // Tangani status expired / cancelled dari server KiPay
  if (live.status === 'expired' || (!live.paid && rawEvent === 'transaction.expired')) {
    if (order.payment_status === 'pending') {
      await sb
        .from('orders')
        .update({
          payment_status: 'expired',
          process_status: 'expired',
          updated_at: new Date().toISOString(),
        })
        .eq('id', order.id)
        .eq('payment_status', 'pending');
    }
    return NextResponse.json({ ok: true, message: 'Status transaksi expired dicatat' });
  }

  if (live.status === 'cancelled' || live.status === 'canceled' || (!live.paid && (rawEvent === 'transaction.cancelled' || rawEvent === 'transaction.canceled'))) {
    if (order.payment_status === 'pending') {
      await sb
        .from('orders')
        .update({
          payment_status: 'canceled',
          process_status: 'canceled',
          updated_at: new Date().toISOString(),
        })
        .eq('id', order.id)
        .eq('payment_status', 'pending');
    }
    return NextResponse.json({ ok: true, message: 'Status transaksi cancelled dicatat' });
  }

  if (!live.paid) {
    return NextResponse.json({ ok: true, message: `Status KiPay saat ini '${live.status}', menunggu paid` });
  }

  const expectedAmount = order.meta?.kipay_amount ? Number(order.meta.kipay_amount) : Number(order.amount);
  const paidAmt = live.amount ?? live.requestedAmount;
  if (paidAmt !== null && Number.isFinite(paidAmt) && paidAmt > 0 && paidAmt + 1 < expectedAmount) {
    console.error('[webhook] Nominal KiPay mismatch:', { paidAmt, expectedAmount, orderId: order.id });
    return NextResponse.json({ error: 'Nominal pembayaran tidak sesuai' }, { status: 400 });
  }

  if (order.payment_status === 'paid') {
    return NextResponse.json({ ok: true, message: 'Sudah dibayar sebelumnya' });
  }

  if (order.payment_status === 'canceled') {
    return NextResponse.json({ ok: false, message: 'Order sudah dibatalkan oleh pengguna' });
  }

  const res = await confirmOrderPaid(order.id, {
    paidAt: live.matchedAt || parseKiPayTime(trx?.matched_at),
    paymentMethod: live.provider ? `qris_${live.provider}` : 'qris',
    allowExpired: true,
  });

  if (!res.ok) {
    return NextResponse.json({ error: res.error || 'Gagal konfirmasi pembayaran' }, { status: 500 });
  }

  return NextResponse.json({ ok: true, message: 'Pembayaran KiPay dikonfirmasi' });
}
