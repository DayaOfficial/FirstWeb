import { NextResponse } from 'next/server';
import { verifyWebhookSignature } from '@/lib/smscode';
import { createServiceClient } from '@/lib/supabase/server';
import { getSettings } from '@/lib/server-config';

/**
 * POST /api/nokos/webhook
 *
 * Webhook dari SMSCode.gg untuk menerima event OTP.
 *
 * Events:
 * - order.otp_received — SMS diterima, otp_code bisa null
 * - order.completed    — Order selesai
 * - order.expired      — Order expired (refund)
 * - order.canceled     — Order dibatalkan (refund)
 */
export async function POST(req: Request) {
  const rawBody = await req.text();
  let payload: any;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  // Verify signature
  const signature = req.headers.get('x-webhook-signature') || '';
  if (signature) {
    const settings = await getSettings(['smscode_webhook_secret']);
    const secret = settings.smscode_webhook_secret || '';
    if (secret) {
      const valid = await verifyWebhookSignature(rawBody, signature, secret);
      if (!valid) {
        return NextResponse.json({ error: 'Signature tidak valid' }, { status: 401 });
      }
    }
  }

  const { event, data } = payload;
  if (!event || !data?.order_id) {
    return NextResponse.json({ error: 'Event atau order_id tidak ada' }, { status: 400 });
  }

  const sb = createServiceClient();

  // Cari DayaMart order yang punya smscode_order_id ini
  const { data: orders } = await sb
    .from('orders')
    .select('id, meta, process_status')
    .contains('meta', { smscode_order_id: data.order_id });

  if (!orders || orders.length === 0) {
    return NextResponse.json({ ok: true, message: 'Order tidak ditemukan di DayaMart' });
  }

  const order = orders[0];
  const meta = { ...(order.meta || {}) };

  if (event === 'order.otp_received') {
    // Update OTP code — use sms_revision to avoid stale overwrites
    const currentRev = meta.sms_revision || 0;
    if ((data.sms_revision ?? 0) >= currentRev) {
      meta.otp_code = data.otp_code;
      meta.otp_message = data.otp_message;
      meta.sms_revision = data.sms_revision;
      meta.smscode_status = 'OTP_RECEIVED';
    }
    await sb.from('orders').update({
      meta,
      updated_at: new Date().toISOString(),
    }).eq('id', order.id);
  }

  if (event === 'order.completed') {
    meta.smscode_status = 'COMPLETED';
    await sb.from('orders').update({
      process_status: 'success',
      meta,
      updated_at: new Date().toISOString(),
    }).eq('id', order.id);
  }

  if (event === 'order.expired' || event === 'order.canceled') {
    if (meta.smscode_changing) {
      return NextResponse.json({ ok: true, message: 'Order sedang ganti nomor, abaikan event lama' });
    }
    meta.smscode_status = event === 'order.expired' ? 'EXPIRED' : 'CANCELED';
    if (!meta.otp_code) meta.needs_refund = true;
    await sb.from('orders').update({
      process_status: 'canceled',
      meta,
      updated_at: new Date().toISOString(),
    }).eq('id', order.id);
  }

  return NextResponse.json({ ok: true });
}
