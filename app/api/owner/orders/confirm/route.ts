import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { requireOwner } from '@/lib/auth-guard';
import { confirmOrderPaid, verifyAndConfirmKiPayOrder } from '@/lib/confirm-order-paid';
import { processSmm } from '@/lib/process-smm';
import { processDigiflazz } from '@/lib/process-digiflazz';

export const dynamic = 'force-dynamic';

/**
 * GET /api/owner/orders/confirm
 * Ambil daftar 150 pesanan terbaru beserta detail pembayaran untuk owner panel.
 */
export async function GET() {
  const auth = await requireOwner();
  if (auth.response) return auth.response;

  const sb = createServiceClient();
  const { data, error } = await sb
    .from('orders')
    .select('id, order_code, product_name, module, amount, buyer_name, buyer_input, payment_status, process_status, payment_ref, provider_ref, meta, created_at')
    .order('created_at', { ascending: false })
    .limit(150);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, orders: data || [] });
}

/**
 * POST /api/owner/orders/confirm
 * Body: { orderId: string, action: 'verify_kipay' | 'manual_approve' | 'retry_fulfill' }
 */
export async function POST(req: Request) {
  const auth = await requireOwner();
  if (auth.response) return auth.response;

  const { orderId, action } = await req.json();
  if (!orderId || !['verify_kipay', 'manual_approve', 'retry_fulfill'].includes(action)) {
    return NextResponse.json({ error: 'Parameter tidak valid' }, { status: 400 });
  }

  const sb = createServiceClient();
  const { data: order } = await sb
    .from('orders')
    .select('id, order_code, module, payment_status, process_status, provider_ref')
    .eq('id', orderId)
    .single();

  if (!order) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  if (action === 'verify_kipay') {
    const res = await verifyAndConfirmKiPayOrder(order.id, { allowExpired: true });
    if (!res.paid) {
      return NextResponse.json({
        ok: false,
        paid: false,
        payment_status: res.payment_status,
        gatewayStatus: res.gatewayStatus || null,
        error: res.error || `Status KiPay: ${res.gatewayStatus || 'belum dibayar'}`,
      });
    }
    return NextResponse.json({
      ok: true,
      paid: true,
      payment_status: 'paid',
      message: `Pembayaran ${order.order_code} dikonfirmasi dari KiPay.`,
    });
  }

  if (action === 'manual_approve') {
    const res = await confirmOrderPaid(order.id, {
      paymentMethod: 'manual_acc',
      allowExpired: true,
      allowCanceled: true,
    });
    if (!res.ok) {
      return NextResponse.json({ error: res.error || 'Gagal ACC pembayaran' }, { status: 400 });
    }
    return NextResponse.json({
      ok: true,
      alreadyPaid: res.alreadyPaid,
      message: `Order ${order.order_code} berhasil di-ACC dan diproses.`,
    });
  }

  // retry_fulfill
  if (order.payment_status !== 'paid') {
    return NextResponse.json({ error: 'Order belum berstatus paid' }, { status: 400 });
  }
  if (order.module === 'sprintpedia') {
    const r = await processSmm(order.id);
    if (!r.ok) return NextResponse.json({ error: r.error || 'Gagal proses SMM' }, { status: 500 });
    return NextResponse.json({ ok: true, message: `SMM dikirim (${r.provider_ref})` });
  }
  if (order.module === 'digiflazz') {
    const r = await processDigiflazz(order.id);
    if (!r.ok) return NextResponse.json({ error: r.error || 'Gagal proses Digiflazz' }, { status: 500 });
    return NextResponse.json({
      ok: true,
      message:
        r.status === 'success'
          ? `Digiflazz sukses${r.sn ? ` (SN: ${r.sn})` : ''}`
          : `Digiflazz status: ${r.status || 'processing'}${r.sn ? ` (SN: ${r.sn})` : ''}`,
    });
  }

  return NextResponse.json({ ok: true, message: 'Tidak ada proses otomatis untuk modul ini' });
}
