import { NextResponse } from 'next/server';
import { cancelOrder, SmsCodeError } from '@/lib/smscode';
import { createServiceClient } from '@/lib/supabase/server';

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const sb = createServiceClient();

  const { data: order } = await sb
    .from('orders')
    .select('id, meta, created_at')
    .eq('id', id)
    .single();

  if (!order?.meta?.smscode_order_id) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  // Enforce 2 minute minimum before cancel
  const obtainedAt = order.meta.smscode_number_obtained_at || order.created_at;
  const elapsed = Date.now() - new Date(obtainedAt).getTime();
  const MIN_WAIT = 2 * 60 * 1000; // 2 minutes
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
        needs_refund: !order.meta.otp_code,
        canceled_at: new Date().toISOString(),
      },
      updated_at: new Date().toISOString(),
    }).eq('id', order.id);

    return NextResponse.json({
      ok: true,
      refund_amount: result.refund_amount,
      needs_refund: !order.meta.otp_code,
    });
  } catch (err) {
    if (err instanceof SmsCodeError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
