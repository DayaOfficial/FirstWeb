import { createServiceClient } from '@/lib/supabase/server';
import { getNPay } from '@/lib/server-config';
import { checkNPayPaid } from '@/lib/npay';
import { requireUser, isOwnerUser } from '@/lib/auth-guard';
import { confirmOrderPaid } from '@/lib/confirm-order-paid';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * GET /api/orders/verify?orderId=...
 *
 * Verifikasi pembayaran melalui NPay Transaction Status API.
 * Validasi ketat: status DB harus masih 'pending', cocok txnId, sumber_order, nominal,
 * paid_at tidak lebih lama dari order dibuat, dan belum diklaim order lain.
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
    .select('id, order_code, amount, payment_status, payment_ref, user_id, meta, module, created_at')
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
        const r = await checkNPayPaid(npay, String(txnId));

        if (r.paid) {
          // Validasi ketat kecocokan data transaksi NPay dengan order DayaMart
          if (meta.npay_txn_id && r.txnId && String(r.txnId) !== String(meta.npay_txn_id)) {
            console.error('[verify] NPay txnId mismatch:', { expected: meta.npay_txn_id, got: r.txnId });
            return NextResponse.json({ paid: false, payment_status: 'pending' });
          }

          if (r.sumberOrder && r.sumberOrder !== `dayamart-${order.order_code}`) {
            console.error('[verify] NPay sumber_order mismatch:', {
              expected: `dayamart-${order.order_code}`,
              got: r.sumberOrder,
            });
            return NextResponse.json({ paid: false, payment_status: 'pending' });
          }

          const paidAmt = r.amount ?? r.baseAmount;
          if (paidAmt !== null && (!Number.isFinite(paidAmt) || paidAmt < Number(order.amount))) {
            console.error('[verify] NPay amount mismatch:', { paidAmt, expected: order.amount });
            return NextResponse.json({ paid: false, payment_status: 'pending' });
          }

          if (r.paidAt && order.created_at) {
            const paidTime = new Date(r.paidAt).getTime();
            const createdTime = new Date(order.created_at).getTime();
            if (Number.isFinite(paidTime) && Number.isFinite(createdTime) && paidTime < createdTime - 120_000) {
              console.error('[verify] NPay paid_at sebelum order dibuat:', { paidAt: r.paidAt, createdAt: order.created_at });
              return NextResponse.json({ paid: false, payment_status: 'pending' });
            }
          }

          // Pastikan txnId ini belum diklaim order lain yang sudah lunas
          const { data: claimedElsewhere } = await sb
            .from('orders')
            .select('id')
            .eq('payment_ref', String(txnId))
            .eq('payment_status', 'paid')
            .neq('id', order.id)
            .limit(1)
            .maybeSingle();

          if (claimedElsewhere) {
            console.error('[verify] NPay txnId sudah dipakai order lain:', claimedElsewhere.id);
            return NextResponse.json({ paid: false, payment_status: 'pending' });
          }

          const confirmRes = await confirmOrderPaid(order.id, { paidAt: r.paidAt ?? undefined });
          return NextResponse.json({
            paid: confirmRes.ok && confirmRes.status === 'paid',
            payment_status: confirmRes.status || order.payment_status,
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
