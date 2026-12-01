import { createServiceClient } from '@/lib/supabase/server';
import { getSettings } from '@/lib/server-config';
import { requireOwner } from '@/lib/auth-guard';
import { confirmOrderPaid } from '@/lib/confirm-order-paid';
import { NextResponse } from 'next/server';

/**
 * POST /api/orders/simulate-paid
 * Body: { orderId: string }
 * Simulate a successful payment — ONLY active for owner when test_mode = 'true'.
 */
export async function POST(req: Request) {
  const auth = await requireOwner();
  if (auth.response) return auth.response;

  const settings = await getSettings(['test_mode']);
  if (settings.test_mode !== 'true') {
    return NextResponse.json(
      { error: 'Mode uji tidak aktif. Aktifkan di Pengaturan owner.' },
      { status: 403 }
    );
  }

  const { orderId } = await req.json();
  if (!orderId) {
    return NextResponse.json({ error: 'orderId wajib' }, { status: 400 });
  }

  const sb = createServiceClient();
  const { data: order } = await sb
    .from('orders')
    .select('id, payment_status, user_id, module')
    .eq('id', orderId)
    .single();

  if (!order) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  if (order.payment_status !== 'pending') {
    return NextResponse.json({
      error: `Status saat ini: ${order.payment_status}, tidak bisa disimulasikan`,
    }, { status: 400 });
  }

  const res = await confirmOrderPaid(orderId, { paymentMethod: 'test_mode' });
  if (!res.ok) {
    return NextResponse.json({ error: 'Gagal: ' + (res.error || 'Unknown') }, { status: 500 });
  }

  if (order.module === 'sprintpedia' && res.smmResult) {
    if (!res.smmResult.ok) {
      return NextResponse.json({
        ok: true,
        message: 'Pembayaran disimulasikan, tapi SMM gagal: ' + res.smmResult.error,
        smm_error: res.smmResult.error,
      });
    }
    return NextResponse.json({
      ok: true,
      message: `Pembayaran disimulasikan & SMM dikirim (ID: ${res.smmResult.provider_ref})`,
      provider_ref: res.smmResult.provider_ref,
    });
  }

  if (order.module === 'digiflazz' && res.digiResult) {
    if (!res.digiResult.ok) {
      return NextResponse.json({
        ok: true,
        message: 'Pembayaran disimulasikan, tapi Digiflazz gagal: ' + res.digiResult.error,
        digi_error: res.digiResult.error,
      });
    }
    return NextResponse.json({
      ok: true,
      message: `Pembayaran disimulasikan & Digiflazz dikirim (SN: ${res.digiResult.sn || 'pending'})`,
      ref_id: res.digiResult.ref_id,
      sn: res.digiResult.sn,
    });
  }

  return NextResponse.json({ ok: true, message: 'Pembayaran disimulasikan (mode uji)' });
}
