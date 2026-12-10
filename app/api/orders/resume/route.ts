import { createServiceClient } from '@/lib/supabase/server';
import { requireUser, isOwnerUser } from '@/lib/auth-guard';
import { verifyAndConfirmKiPayOrder } from '@/lib/confirm-order-paid';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * GET /api/orders/resume?orderId=...
 *
 * Mengambil data order pending untuk melanjutkan pembayaran QRIS KiPay.
 * Jika sudah dibayar di KiPay, langsung konfirmasi dan kembalikan alreadyPaid: true.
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
  const { data: order, error } = await sb
    .from('orders')
    .select('id, order_code, module, product_name, amount, payment_status, payment_ref, qris_url, expires_at, created_at, user_id, meta')
    .eq('id', orderId)
    .single();

  if (error || !order) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  if (order.user_id !== user.id && !(await isOwnerUser(user.id))) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  if (order.payment_status === 'paid') {
    return NextResponse.json({
      alreadyPaid: true,
      orderId: order.id,
      orderCode: order.order_code,
      module: order.module,
      productName: order.product_name,
      amount: Number(order.amount),
    });
  }

  if (order.payment_status !== 'pending' && order.payment_status !== 'expired') {
    return NextResponse.json({ error: 'Order sudah dibatalkan' }, { status: 400 });
  }

  // Cek ke KiPay sebelum menolak order expired — agar pembayaran yang baru masuk tidak tertolak
  try {
    const check = await verifyAndConfirmKiPayOrder(order.id, { allowExpired: true });
    if (check.paid) {
      return NextResponse.json({
        alreadyPaid: true,
        orderId: order.id,
        orderCode: order.order_code,
        module: order.module,
        productName: order.product_name,
        amount: Number(order.amount),
      });
    }
    if (check.payment_status === 'canceled') {
      return NextResponse.json({ error: 'Order sudah dibatalkan' }, { status: 400 });
    }
    if (check.payment_status === 'expired') {
      return NextResponse.json({ error: 'Order sudah kedaluwarsa' }, { status: 410 });
    }
  } catch { /* lanjut cek expiry */ }

  if (order.payment_status === 'expired') {
    return NextResponse.json({ error: 'Order sudah kedaluwarsa' }, { status: 410 });
  }

  const expiresAt = order.expires_at
    ? new Date(order.expires_at)
    : new Date(new Date(order.created_at).getTime() + 15 * 60 * 1000);

  if (new Date() > expiresAt) {
    return NextResponse.json({ error: 'Order sudah kedaluwarsa' }, { status: 410 });
  }

  const meta = (order.meta || {}) as Record<string, any>;
  const hasKiPayTrx = Boolean(meta.kipay_trx_id || order.payment_ref);

  return NextResponse.json({
    orderId: order.id,
    orderCode: order.order_code,
    module: order.module,
    productName: order.product_name,
    amount: Number(order.amount),
    qrString: order.qris_url || meta.kipay_qr_payload || null,
    qrImage: hasKiPayTrx ? `/api/orders/qr/${order.id}` : null,
    totalPayment: meta.kipay_amount ?? null,
    uniqueCode: meta.kipay_unique_code ?? null,
    gatewayError: meta.gateway_error ?? null,
    expiresAt: expiresAt.toISOString(),
  });
}
