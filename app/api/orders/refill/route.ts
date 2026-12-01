import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { getSprint } from '@/lib/server-config';
import { sprintRefill } from '@/lib/sprintpedia';
import { getLiveSmmServices } from '@/lib/sprint-catalog';
import { requireUser, isOwnerUser } from '@/lib/auth-guard';

/**
 * POST /api/orders/refill
 * Request a refill for a completed SMM order.
 * Only works for owner or order owner, when service is refillable.
 */
export async function POST(req: Request) {
  const auth = await requireUser();
  if (auth.response) return auth.response;
  const user = auth.user;

  const { orderId } = await req.json();
  if (!orderId) {
    return NextResponse.json({ error: 'orderId wajib' }, { status: 400 });
  }

  const sb = createServiceClient();

  const { data: order, error: orderErr } = await sb
    .from('orders')
    .select('id, user_id, provider_ref, module, payment_status, meta, products(is_refillable, refill_days)')
    .eq('id', orderId)
    .single();

  if (orderErr || !order) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  if (order.user_id !== user.id && !(await isOwnerUser(user.id))) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  if (order.module !== 'sprintpedia') {
    return NextResponse.json({ error: 'Order ini bukan SMM (SprintPedia)' }, { status: 400 });
  }

  if (order.payment_status !== 'paid' || !order.provider_ref) {
    return NextResponse.json({ error: 'Order belum dibayar atau belum dikirim ke provider' }, { status: 400 });
  }

  let isRefillable = Boolean((order.products as any)?.is_refillable);
  if (!isRefillable && order.meta?.smm_provider_code) {
    const { services } = await getLiveSmmServices();
    const matched = services.find(s => String(s.provider_code) === String(order.meta.smm_provider_code));
    isRefillable = Boolean(matched?.is_refillable);
  }

  if (!isRefillable) {
    return NextResponse.json({ error: 'Layanan tidak mendukung refill' }, { status: 400 });
  }

  const cfg = await getSprint();
  try {
    const res = await sprintRefill(cfg, order.provider_ref);
    return NextResponse.json({ ok: true, refillId: res.data?.id });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 400 });
  }
}
