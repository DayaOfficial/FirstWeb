import { NextResponse } from 'next/server';
import { cancelOrder, createOrder, getOrder, SmsCodeError } from '@/lib/smscode';
import { createServiceClient } from '@/lib/supabase/server';
import { requireUser, isOwnerUser } from '@/lib/auth-guard';

/**
 * POST /api/nokos/order/[id]/change
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireUser();
  if (auth.response) return auth.response;
  const user = auth.user;

  const { id } = await params;
  const sb = createServiceClient();

  const { data: order } = await sb
    .from('orders')
    .select('id, user_id, module, meta, amount, payment_status, process_status, created_at')
    .eq('id', id)
    .single();

  if (!order) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  if (order.user_id !== user.id && !(await isOwnerUser(user.id))) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  if (order.module !== 'nokos' || !order.meta?.smscode_order_id) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  if (order.meta.smscode_changing) {
    return NextResponse.json({ error: 'Sedang memproses ganti nomor, mohon tunggu.' }, { status: 409 });
  }

  if (order.payment_status !== 'paid') {
    return NextResponse.json({ error: 'Pembayaran belum dikonfirmasi' }, { status: 400 });
  }

  if (order.meta.otp_code) {
    return NextResponse.json({
      error: 'Kode OTP sudah diterima, nomor tidak bisa diganti lagi.',
      otp_code: order.meta.otp_code,
    }, { status: 400 });
  }

  const oldSmsId = Number(order.meta.smscode_order_id);

  // Cek status live di SMSCode sebelum membatalkan
  let liveOrder;
  try {
    liveOrder = await getOrder(oldSmsId);
  } catch (err) {
    if (err instanceof SmsCodeError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }

  // Jika OTP ternyata sudah masuk di provider → kunci, tidak boleh diganti
  if (liveOrder.otp_code || liveOrder.status === 'OTP_RECEIVED' || liveOrder.status === 'COMPLETED') {
    await sb.from('orders').update({
      process_status: liveOrder.status === 'COMPLETED' ? 'success' : order.process_status,
      meta: {
        ...(order.meta || {}),
        otp_code: liveOrder.otp_code || order.meta.otp_code,
        otp_received_at: liveOrder.otp_received_at || order.meta.otp_received_at,
        smscode_status: liveOrder.status,
      },
      updated_at: new Date().toISOString(),
    }).eq('id', order.id);

    return NextResponse.json({
      error: 'Kode OTP sudah diterima, nomor tidak bisa diganti lagi.',
      otp_code: liveOrder.otp_code,
    }, { status: 400 });
  }

  // Cek minimal tunggu 2 menit (aturan SMSCode cancel)
  const obtainedAt = order.meta.smscode_number_obtained_at || liveOrder.created_at || order.created_at;
  if (obtainedAt) {
    const elapsed = Date.now() - new Date(obtainedAt).getTime();
    const MIN_WAIT = 2 * 60 * 1000;
    if (elapsed < MIN_WAIT) {
      const remaining = Math.ceil((MIN_WAIT - elapsed) / 1000);
      return NextResponse.json({
        error: `Tunggu ${remaining} detik lagi sebelum ganti nomor`,
        wait_seconds: remaining,
      }, { status: 429 });
    }
  }

  const catalogProductId = order.meta.smscode_catalog_product_id || liveOrder.catalog_product_id;
  const maxPrice = order.meta.smscode_max_price || liveOrder.amount || undefined;

  // Set lock agar concurrent GET/webhook tidak menimpa status menjadi canceled selama proses tukar
  await sb.from('orders').update({
    meta: {
      ...(order.meta || {}),
      smscode_changing: true,
    },
    updated_at: new Date().toISOString(),
  }).eq('id', order.id);

  // Step 1: Cancel nomor lama jika masih ACTIVE
  if (liveOrder.status !== 'CANCELED' && liveOrder.status !== 'EXPIRED') {
    try {
      await cancelOrder(oldSmsId);
    } catch (err) {
      const isAlreadyEnded =
        err instanceof SmsCodeError &&
        (err.code === 'ORDER_ALREADY_CANCELED' || err.code === 'ORDER_EXPIRED');

      if (!isAlreadyEnded) {
        // Lepas lock; nomor lama masih aktif
        await sb.from('orders').update({
          meta: {
            ...(order.meta || {}),
            smscode_changing: false,
          },
          updated_at: new Date().toISOString(),
        }).eq('id', order.id);

        if (err instanceof SmsCodeError) {
          return NextResponse.json({
            error: `Gagal mengganti nomor: ${err.message}`,
            code: err.code,
          }, { status: err.status });
        }
        return NextResponse.json({ error: (err as Error).message }, { status: 500 });
      }
    }
  }

  // Step 2: Request nomor baru dari SMSCode (pakai saldo SMSCode, buyer tidak perlu bayar lagi)
  const MAX_RETRIES = 3;
  let lastError = '';
  const changeCount = (order.meta.change_count || 0) + 1;
  const batchId = Date.now();

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const idempotencyKey = `daya-change-${id}-${batchId}-${attempt}`;
      const result = await createOrder({
        ...(catalogProductId
          ? { catalogProductId: Number(catalogProductId) }
          : { productId: Number(liveOrder.product_id || order.meta.smscode_product_id) }),
        ...(maxPrice ? { maxPrice: Number(maxPrice) } : {}),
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
      const nowIso = new Date().toISOString();

      await sb.from('orders').update({
        process_status: 'processing',
        meta: {
          ...(order.meta || {}),
          smscode_order_id: smsOrder.id,
          phone_number: smsOrder.phone_number,
          smscode_status: smsOrder.status,
          smscode_amount: smsOrder.amount,
          smscode_max_price: maxPrice ?? smsOrder.amount,
          smscode_product_id: smsOrder.product_id,
          smscode_catalog_product_id: catalogProductId || smsOrder.catalog_product_id,
          smscode_expires_at: smsOrder.expires_at,
          smscode_number_obtained_at: nowIso,
          smscode_prev_order_id: oldSmsId,
          change_count: changeCount,
          otp_code: null,
          otp_received_at: null,
          smscode_error: null,
          needs_refund: false,
          smscode_changing: false,
        },
        updated_at: nowIso,
      }).eq('id', order.id);

      return NextResponse.json({
        ok: true,
        smscode_order_id: smsOrder.id,
        phone_number: smsOrder.phone_number,
        status: smsOrder.status,
        expires_at: smsOrder.expires_at,
        number_obtained_at: nowIso,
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

  // Semua retry gagal setelah nomor lama dibatalkan → tandai failed agar buyer bisa ajukan refund / bantuan owner
  const errorMsg = `Gagal mendapatkan nomor baru (stok kosong / tidak tersedia): ${lastError}. Nomor lama sudah dibatalkan.`;
  await sb.from('orders').update({
    process_status: 'failed',
    meta: {
      ...(order.meta || {}),
      smscode_status: 'CANCELED',
      smscode_error: errorMsg,
      smscode_failed_at: new Date().toISOString(),
      needs_refund: true,
      smscode_changing: false,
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
