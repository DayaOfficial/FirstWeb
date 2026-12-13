import { NextResponse } from 'next/server';
import { createOrder, SmsCodeError } from '@/lib/smscode';
import { createServiceClient } from '@/lib/supabase/server';
import { requireUser, isOwnerUser } from '@/lib/auth-guard';

/**
 * POST /api/nokos/order
 *
 * Dipanggil SETELAH pembayaran QRIS dikonfirmasi.
 * Body: { dayamart_order_id, product_id?, catalog_product_id?, max_price? }
 */
export async function POST(req: Request) {
  const auth = await requireUser();
  if (auth.response) return auth.response;
  const user = auth.user;

  const body = await req.json();
  const { dayamart_order_id, product_id, catalog_product_id, max_price } = body;

  if (!dayamart_order_id) {
    return NextResponse.json({ error: 'dayamart_order_id wajib' }, { status: 400 });
  }

  const sb = createServiceClient();

  const { data: order } = await sb
    .from('orders')
    .select('id, user_id, payment_status, process_status, paid_at, payment_ref, payment_method, meta, module')
    .eq('id', dayamart_order_id)
    .single();

  if (!order) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  if (order.user_id !== user.id && !(await isOwnerUser(user.id))) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  if (order.module !== 'nokos') {
    return NextResponse.json({ error: 'Order ini bukan pesanan Nokos' }, { status: 400 });
  }

  if (order.payment_status !== 'paid' || order.process_status === 'canceled' || !order.paid_at) {
    return NextResponse.json({ error: 'Pembayaran belum dikonfirmasi atau pesanan dibatalkan' }, { status: 400 });
  }

  const currentMeta = (order.meta || {}) as Record<string, any>;

  if (order.payment_method !== 'test_mode' && !order.payment_ref && !currentMeta.kipay_trx_id) {
    return NextResponse.json({ error: 'Referensi pembayaran KiPay tidak valid' }, { status: 400 });
  }

  // Sudah punya SMSCode order → return data yang ada
  if (currentMeta.smscode_order_id) {
    return NextResponse.json({
      ok: true,
      smscode_order_id: currentMeta.smscode_order_id,
      phone_number: currentMeta.phone_number,
      status: currentMeta.smscode_status || 'ACTIVE',
      otp_code: currentMeta.otp_code || null,
      expires_at: currentMeta.smscode_expires_at,
      number_obtained_at: currentMeta.smscode_number_obtained_at || null,
    });
  }

  // Gunakan parameter yang dikunci server di meta saat orders/create jika tersedia
  const resolvedCatalogId = currentMeta.nokos_server_locked
    ? (currentMeta.smscode_catalog_product_id ? Number(currentMeta.smscode_catalog_product_id) : undefined)
    : Number(catalog_product_id || currentMeta.smscode_catalog_product_id || 0) || undefined;
  const resolvedProductId = currentMeta.nokos_server_locked
    ? (currentMeta.smscode_product_id ? Number(currentMeta.smscode_product_id) : undefined)
    : (product_id ? Number(product_id) : undefined);
  const resolvedMaxPrice = currentMeta.nokos_server_locked
    ? Number(currentMeta.smscode_max_price)
    : (max_price ? Number(max_price) : currentMeta.smscode_max_price ? Number(currentMeta.smscode_max_price) : undefined);

  if (!resolvedCatalogId && !resolvedProductId) {
    return NextResponse.json({ error: 'product_id atau catalog_product_id wajib' }, { status: 400 });
  }

  // Cegah double-buy akibat request bersamaan (lock TTL 45 detik)
  if (
    currentMeta.smscode_creating &&
    currentMeta.smscode_creating_at &&
    Date.now() - Number(currentMeta.smscode_creating_at) < 45000
  ) {
    return NextResponse.json({ error: 'Sedang memproses pesanan nomor Anda, mohon tunggu sebentar.' }, { status: 409 });
  }

  await sb.from('orders').update({
    meta: { ...currentMeta, smscode_creating: true, smscode_creating_at: Date.now() },
    updated_at: new Date().toISOString(),
  }).eq('id', order.id);

  // Retry up to 3 times
  const MAX_RETRIES = 3;
  let lastError = '';

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const idempotencyKey = `daya-${dayamart_order_id}-${attempt}`;
      // Percobaan pertama gunakan product_id spesifik; jika gagal/habis dan ada catalog_product_id, fallback ke catalog_product_id
      const useSpecificProductId = attempt === 1 ? resolvedProductId : (resolvedCatalogId ? undefined : resolvedProductId);
      const result = await createOrder({
        productId: useSpecificProductId,
        catalogProductId: useSpecificProductId ? undefined : resolvedCatalogId,
        maxPrice: resolvedMaxPrice,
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
          ...currentMeta,
          smscode_creating: false,
          smscode_order_id: smsOrder.id,
          phone_number: smsOrder.phone_number,
          smscode_status: smsOrder.status,
          smscode_amount: smsOrder.amount,
          smscode_max_price: resolvedMaxPrice ?? smsOrder.amount,
          smscode_product_id: smsOrder.product_id,
          smscode_catalog_product_id: resolvedCatalogId || smsOrder.catalog_product_id || resolvedProductId,
          smscode_expires_at: smsOrder.expires_at,
          smscode_number_obtained_at: new Date().toISOString(),
        },
        updated_at: new Date().toISOString(),
      }).eq('id', order.id);

      return NextResponse.json({
        ok: true,
        smscode_order_id: smsOrder.id,
        phone_number: smsOrder.phone_number,
        status: smsOrder.status,
        expires_at: smsOrder.expires_at,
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

  // Semua retry gagal → lepaskan lock + tandai order sebagai failed
  await sb.from('orders').update({
    process_status: 'failed',
    meta: {
      ...currentMeta,
      smscode_creating: false,
      smscode_error: lastError,
      smscode_failed_at: new Date().toISOString(),
      needs_refund: true,
    },
    updated_at: new Date().toISOString(),
  }).eq('id', order.id);

  return NextResponse.json({
    error: `Gagal mendapatkan nomor setelah ${MAX_RETRIES}x percobaan (stok kosong / tidak tersedia): ${lastError}. Karena pembayaran langsung tanpa saldo akun, silakan hubungi WhatsApp Owner untuk refund atau dibantu pembeliannya.`,
    needs_refund: true,
  }, { status: 422 });
}
