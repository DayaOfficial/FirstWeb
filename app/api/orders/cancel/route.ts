import { createServiceClient } from '@/lib/supabase/server';
import { requireUser, isOwnerUser } from '@/lib/auth-guard';
import { NextResponse } from 'next/server';

/**
 * POST /api/orders/cancel
 * Body: { orderId: string }
 * Cancel an order — atomically only if payment_status is still 'pending'.
 */
export async function POST(req: Request) {
  const auth = await requireUser();
  if (auth.response) return auth.response;
  const user = auth.user;

  const { orderId } = await req.json();
  if (!orderId) {
    return NextResponse.json({ error: 'orderId wajib' }, { status: 400 });
  }

  const sb = createServiceClient();

  const { data: order } = await sb
    .from('orders')
    .select('id, payment_status, process_status, user_id, provider_ref, meta')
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
    }, { status: 400 });
  }

  if (order.process_status === 'success' || order.provider_ref || order.meta?.smscode_order_id) {
    return NextResponse.json({
      error: 'Pesanan sudah diproses dan tidak dapat dibatalkan',
    }, { status: 400 });
  }

  const { data: updated, error } = await sb
    .from('orders')
    .update({
      payment_status: 'canceled',
      process_status: 'canceled',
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

  return NextResponse.json({ ok: true, message: 'Pesanan dibatalkan' });
}
