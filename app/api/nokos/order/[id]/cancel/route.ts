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
    .select('id, meta')
    .eq('id', id)
    .single();

  if (!order?.meta?.smscode_order_id) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  try {
    const result = await cancelOrder(order.meta.smscode_order_id);

    await sb.from('orders').update({
      process_status: 'canceled',
      meta: {
        ...(order.meta || {}),
        smscode_status: 'CANCELED',
        smscode_refund: result.refund_amount,
      },
      updated_at: new Date().toISOString(),
    }).eq('id', order.id);

    return NextResponse.json({ ok: true, refund_amount: result.refund_amount });
  } catch (err) {
    if (err instanceof SmsCodeError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
