import { NextResponse } from 'next/server';
import { createOrder, getOrder, SmsCodeError } from '@/lib/smscode';
import { createServiceClient } from '@/lib/supabase/server';

/**
 * POST /api/nokos/order
 *
 * Dipanggil SETELAH pembayaran QRIS dikonfirmasi.
 * Body: { dayamart_order_id, product_id?, catalog_product_id?, max_price? }
 *
 * Flow:
 * 1. Validasi order DayaMart sudah paid
 * 2. Buat order di SMSCode
 * 3. Simpan smscode_order_id + phone_number di meta order DayaMart
 * 4. Return phone_number ke frontend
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

  // Cek apakah sudah punya smscode order
  if (order.meta?.smscode_order_id) {
    // Sudah dibuat sebelumnya, kembalikan data yang ada
    return NextResponse.json({
      ok: true,
      smscode_order_id: order.meta.smscode_order_id,
      phone_number: order.meta.phone_number,
      status: order.meta.smscode_status || 'ACTIVE',
      expires_at: order.meta.smscode_expires_at,
    });
  }

  try {
    const idempotencyKey = `daya-${dayamart_order_id}`;
    const result = await createOrder({
      productId: product_id ? Number(product_id) : undefined,
      catalogProductId: catalog_product_id ? Number(catalog_product_id) : undefined,
      maxPrice: max_price ? Number(max_price) : undefined,
      quantity: 1,
      idempotencyKey,
    });

    if (result.failed_count > 0 || result.orders.length === 0) {
      return NextResponse.json({ error: 'Gagal membuat order SMSCode — tidak ada nomor tersedia' }, { status: 422 });
    }

    const smsOrder = result.orders[0];

    // Update DayaMart order dengan data SMSCode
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
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
