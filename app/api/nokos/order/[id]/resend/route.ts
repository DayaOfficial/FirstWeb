import { NextResponse } from 'next/server';
import { resendOrder, SmsCodeError } from '@/lib/smscode';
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
    const result = await resendOrder(order.meta.smscode_order_id);
    return NextResponse.json({ ok: true, resent: result.resent });
  } catch (err) {
    if (err instanceof SmsCodeError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
