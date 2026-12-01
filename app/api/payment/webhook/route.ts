import { createServiceClient } from '@/lib/supabase/server';
import { getNPay } from '@/lib/server-config';
import { verifyNPaySignature } from '@/lib/npay';
import { confirmOrderPaid } from '@/lib/confirm-order-paid';
import { NextResponse } from 'next/server';

/**
 * POST /api/payment/webhook
 *
 * Endpoint webhook untuk menerima callback dari NPay
 * saat pembayaran QRIS berhasil.
 *
 * Header: X-NPay-Signature = HMAC-SHA256(body, webhook_secret)
 */
export async function POST(req: Request) {
  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return NextResponse.json({ error: 'Gagal membaca body' }, { status: 400 });
  }

  // Verifikasi HMAC signature WAJIB sebelum memproses payload
  const npay = await getNPay();
  if (!npay.webhookSecret) {
    console.error('[webhook] NPay webhookSecret belum dikonfigurasi');
    return NextResponse.json({ error: 'Webhook secret belum dikonfigurasi' }, { status: 503 });
  }

  const signature = req.headers.get('x-npay-signature') || '';
  if (!signature || !verifyNPaySignature(rawBody, signature, npay.webhookSecret)) {
    console.error('[webhook] Signature NPay tidak valid atau tidak ada');
    return NextResponse.json({ error: 'Signature tidak valid' }, { status: 401 });
  }

  let payload: any;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { event, id: txnId, amount, status: payStatus, paid_at, sumber_order } = payload;

  if (event && event !== 'transaction.paid') {
    return NextResponse.json({ ok: true, message: `Event '${event}' diterima tapi tidak diproses` });
  }

  if (!event && payStatus !== 'paid') {
    return NextResponse.json({ ok: true, message: `Status '${payStatus}' diterima tapi tidak diproses` });
  }

  if (!txnId) {
    return NextResponse.json({ error: 'Transaction ID (id) wajib' }, { status: 400 });
  }

  const sb = createServiceClient();

  let order: any = null;

  const { data: byRef } = await sb
    .from('orders')
    .select('id, order_code, amount, payment_status, module, meta')
    .eq('payment_ref', txnId)
    .maybeSingle();

  if (byRef) {
    order = byRef;
  } else {
    const { data: byMeta } = await sb
      .from('orders')
      .select('id, order_code, amount, payment_status, module, meta')
      .contains('meta', { npay_txn_id: txnId })
      .maybeSingle();

    order = byMeta;
  }

  if (!order && typeof sumber_order === 'string') {
    const orderCode = sumber_order.replace(/^dayamart-/, '');
    if (orderCode) {
      const { data: bySumber } = await sb
        .from('orders')
        .select('id, order_code, amount, payment_status, module, meta')
        .eq('order_code', orderCode)
        .maybeSingle();
      order = bySumber;
    }
  }

  if (!order) {
    console.error('[webhook] Order tidak ditemukan untuk txn:', txnId);
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  if (order.meta?.npay_txn_id && String(order.meta.npay_txn_id) !== String(txnId)) {
    console.error('[webhook] NPay txnId mismatch:', { expected: order.meta.npay_txn_id, got: txnId });
    return NextResponse.json({ error: 'Transaction ID tidak sesuai' }, { status: 409 });
  }

  if (typeof sumber_order === 'string' && sumber_order !== `dayamart-${order.order_code}`) {
    console.error('[webhook] sumber_order mismatch:', { expected: `dayamart-${order.order_code}`, got: sumber_order });
    return NextResponse.json({ error: 'Order code tidak sesuai' }, { status: 409 });
  }

  if (amount !== undefined && amount !== null) {
    const paidAmt = Number(amount);
    if (!Number.isFinite(paidAmt) || paidAmt < Number(order.amount)) {
      console.error('[webhook] Nominal mismatch:', { paidAmt, expected: order.amount, orderId: order.id });
      return NextResponse.json({ error: 'Nominal pembayaran tidak sesuai' }, { status: 400 });
    }
  }

  if (order.payment_status === 'paid') {
    return NextResponse.json({ ok: true, message: 'Sudah dibayar sebelumnya' });
  }

  if (order.payment_status !== 'pending') {
    return NextResponse.json({ ok: false, message: `Order berstatus '${order.payment_status}', abaikan` });
  }

  const res = await confirmOrderPaid(order.id, { paidAt: paid_at });
  if (!res.ok) {
    return NextResponse.json({ error: res.error || 'Gagal konfirmasi pembayaran' }, { status: 500 });
  }

  return NextResponse.json({ ok: true, message: 'Pembayaran dikonfirmasi' });
}
