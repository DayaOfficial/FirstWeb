import { NextResponse } from 'next/server';
import { cancelOrder, createOrder, SmsCodeError } from '@/lib/smscode';
import { createServiceClient } from '@/lib/supabase/server';

/**
 * POST /api/nokos/order/[id]/change
 *
 * Ganti nomor: cancel nomor lama di SMSCode, request nomor baru.
 * SMSCode minimum 2 menit sebelum bisa cancel.
 * Backend cek waktu → cancel old → create new → update meta.
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const sb = createServiceClient();

  const { data: order } = await sb
    .from('orders')
    .select('id, meta, payment_status, process_status')
    .eq('id', id)
    .single();

  if (!order?.meta?.smscode_order_id) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  if (order.payment_status !== 'paid') {
    return NextResponse.json({ error: 'Pembayaran belum dikonfirmasi' }, { status: 400 });
  }

  // Check 2 minute minimum
  const createdAt = order.meta.smscode_number_obtained_at || order.meta.smscode_expires_at;
  if (createdAt) {
    const elapsed = Date.now() - new Date(createdAt).getTime();
    const MIN_WAIT = 2 * 60 * 1000; // 2 minutes
    if (elapsed < MIN_WAIT) {
      const remaining = Math.ceil((MIN_WAIT - elapsed) / 1000);
      return NextResponse.json({
        error: `Tunggu ${remaining} detik lagi sebelum ganti nomor`,
        wait_seconds: remaining,
      }, { status: 429 });
    }
  }

  const oldSmsId = order.meta.smscode_order_id;
  const catalogProductId = order.meta.smscode_catalog_product_id || order.meta.smscode_product_id;

  // Step 1: Cancel old number
  try {
    await cancelOrder(oldSmsId);
  } catch (err) {
    if (err instanceof SmsCodeError) {
      // If already canceled/expired, proceed anyway
      if (err.code !== 'ORDER_ALREADY_CANCELED' && err.code !== 'ORDER_EXPIRED') {
        return NextResponse.json({ error: `Gagal membatalkan nomor lama: ${err.message}`, code: err.code }, { status: err.status });
      }
    } else {
      return NextResponse.json({ error: (err as Error).message }, { status: 500 });
    }
  }

  // Step 2: Create new order with retry
  const MAX_RETRIES = 3;
  let lastError = '';
  const changeCount = (order.meta.change_count || 0) + 1;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const idempotencyKey = `daya-change-${id}-${changeCount}-${attempt}`;
      const result = await createOrder({
        catalogProductId: catalogProductId ? Number(catalogProductId) : undefined,
        productId: order.meta.smscode_product_id ? Number(order.meta.smscode_product_id) : undefined,
        quantity: 1,
        idempotencyKey,
      });

      if (result.failed_count > 0 || result.orders.length === 0) {
        lastError = 'Tidak ada nomor tersedia';
        if (attempt < MAX_RETRIES) {
          await new Promise(r => setTimeout(r, 2000 * attempt));
          continue;
        }
        break;
      }

      const smsOrder = result.orders[0];

      await sb.from('orders').update({
        process_status: 'processing',
        meta: {
          ...(order.meta || {}),
          smscode_order_id: smsOrder.id,
          phone_number: smsOrder.phone_number,
          smscode_status: smsOrder.status,
          smscode_amount: smsOrder.amount,
          smscode_product_id: smsOrder.product_id,
          smscode_expires_at: smsOrder.expires_at,
          smscode_number_obtained_at: new Date().toISOString(),
          smscode_prev_order_id: oldSmsId,
          change_count: changeCount,
          otp_code: null,
          otp_received_at: null,
        },
        updated_at: new Date().toISOString(),
      }).eq('id', order.id);

      return NextResponse.json({
        ok: true,
        smscode_order_id: smsOrder.id,
        phone_number: smsOrder.phone_number,
        status: smsOrder.status,
        expires_at: smsOrder.expires_at,
        change_count: changeCount,
      });
    } catch (err) {
      if (err instanceof SmsCodeError) {
        lastError = err.message;
      } else {
        lastError = (err as Error).message;
      }
      if (attempt < MAX_RETRIES) {
        await new Promise(r => setTimeout(r, 2000 * attempt));
        continue;
      }
    }
  }

  // All retries failed after old number was canceled → tandai failed agar buyer bisa ajukan refund / bantuan owner
  const errorMsg = `Gagal mendapatkan nomor baru (stok kosong / tidak tersedia): ${lastError}. Nomor lama sudah dibatalkan. Hubungi WhatsApp Owner untuk refund atau dibantu pembeliannya.`;
  await sb.from('orders').update({
    process_status: 'failed',
    meta: {
      ...(order.meta || {}),
      smscode_status: 'CANCELED',
      smscode_error: errorMsg,
      smscode_failed_at: new Date().toISOString(),
      needs_refund: true,
      otp_code: null,
      otp_received_at: null,
    },
    updated_at: new Date().toISOString(),
  }).eq('id', order.id);

  return NextResponse.json({
    error: errorMsg,
    needs_refund: true,
  }, { status: 422 });
}
