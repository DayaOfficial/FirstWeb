import { NextResponse } from 'next/server';
import { cancelOrder, getOrder, SmsCodeError } from '@/lib/smscode';
import { createServiceClient } from '@/lib/supabase/server';
import { requireUser, isOwnerUser } from '@/lib/auth-guard';

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireUser();
  if (auth.response) return auth.response;
  const user = auth.user;

  const { id } = await params;
  const sb = createServiceClient();

  const { data: order } = await sb
    .from('orders')
    .select('id, user_id, module, meta, payment_status, process_status, created_at')
    .eq('id', id)
    .single();

  if (!order) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  if (order.user_id !== user.id && !(await isOwnerUser(user.id))) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  if (order.module !== 'nokos' || !order.meta?.smscode_order_id) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  if (order.payment_status !== 'paid') {
    return NextResponse.json({ error: 'Pembayaran belum dikonfirmasi' }, { status: 400 });
  }

  if (order.meta.otp_code) {
    return NextResponse.json({
      error: 'Kode OTP sudah diterima, pesanan tidak bisa dibatalkan lagi.',
      otp_code: order.meta.otp_code,
    }, { status: 400 });
  }

  // Cek status live di SMSCode agar tidak membatalkan nomor yang OTP-nya sudah masuk
  let liveOrder;
  try {
    liveOrder = await getOrder(Number(order.meta.smscode_order_id));
    if (liveOrder.otp_code || liveOrder.status === 'OTP_RECEIVED' || liveOrder.status === 'COMPLETED') {
      await sb.from('orders').update({
        process_status: liveOrder.status === 'COMPLETED' ? 'success' : order.process_status,
        meta: {
          ...(order.meta || {}),
          otp_code: liveOrder.otp_code || order.meta.otp_code,
          otp_received_at: liveOrder.otp_received_at || order.meta.otp_received_at,
          smscode_status: liveOrder.status,
        },
        updated_at: new Date().toISOString(),
      }).eq('id', order.id);

      return NextResponse.json({
        error: 'Kode OTP sudah diterima, pesanan tidak bisa dibatalkan lagi.',
        otp_code: liveOrder.otp_code,
      }, { status: 400 });
    }
  } catch (err) {
    if (err instanceof SmsCodeError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }

  // Enforce 2 minute minimum before cancel
  const obtainedAt = order.meta.smscode_number_obtained_at || liveOrder.created_at || order.created_at;
  const elapsed = Date.now() - new Date(obtainedAt).getTime();
  const MIN_WAIT = 2 * 60 * 1000;
  if (elapsed < MIN_WAIT) {
    const remaining = Math.ceil((MIN_WAIT - elapsed) / 1000);
    return NextResponse.json({
      error: `Tunggu ${remaining} detik lagi sebelum bisa membatalkan`,
      wait_seconds: remaining,
    }, { status: 429 });
  }

  try {
    const result = await cancelOrder(order.meta.smscode_order_id);

    await sb.from('orders').update({
      process_status: 'canceled',
      meta: {
        ...(order.meta || {}),
        smscode_status: 'CANCELED',
        smscode_refund: result.refund_amount,
        needs_refund: true,
        canceled_at: new Date().toISOString(),
      },
      updated_at: new Date().toISOString(),
    }).eq('id', order.id);

    return NextResponse.json({
      ok: true,
      refund_amount: result.refund_amount,
      needs_refund: true,
    });
  } catch (err) {
    if (err instanceof SmsCodeError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
