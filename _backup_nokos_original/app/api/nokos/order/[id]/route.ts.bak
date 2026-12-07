import { NextResponse } from 'next/server';
import { getOrder, SmsCodeError } from '@/lib/smscode';
import { createServiceClient } from '@/lib/supabase/server';
import { requireUser, isOwnerUser } from '@/lib/auth-guard';

/**
 * GET /api/nokos/order/[id]
 *
 * Poll status order SMSCode.
 * [id] = DayaMart order ID (UUID)
 */
export async function GET(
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
    .select('id, user_id, module, order_code, product_name, amount, payment_status, process_status, meta')
    .eq('id', id)
    .single();

  if (!order) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  if (order.user_id !== user.id && !(await isOwnerUser(user.id))) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  if (order.module !== 'nokos') {
    return NextResponse.json({ error: 'Bukan pesanan Nokos' }, { status: 400 });
  }

  const baseInfo = {
    order_code: order.order_code,
    product_name: order.product_name,
    amount: Number(order.amount || 0),
    error: (order.meta?.smscode_error as string) || null,
    needs_refund: Boolean(order.meta?.needs_refund),
  };

  // Order gagal sebelum dapat nomor (atau tidak punya smscode_order_id)
  if (!order.meta?.smscode_order_id) {
    if (order.process_status === 'failed') {
      return NextResponse.json({
        ok: true,
        ...baseInfo,
        status: 'FAILED',
        phone_number: null,
        otp_code: null,
        needs_refund: true,
      });
    }
    if (order.process_status === 'canceled') {
      return NextResponse.json({
        ok: true,
        ...baseInfo,
        status: 'CANCELED',
        phone_number: null,
        otp_code: null,
      });
    }
    if (order.payment_status === 'paid' && order.process_status === 'processing') {
      return NextResponse.json({
        ok: true,
        ...baseInfo,
        status: 'FAILED',
        phone_number: null,
        otp_code: null,
        needs_refund: true,
        error: baseInfo.error || 'Nomor belum dipesan secara otomatis (pembayaran terputus). Silakan hubungi WhatsApp Owner untuk dibantu pembeliannya atau refund.',
      });
    }
    return NextResponse.json({ error: 'Order SMSCode belum tersedia' }, { status: 404 });
  }

  // Sedang proses ganti nomor di server → jangan cek order lama yang sedang di-cancel
  if (order.meta.smscode_changing) {
    return NextResponse.json({
      ok: true,
      ...baseInfo,
      smscode_order_id: order.meta.smscode_order_id,
      status: 'CHANGING',
      phone_number: order.meta.phone_number || null,
      otp_code: null,
      number_obtained_at: order.meta?.smscode_number_obtained_at || null,
      change_count: order.meta?.change_count || 0,
    });
  }

  // Order sudah berstatus failed (misalnya ganti nomor gagal karena stok kosong)
  if (order.process_status === 'failed') {
    return NextResponse.json({
      ok: true,
      ...baseInfo,
      smscode_order_id: order.meta.smscode_order_id,
      status: 'FAILED',
      phone_number: order.meta.phone_number || null,
      otp_code: null,
      needs_refund: true,
    });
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
      if (!smsOrder.otp_code && !order.meta?.otp_code) {
        metaUpdate.needs_refund = true;
      }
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
      ...baseInfo,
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
      needs_refund: Boolean(metaUpdate.needs_refund),
    });
  } catch (err) {
    if (err instanceof SmsCodeError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
