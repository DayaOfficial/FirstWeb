import { createServiceClient } from '@/lib/supabase/server';
import { requireUser, isOwnerUser } from '@/lib/auth-guard';
import { NextRequest, NextResponse } from 'next/server';

/**
 * GET /api/orders/resume?orderId=...
 *
 * Mengambil data order yang masih pending untuk melanjutkan pembayaran.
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
    .select('id, order_code, module, product_name, amount, payment_status, qris_url, expires_at, created_at, user_id, meta')
    .eq('id', orderId)
    .single();

  if (error || !order) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  if (order.user_id !== user.id && !(await isOwnerUser(user.id))) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  if (order.payment_status !== 'pending') {
    return NextResponse.json({ error: 'Order sudah dibayar atau dibatalkan' }, { status: 400 });
  }

  const expiresAt = order.expires_at
    ? new Date(order.expires_at)
    : new Date(new Date(order.created_at).getTime() + 15 * 60 * 1000);

  if (new Date() > expiresAt) {
    return NextResponse.json({ error: 'Order sudah kedaluwarsa' }, { status: 410 });
  }

  const meta = (order.meta || {}) as Record<string, any>;

  return NextResponse.json({
    orderId: order.id,
    orderCode: order.order_code,
    module: order.module,
    productName: order.product_name,
    amount: Number(order.amount),
    qrString: order.qris_url || null,
    qrImage: meta.npay_qr_image ?? null,
    totalPayment: meta.npay_total ?? null,
    npayError: meta.npay_error ?? null,
    expiresAt: expiresAt.toISOString(),
  });
}
