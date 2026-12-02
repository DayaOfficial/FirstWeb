import { createServiceClient } from '@/lib/supabase/server';
import { getNPay } from '@/lib/server-config';
import { checkNPayPaid } from '@/lib/npay';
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
 * Atomically transitions an order from `pending` (or optionally `expired`/`canceled` for owner ACC)
 * to `paid` and triggers single-flight fulfillment for automated modules (SprintPedia, Digiflazz).
 */
export async function confirmOrderPaid(
  orderId: string,
  opts?: {
    paidAt?: string | null;
    paymentMethod?: string;
    allowExpired?: boolean;
    allowCanceled?: boolean;
  },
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

  const allowedStatuses = ['pending'];
  if (opts?.allowExpired) allowedStatuses.push('expired');
  if (opts?.allowCanceled) allowedStatuses.push('canceled');

  if (!allowedStatuses.includes(order.payment_status)) {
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
    .in('payment_status', allowedStatuses)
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

/**
 * Queries NPay transaction status for an order and marks it paid if confirmed.
 */
export async function verifyAndConfirmNPayOrder(
  orderId: string,
  opts?: { allowExpired?: boolean },
): Promise<{
  paid: boolean;
  payment_status: string;
  npayStatus?: string | null;
  error?: string;
}> {
  const sb = createServiceClient();

  const { data: order, error: orderErr } = await sb
    .from('orders')
    .select('id, order_code, amount, payment_status, payment_ref, meta')
    .eq('id', orderId)
    .single();

  if (orderErr || !order) {
    return { paid: false, payment_status: 'unknown', error: 'Order tidak ditemukan' };
  }

  if (order.payment_status === 'paid') {
    return { paid: true, payment_status: 'paid' };
  }

  const eligible =
    order.payment_status === 'pending' ||
    (Boolean(opts?.allowExpired) && order.payment_status === 'expired');

  if (!eligible) {
    return { paid: false, payment_status: order.payment_status };
  }

  const npay = await getNPay();
  if (!npay.licenseKey || !npay.webhookSecret) {
    return {
      paid: false,
      payment_status: order.payment_status,
      error: 'Konfigurasi NPay belum lengkap',
    };
  }

  const meta = (order.meta || {}) as Record<string, any>;
  const txnId = meta.npay_txn_id || order.payment_ref;

  if (!txnId) {
    return {
      paid: false,
      payment_status: order.payment_status,
      error: 'ID transaksi NPay belum tersedia pada order ini',
    };
  }

  const r = await checkNPayPaid(npay, String(txnId));
  if (!r.paid) {
    return {
      paid: false,
      payment_status: order.payment_status,
      npayStatus: r.status,
      error: r.error,
    };
  }

  if (meta.npay_txn_id && r.txnId && String(r.txnId) !== String(meta.npay_txn_id)) {
    console.error('[verifyNPay] txnId mismatch:', { expected: meta.npay_txn_id, got: r.txnId });
    return { paid: false, payment_status: order.payment_status, error: 'Transaction ID NPay tidak cocok' };
  }

  const paidAmt = r.amount ?? r.baseAmount;
  if (paidAmt !== null && Number.isFinite(paidAmt) && paidAmt > 0 && paidAmt + 100 < Number(order.amount)) {
    console.error('[verifyNPay] nominal mismatch:', { paidAmt, expected: order.amount });
    return { paid: false, payment_status: order.payment_status, error: 'Nominal pembayaran NPay kurang dari tagihan' };
  }

  if (String(txnId) !== String(order.order_code)) {
    const { data: claimedElsewhere } = await sb
      .from('orders')
      .select('id')
      .eq('payment_ref', String(txnId))
      .eq('payment_status', 'paid')
      .neq('id', order.id)
      .limit(1)
      .maybeSingle();

    if (claimedElsewhere) {
      console.error('[verifyNPay] txnId sudah dipakai order lain:', claimedElsewhere.id);
      return { paid: false, payment_status: order.payment_status, error: 'ID transaksi sudah diklaim order lain' };
    }
  }

  const confirmRes = await confirmOrderPaid(order.id, {
    paidAt: r.paidAt ?? undefined,
    allowExpired: opts?.allowExpired,
  });

  return {
    paid: confirmRes.ok && confirmRes.status === 'paid',
    payment_status: confirmRes.status || order.payment_status,
    error: confirmRes.error,
  };
}
