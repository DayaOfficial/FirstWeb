import { createServiceClient } from '@/lib/supabase/server';
import { requireUser, isOwnerUser } from '@/lib/auth-guard';
import { processDigiflazz } from '@/lib/process-digiflazz';
import { NextResponse } from 'next/server';

/**
 * POST /api/orders/check-digiflazz
 * Body: { order_id: string }
 *
 * Mengecek / menyinkronkan status terbaru transaksi Digiflazz yang masih `processing`.
 * Hanya boleh diakses pemilik order atau owner.
 */
export async function POST(req: Request) {
  const auth = await requireUser();
  if (auth.response) return auth.response;
  const user = auth.user;

  const { order_id } = await req.json();
  if (!order_id) {
    return NextResponse.json({ error: 'order_id wajib' }, { status: 400 });
  }

  const sb = createServiceClient();
  const { data: order } = await sb
    .from('orders')
    .select('id, user_id, module, payment_status, process_status, provider_ref, meta')
    .eq('id', order_id)
    .single();

  if (!order) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  const owner = await isOwnerUser(user.id);
  if (order.user_id !== user.id && !owner) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  if (order.module !== 'digiflazz') {
    return NextResponse.json({ error: 'Bukan order Digiflazz' }, { status: 400 });
  }

  if (order.payment_status !== 'paid') {
    return NextResponse.json({ error: 'Order belum dibayar' }, { status: 400 });
  }

  // Untuk member biasa, cegah kirim ulang order yang sudah failed — hanya sinkron order processing/waiting
  if (!owner && order.process_status === 'failed') {
    return NextResponse.json(
      { error: 'Transaksi gagal diproses. Hubungi owner untuk proses ulang atau refund.' },
      { status: 400 },
    );
  }

  const result = await processDigiflazz(order.id);
  const { data: updated } = await sb
    .from('orders')
    .select('process_status, meta')
    .eq('id', order.id)
    .single();

  const updatedMeta = (updated?.meta || {}) as Record<string, any>;

  return NextResponse.json({
    ok: result.ok,
    status: updated?.process_status || result.status || order.process_status,
    sn: updatedMeta.digi_sn || result.sn || null,
    message: updatedMeta.digi_message || updatedMeta.digi_error || result.error || null,
    rc: updatedMeta.digi_rc || result.rc || null,
    digi_status: updatedMeta.digi_status || null,
    error: result.error || null,
  });
}
