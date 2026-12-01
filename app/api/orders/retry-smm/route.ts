import { createServiceClient } from '@/lib/supabase/server';
import { requireOwner } from '@/lib/auth-guard';
import { NextResponse } from 'next/server';
import { processSmm } from '@/lib/process-smm';

/**
 * POST /api/orders/retry-smm
 * 
 * Retry semua order SMM yang sudah dibayar tapi belum diproses.
 * Hanya untuk owner.
 */
export async function POST() {
  const auth = await requireOwner();
  if (auth.response) return auth.response;

  const sb = createServiceClient();

  // Ambil semua order SMM yang paid tapi masih waiting/failed
  const { data: orders, error } = await sb
    .from('orders')
    .select('id, order_code, process_status')
    .eq('module', 'sprintpedia')
    .eq('payment_status', 'paid')
    .in('process_status', ['waiting', 'failed'])
    .is('provider_ref', null)
    .order('created_at', { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (!orders || orders.length === 0) {
    return NextResponse.json({ ok: true, message: 'Tidak ada order SMM yang perlu di-retry', retried: 0 });
  }

  const results: any[] = [];

  for (const order of orders) {
    console.log(`[retry-smm] Processing order ${order.order_code} (${order.id})`);
    const result = await processSmm(order.id);
    results.push({
      order_code: order.order_code,
      ...result,
    });
  }

  const success = results.filter(r => r.ok).length;
  const failed = results.filter(r => !r.ok).length;

  return NextResponse.json({
    ok: true,
    total: orders.length,
    success,
    failed,
    results,
  });
}
