import { createServiceClient } from '@/lib/supabase/server';
import { getNPay } from '@/lib/server-config';
import { checkNPayPaid, verifyNPaySignature } from '@/lib/npay';
import { confirmOrderPaid } from '@/lib/confirm-order-paid';
import { NextResponse } from 'next/server';

/**
 * POST /api/payment/webhook
 *
 * Menerima callback NPay saat QRIS dibayar / di-ACC owner.
 * Keamanan berlapis:
 * 1. Cek HMAC signature di x-npay-signature / x-webhook-signature / x-signature.
 * 2. Jika signature tidak ada atau header berbeda, verifikasi langsung status transaksi
 *    ke API NPay menggunakan License Key + Webhook Secret server sebelum menandai paid.
 */
export async function POST(req: Request) {
  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return NextResponse.json({ error: 'Gagal membaca body' }, { status: 400 });
  }

  const npay = await getNPay();
  if (!npay.webhookSecret || !npay.licenseKey) {
    console.error('[webhook] NPay credentials belum dikonfigurasi');
    return NextResponse.json({ error: 'Konfigurasi NPay belum lengkap' }, { status: 503 });
  }

  let payload: any;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const event = typeof payload?.event === 'string' ? payload.event.trim().toLowerCase() : '';
  const d = payload?.data?.transaction || payload?.data || payload?.transaction || payload || {};
  const txnId = d.id || payload?.id || d.transaction_id || payload?.transaction_id;
  const amount = d.amount ?? payload?.amount;
  const payStatus = d.status ?? payload?.status;
  const paid_at = d.paid_at ?? payload?.paid_at;
  const sumber_order = d.sumber_order ?? d.sumber ?? payload?.sumber_order ?? payload?.sumber;

  const PAID_WORDS = [
    'paid', 'settled', 'settlement', 'completed', 'complete',
    'success', 'succeeded', 'approved', 'confirmed', 'accepted', 'capture', 'lunas',
  ];

  if (event && !PAID_WORDS.some(w => event === w || event.endsWith(`.${w}`))) {
    return NextResponse.json({ ok: true, message: `Event '${event}' diterima tapi tidak diproses` });
  }

  const payNorm = typeof payStatus === 'string' ? payStatus.trim().toLowerCase() : '';
  if (!event && payNorm && !PAID_WORDS.includes(payNorm)) {
    return NextResponse.json({ ok: true, message: `Status '${payStatus}' diterima tapi tidak diproses` });
  }

  if (!txnId) {
    return NextResponse.json({ error: 'Transaction ID (id) wajib' }, { status: 400 });
  }

  const signature =
    req.headers.get('x-npay-signature') ||
    req.headers.get('x-webhook-signature') ||
    req.headers.get('x-signature') ||
    '';

  const hasValidSignature = Boolean(signature && verifyNPaySignature(rawBody, signature, npay.webhookSecret));

  // Jika signature tidak ada/tidak cocok, wajib verifikasi langsung ke server NPay
  if (!hasValidSignature) {
    const live = await checkNPayPaid(npay, String(txnId));
    if (!live.paid) {
      console.error('[webhook] Signature invalid & API NPay belum paid:', { txnId, npayStatus: live.status });
      return NextResponse.json({ error: 'Signature tidak valid' }, { status: 401 });
    }
  }

  const sb = createServiceClient();

  let order: any = null;

  const { data: byRef } = await sb
    .from('orders')
    .select('id, order_code, amount, payment_status, module, meta')
    .eq('payment_ref', String(txnId))
    .maybeSingle();

  if (byRef) {
    order = byRef;
  } else {
    const { data: byMeta } = await sb
      .from('orders')
      .select('id, order_code, amount, payment_status, module, meta')
      .contains('meta', { npay_txn_id: String(txnId) })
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

  if (amount !== undefined && amount !== null) {
    const paidAmt = Number(amount);
    if (Number.isFinite(paidAmt) && paidAmt > 0 && paidAmt + 100 < Number(order.amount)) {
      console.error('[webhook] Nominal mismatch:', { paidAmt, expected: order.amount, orderId: order.id });
      return NextResponse.json({ error: 'Nominal pembayaran tidak sesuai' }, { status: 400 });
    }
  }

  if (order.payment_status === 'paid') {
    return NextResponse.json({ ok: true, message: 'Sudah dibayar sebelumnya' });
  }

  if (order.payment_status === 'canceled') {
    return NextResponse.json({ ok: false, message: 'Order sudah dibatalkan oleh pengguna' });
  }

  const res = await confirmOrderPaid(order.id, {
    paidAt: paid_at,
    allowExpired: true,
  });
  if (!res.ok) {
    return NextResponse.json({ error: res.error || 'Gagal konfirmasi pembayaran' }, { status: 500 });
  }

  return NextResponse.json({ ok: true, message: 'Pembayaran dikonfirmasi' });
}
