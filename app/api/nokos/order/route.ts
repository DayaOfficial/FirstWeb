import { NextResponse } from 'next/server';
import { createOrder, SmsCodeError } from '@/lib/smscode';
import { createServiceClient } from '@/lib/supabase/server';

/**
 * POST /api/nokos/order
 *
 * Dipanggil SETELAH pembayaran QRIS dikonfirmasi.
 * Body: { dayamart_order_id, product_id?, catalog_product_id?, max_price? }
 *
 * Flow:
 * 1. Validasi order DayaMart sudah paid
 * 2. Buat order di SMSCode (dengan 3x retry)
 * 3. Simpan smscode_order_id + phone_number di meta order DayaMart
 * 4. Jika gagal semua retry → set process_status = 'failed', uang buyer bisa di-refund manual
 * 5. Return phone_number ke frontend
 */
export async function POST(req: Request) {
  const body = await req.json();
  const { dayamart_order_id, product_id, catalog_product_id, max_price } = body;

  if (!dayamart_order_id) {
    return NextResponse.json({ error: 'dayamart_order_id wajib' }, { status: 400 });
  }
  if (!product_id && !catalog_product_id) {
    return NextResponse.json({ error: 'product_id atau catalog_product_id wajib' }, { status: 400 });
  }

  const sb = createServiceClient();

  const { data: order } = await sb
    .from('orders')
    .select('id, payment_status, process_status, meta, module')
    .eq('id', dayamart_order_id)
    .single();

  if (!order) {
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  }

  if (order.payment_status !== 'paid') {
    return NextResponse.json({ error: 'Pembayaran belum dikonfirmasi' }, { status: 400 });
  }

  // Sudah punya SMSCode order → return data yang ada
  if (order.meta?.smscode_order_id) {
    return NextResponse.json({
      ok: true,
      smscode_order_id: order.meta.smscode_order_id,
      phone_number: order.meta.phone_number,
      status: order.meta.smscode_status || 'ACTIVE',
      otp_code: order.meta.otp_code || null,
      expires_at: order.meta.smscode_expires_at,
      number_obtained_at: order.meta.smscode_number_obtained_at || null,
    });
  }

  // Retry up to 3 times
  const MAX_RETRIES = 3;
  let lastError = '';

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const idempotencyKey = `daya-${dayamart_order_id}-${attempt}`;
      const result = await createOrder({
        productId: product_id ? Number(product_id) : undefined,
        catalogProductId: catalog_product_id ? Number(catalog_product_id) : undefined,
        maxPrice: max_price ? Number(max_price) : undefined,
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
          smscode_max_price: max_price ? Number(max_price) : smsOrder.amount,
          smscode_product_id: smsOrder.product_id,
          smscode_catalog_product_id: catalog_product_id || smsOrder.catalog_product_id || product_id,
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

  // Semua retry gagal → tandai order sebagai failed + simpan alasan
  await sb.from('orders').update({
    process_status: 'failed',
    meta: {
      ...(order.meta || {}),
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
