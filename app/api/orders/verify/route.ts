import { createServiceClient } from '@/lib/supabase/server';
import { requireUser, isOwnerUser } from '@/lib/auth-guard';
import { verifyAndConfirmNPayOrder } from '@/lib/confirm-order-paid';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * GET /api/orders/verify?orderId=...&manual=1
 *
 * Verifikasi pembayaran melalui NPay Transaction Status API.
 * Saat dipanggil manual (klik "Verifikasi Pembayaran"), izinkan juga konfirmasi
 * order yang terlanjur expired jika NPay melaporkan sudah dibayar/ACC.
 */
export async function GET(req: NextRequest) {
  const auth = await requireUser();
  if (auth.response) return auth.response;
  const user = auth.user;

  const orderId = req.nextUrl.searchParams.get('orderId');
  if (!orderId) {
    return NextResponse.json({ error: 'orderId wajib' }, { status: 400 });
  }
  const allowExpired = req.nextUrl.searchParams.get('manual') === '1';

  const sb = createServiceClient();
  const { data: order, error: orderErr } = await sb
    .from('orders')
    .select('id, user_id, payment_status')
    .eq('id', orderId)
    .single();

  if (orderErr || !order) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  if (order.user_id !== user.id && !(await isOwnerUser(user.id))) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  try {
    const result = await verifyAndConfirmNPayOrder(order.id, { allowExpired });
    return NextResponse.json(result);
  } catch (err: any) {
    console.error('[verify] NPay error:', err?.message || err);
    return NextResponse.json({
      paid: false,
      payment_status: order.payment_status,
      error: err?.message || 'Gagal memeriksa status NPay',
    });
  }
}
