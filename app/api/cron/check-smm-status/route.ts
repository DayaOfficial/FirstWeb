import { createServiceClient } from '@/lib/supabase/server';
import { NextResponse } from 'next/server';
import { getSprint } from '@/lib/server-config';
import { sprintStatusBulk } from '@/lib/sprintpedia';
import { isCronAuthorized } from '@/lib/auth-guard';

function mapStatus(s: string): string {
  const low = String(s).toLowerCase();
  if (low === 'pending') return 'pending';
  if (low === 'processing' || low === 'in progress') return 'processing';
  if (low === 'success' || low === 'completed' || low === 'sukses') return 'success';
  if (low === 'partial') return 'partial';
  if (low === 'error') return 'failed';
  if (low === 'canceled' || low === 'cancelled') return 'canceled';
  return 'processing';
}

export async function GET(req: Request) {
  if (!isCronAuthorized(req)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const cfg = await getSprint();
  if (!cfg.apiKey || !cfg.secretKey) {
    return NextResponse.json({
      ok: false,
      error: 'SprintPedia belum dikonfigurasi',
      checked: 0,
    });
  }

  const sb = createServiceClient();

  const { data: orders, error } = await sb
    .from('orders')
    .select('id, provider_ref, process_status, meta')
    .eq('module', 'sprintpedia')
    .in('process_status', ['waiting', 'pending', 'processing', 'partial'])
    .not('provider_ref', 'is', null)
    .limit(200) as { data: { id: string; provider_ref: string; process_status: string; meta: Record<string, any> | null }[] | null; error: any };

  if (error || !orders) {
    return NextResponse.json({
      ok: false,
      error: error?.message || 'Gagal query orders',
      checked: 0,
    });
  }

  if (!orders.length) {
    return NextResponse.json({ ok: true, checked: 0, updated: 0 });
  }

  const ids = orders.map(o => o.provider_ref);
  let updated = 0;
  let errors = 0;

  for (let i = 0; i < ids.length; i += 100) {
    try {
      const batchIds = ids.slice(i, i + 100);
      const res = await sprintStatusBulk(cfg, batchIds);
      const statusMap = res.orders || res.data || (typeof res === 'object' && !Array.isArray(res) ? res : {});

      for (const o of orders.slice(i, i + 100)) {
        const s = statusMap[o.provider_ref];
        if (!s?.status) continue;

        const newStatus = mapStatus(s.status);

        if (newStatus !== o.process_status) {
          const updateData: Record<string, unknown> = {
            process_status: newStatus,
            ...(newStatus === 'success' ? { completed_at: new Date().toISOString() } : {}),
          };

          if (s.start_count != null || s.remains != null) {
            updateData.meta = {
              ...(o.meta || {}),
              smm_start_count: s.start_count != null ? Number(s.start_count) : o.meta?.smm_start_count,
              smm_remains: s.remains != null ? Number(s.remains) : o.meta?.smm_remains,
              smm_charge: s.charge ?? o.meta?.smm_charge,
              smm_last_check: new Date().toISOString(),
            };
          }

          await sb.from('orders').update(updateData).eq('id', o.id);
          updated++;
        }
      }
    } catch (err: unknown) {
      console.error(`[check-smm-status] Batch error at offset ${i}:`, err);
      errors++;
    }
  }

  return NextResponse.json({
    ok: true,
    total: orders.length,
    updated,
    errors,
  });
}
