import { createServiceClient } from '@/lib/supabase/server';
import { requireUser, isOwnerUser } from '@/lib/auth-guard';
import { verifyAndConfirmKiPayOrder } from '@/lib/confirm-order-paid';
import { getKiPay } from '@/lib/server-config';
import { cancelKiPayTransaction } from '@/lib/kipay';
import { NextResponse } from 'next/server';

/**
 * POST /api/orders/cancel
 * Body: { orderId: string, reason?: 'canceled' | 'expired' }
 *
 * Cancel/expire an order atomically while pending:
 * - Cek status KiPay dulu agar order yang baru dibayar tidak terlanjur dibatalkan/expired.
 * - Jika user membatalkan (`reason !== 'expired'`) dan punya KiPay `cancel_token`,
 *   batalkan juga transaksi di KiPay.
 */
export async function POST(req: Request) {
  const auth = await requireUser();
  if (auth.response) return auth.response;
  const user = auth.user;

  const { orderId, reason } = await req.json();
  if (!orderId) {
    return NextResponse.json({ error: 'orderId wajib' }, { status: 400 });
  }

  const sb = createServiceClient();

  const { data: order } = await sb
    .from('orders')
    .select('id, payment_status, process_status, user_id, payment_ref, provider_ref, meta')
    .eq('id', orderId)
    .single();

  if (!order) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  if (order.user_id !== user.id && !(await isOwnerUser(user.id))) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  if (order.payment_status !== 'pending') {
    return NextResponse.json({
      error: `Tidak bisa membatalkan — status saat ini: ${order.payment_status}`,
      payment_status: order.payment_status,
    }, { status: 400 });
  }

  if (order.process_status === 'success' || order.provider_ref || order.meta?.smscode_order_id) {
    return NextResponse.json({
      error: 'Pesanan sudah diproses dan tidak dapat dibatalkan',
    }, { status: 400 });
  }

  // Pastikan belum terlanjur dibayar di KiPay
  try {
    const check = await verifyAndConfirmKiPayOrder(order.id);
    if (check.paid) {
      return NextResponse.json({ ok: false, paid: true, payment_status: 'paid' }, { status: 409 });
    }
  } catch { /* lanjut */ }

  // Jika user membatalkan, kirim cancel ke KiPay menggunakan cancel_token
  const meta = (order.meta || {}) as Record<string, any>;
  const trxId = meta.kipay_trx_id || order.payment_ref;
  const cancelToken = meta.kipay_cancel_token;

  if (reason !== 'expired' && trxId && cancelToken) {
    try {
      const kipay = await getKiPay();
      if (kipay.apiKey) {
        const cancelRes = await cancelKiPayTransaction(kipay, String(trxId), String(cancelToken));
        if (cancelRes.conflict) {
          const recheck = await verifyAndConfirmKiPayOrder(order.id);
          if (recheck.paid) {
            return NextResponse.json({ ok: false, paid: true, payment_status: 'paid' }, { status: 409 });
          }
        }
      }
    } catch { /* lanjut tandai batal di DB lokal */ }
  }

  const nextStatus = reason === 'expired' ? 'expired' : 'canceled';

  const { data: updated, error } = await sb
    .from('orders')
    .update({
      payment_status: nextStatus,
      process_status: nextStatus,
      updated_at: new Date().toISOString(),
    })
    .eq('id', orderId)
    .eq('payment_status', 'pending')
    .select('id')
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: 'Gagal membatalkan: ' + error.message }, { status: 500 });
  }

  if (!updated) {
    return NextResponse.json({
      error: 'Pesanan sudah dibayar atau dibatalkan sebelumnya',
    }, { status: 409 });
  }

  return NextResponse.json({
    ok: true,
    message: nextStatus === 'expired' ? 'Pesanan kedaluwarsa' : 'Pesanan dibatalkan',
  });
}
