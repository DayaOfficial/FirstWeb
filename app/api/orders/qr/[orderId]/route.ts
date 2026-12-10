import { createServiceClient } from '@/lib/supabase/server';
import { getKiPay } from '@/lib/server-config';
import { fetchKiPayQrPng } from '@/lib/kipay';
import { requireUser, isOwnerUser } from '@/lib/auth-guard';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * GET /api/orders/qr/[orderId]
 *
 * Proxy gambar QRIS PNG 500x500 dari KiPay melalui backend agar Project API Key
 * tidak pernah terekspos ke browser pelanggan.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ orderId: string }> },
) {
  const auth = await requireUser();
  if (auth.response) return auth.response;
  const user = auth.user;

  const { orderId } = await params;
  if (!orderId) {
    return NextResponse.json({ error: 'orderId wajib' }, { status: 400 });
  }

  const sb = createServiceClient();
  const { data: order, error } = await sb
    .from('orders')
    .select('id, user_id, payment_status, payment_ref, meta')
    .eq('id', orderId)
    .single();

  if (error || !order) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  if (order.user_id !== user.id && !(await isOwnerUser(user.id))) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  if (order.payment_status !== 'pending') {
    return NextResponse.json({ error: 'QR tidak lagi tersedia untuk status ini' }, { status: 410 });
  }

  const meta = (order.meta || {}) as Record<string, any>;
  const trxId = meta.kipay_trx_id || order.payment_ref;
  if (!trxId) {
    return NextResponse.json({ error: 'Transaksi QR belum dibuat' }, { status: 404 });
  }

  const kipay = await getKiPay();
  const qrRes = await fetchKiPayQrPng(kipay, String(trxId));
  if (!qrRes.ok || !qrRes.buffer) {
    return NextResponse.json({ error: qrRes.error || 'Gagal memuat gambar QR' }, { status: 502 });
  }

  return new NextResponse(qrRes.buffer, {
    status: 200,
    headers: {
      'Content-Type': qrRes.contentType || 'image/png',
      'Cache-Control': 'no-store, max-age=0',
    },
  });
}
