import { NextResponse } from 'next/server';
import { getOrder, SmsCodeError } from '@/lib/smscode';
import { createServiceClient } from '@/lib/supabase/server';

/**
 * GET /api/nokos/order/[id]
 *
 * Poll status order SMSCode.
 * [id] = DayaMart order ID (UUID)
 *
 * Returns: status, otp_code, phone_number, can_cancel, etc.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const sb = createServiceClient();

  const { data: order } = await sb
    .from('orders')
    .select('id, meta, process_status')
    .eq('id', id)
    .single();

  if (!order || !order.meta?.smscode_order_id) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  try {
    const smsOrder = await getOrder(order.meta.smscode_order_id);

    // Update meta di DayaMart jika ada perubahan
    const metaUpdate: Record<string, unknown> = {
      ...(order.meta || {}),
      smscode_status: smsOrder.status,
    };

    let processStatus = order.process_status;

    if (smsOrder.otp_code) {
      metaUpdate.otp_code = smsOrder.otp_code;
      metaUpdate.otp_received_at = smsOrder.otp_received_at;
    }

    if (smsOrder.status === 'COMPLETED') {
      processStatus = 'success';
    } else if (smsOrder.status === 'CANCELED' || smsOrder.status === 'EXPIRED') {
      processStatus = 'canceled';
    }

    if (processStatus !== order.process_status || smsOrder.otp_code) {
      await sb.from('orders').update({
        process_status: processStatus,
        meta: metaUpdate,
        updated_at: new Date().toISOString(),
      }).eq('id', order.id);
    }

    return NextResponse.json({
      ok: true,
      smscode_order_id: smsOrder.id,
      status: smsOrder.status,
      phone_number: smsOrder.phone_number,
      otp_code: smsOrder.otp_code,
      otp_received_at: smsOrder.otp_received_at,
      expires_at: smsOrder.expires_at,
      can_cancel: smsOrder.status === 'ACTIVE',
      can_finish: smsOrder.status === 'OTP_RECEIVED',
      number_obtained_at: order.meta?.smscode_number_obtained_at || null,
      change_count: order.meta?.change_count || 0,
    });
  } catch (err) {
    if (err instanceof SmsCodeError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
