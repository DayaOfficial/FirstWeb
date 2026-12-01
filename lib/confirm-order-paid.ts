import { createServiceClient } from '@/lib/supabase/server';
import { processSmm, type ProcessSmmResult } from '@/lib/process-smm';
import { processDigiflazz } from '@/lib/process-digiflazz';

export interface ConfirmOrderPaidResult {
  ok: boolean;
  alreadyPaid: boolean;
  status?: string;
  error?: string;
  smmResult?: ProcessSmmResult;
  digiResult?: {
    ok: boolean;
    error?: string;
    ref_id?: string;
    sn?: string;
    status?: string;
  };
}

/**
 * Atomically transitions an order from `pending` to `paid` and triggers
 * single-flight fulfillment for automated modules (SprintPedia, Digiflazz).
 */
export async function confirmOrderPaid(
  orderId: string,
  opts?: { paidAt?: string | null; paymentMethod?: string },
): Promise<ConfirmOrderPaidResult> {
  const sb = createServiceClient();

  const { data: order, error: fetchErr } = await sb
    .from('orders')
    .select('id, order_code, module, payment_status')
    .eq('id', orderId)
    .single();

  if (fetchErr || !order) {
    return { ok: false, alreadyPaid: false, error: 'Order tidak ditemukan' };
  }

  if (order.payment_status === 'paid') {
    return { ok: true, alreadyPaid: true, status: 'paid' };
  }

  if (order.payment_status !== 'pending') {
    return {
      ok: false,
      alreadyPaid: false,
      status: order.payment_status,
      error: `Status order saat ini: ${order.payment_status}`,
    };
  }

  const nowIso = new Date().toISOString();
  const updateData: Record<string, any> = {
    payment_status: 'paid',
    paid_at: opts?.paidAt || nowIso,
    updated_at: nowIso,
  };

  if (opts?.paymentMethod) {
    updateData.payment_method = opts.paymentMethod;
  }

  if (order.module === 'manual_app' || order.module === 'manual') {
    updateData.process_status = 'success';
  } else if (order.module === 'nokos') {
    updateData.process_status = 'processing';
  }

  const { data: claimed, error: updateErr } = await sb
    .from('orders')
    .update(updateData)
    .eq('id', order.id)
    .eq('payment_status', 'pending')
    .select('id, module')
    .maybeSingle();

  if (updateErr) {
    return { ok: false, alreadyPaid: false, error: updateErr.message };
  }

  if (!claimed) {
    const { data: latest } = await sb
      .from('orders')
      .select('payment_status')
      .eq('id', order.id)
      .maybeSingle();
    if (latest?.payment_status === 'paid') {
      return { ok: true, alreadyPaid: true, status: 'paid' };
    }
    return {
      ok: false,
      alreadyPaid: false,
      status: latest?.payment_status,
      error: `Status order berubah menjadi: ${latest?.payment_status || 'unknown'}`,
    };
  }

  if (claimed.module === 'sprintpedia') {
    const smmResult = await processSmm(claimed.id);
    if (!smmResult.ok) {
      console.error('[confirmOrderPaid] SMM processing gagal:', smmResult.error);
    }
    return { ok: true, alreadyPaid: false, status: 'paid', smmResult };
  }

  if (claimed.module === 'digiflazz') {
    const digiResult = await processDigiflazz(claimed.id);
    if (!digiResult.ok) {
      console.error('[confirmOrderPaid] Digiflazz processing gagal:', digiResult.error);
    }
    return { ok: true, alreadyPaid: false, status: 'paid', digiResult };
  }

  return { ok: true, alreadyPaid: false, status: 'paid' };
}
