import { createServiceClient } from '@/lib/supabase/server';
import { getNPay } from '@/lib/server-config';
import { checkNPayPaid } from '@/lib/npay';
import { requireUser, isOwnerUser } from '@/lib/auth-guard';
import { confirmOrderPaid } from '@/lib/confirm-order-paid';
import { NextRequest, NextResponse } from 'next/server';

/**
 * GET /api/orders/verify?orderId=...
 *
 * Verifikasi pembayaran melalui NPay Transaction Status API.
 * Jika NPay melaporkan 'paid', tandai order sebagai 'paid' dan jalankan pemenuhan otomatis.
 */
export async function GET(req: NextRequest) {
  const auth = await requireUser();
  if (auth.response) return auth.response;
  const user = auth.user;

  const orderId = req.nextUrl.searchParams.get('orderId');
  if (!orderId) {
    return NextResponse.json({ error: 'orderId wajib' }, { status: 400 });
  }

  const sb = createServiceClient();

  const { data: order, error: orderErr } = await sb
    .from('orders')
    .select('id, order_code, amount, payment_status, payment_ref, user_id, meta, module')
    .eq('id', orderId)
    .single();

  if (orderErr || !order) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  if (order.user_id !== user.id && !(await isOwnerUser(user.id))) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  if (order.payment_status === 'paid') {
    return NextResponse.json({ paid: true, payment_status: 'paid' });
  }

  if (order.payment_status !== 'pending') {
    return NextResponse.json({ paid: false, payment_status: order.payment_status });
  }

  try {
    const npay = await getNPay();
    if (npay.licenseKey && npay.webhookSecret) {
      const meta = (order.meta || {}) as Record<string, any>;
      const txnId = meta.npay_txn_id || order.payment_ref;

      if (txnId) {
        const r = await checkNPayPaid(npay, txnId);

        if (r.paid) {
          const confirmRes = await confirmOrderPaid(order.id, { paidAt: r.paidAt ?? undefined });
          return NextResponse.json({
            paid: confirmRes.ok,
            payment_status: confirmRes.status || 'paid',
          });
        }
      }
    }
  } catch (err: any) {
    console.error('[verify] NPay error:', err?.message || err);
  }

  return NextResponse.json({
    paid: false,
    payment_status: order.payment_status,
  });
}
