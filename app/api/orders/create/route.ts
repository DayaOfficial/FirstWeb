import { createServiceClient } from '@/lib/supabase/server';
import { getSettings, getKiPay } from '@/lib/server-config';
import { requireUser, isOwnerUser } from '@/lib/auth-guard';
import { getLiveSmmServices } from '@/lib/sprint-catalog';
import { getProducts, getNokosProfitRp, calcNokosSellPrice } from '@/lib/smscode';
import { generateOrderCode, MIN_TRANSACTION_AMOUNT, MAX_TRANSACTION_AMOUNT } from '@/lib/utils';
import { createKiPayTransaction } from '@/lib/kipay';
import { normalizeDigiflazzSku } from '@/lib/providers/digiflazz';
import { NextResponse } from 'next/server';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request) {
  const auth = await requireUser();
  if (auth.response) return auth.response;
  const user = auth.user;

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Payload tidak valid' }, { status: 400 });
  }

  const {
    product_id,
    plan_id,
    product_name,
    product_category,
    target_input,
    nominal_code,
    nominal_name,
    quantity: rawQuantity,
    buyer_name,
    buyer_phone,
    module_hint,
    nokos_country_id,
    nokos_platform_id,
    nokos_operator_id,
    nokos_product_id,
    nokos_catalog_product_id,
  } = body;

  const serviceSupabase = createServiceClient();
  const orderCode = generateOrderCode();

  let module = 'manual';
  let resolvedProductName = typeof product_name === 'string' && product_name.trim()
    ? product_name.trim().slice(0, 140)
    : (typeof nominal_name === 'string' && nominal_name.trim() ? nominal_name.trim().slice(0, 140) : 'Produk Digital');
  let resolvedProductId: string | null = null;
  let quantity = 1;
  let serverAmount = 0;
  const meta: Record<string, any> = {};

  // 1. NOKOS: harga wajib dihitung ulang dari katalog SMSCode + markup server
  if (module_hint === 'nokos') {
    const countryId = Number(nokos_country_id);
    const platformId = Number(nokos_platform_id);
    const nokosProdId =
      nokos_product_id !== undefined && nokos_product_id !== null && nokos_product_id !== ''
        ? Number(nokos_product_id)
        : undefined;
    const catalogProductId =
      nokos_catalog_product_id !== undefined && nokos_catalog_product_id !== null && nokos_catalog_product_id !== ''
        ? Number(nokos_catalog_product_id)
        : undefined;
    const operatorId =
      nokos_operator_id !== undefined && nokos_operator_id !== null && nokos_operator_id !== ''
        ? Number(nokos_operator_id)
        : undefined;

    if (
      !Number.isFinite(countryId) ||
      !Number.isFinite(platformId) ||
      (nokosProdId === undefined && catalogProductId === undefined) ||
      (nokosProdId !== undefined && !Number.isFinite(nokosProdId)) ||
      (catalogProductId !== undefined && !Number.isFinite(catalogProductId))
    ) {
      return NextResponse.json({ error: 'Parameter produk Nokos tidak lengkap' }, { status: 400 });
    }

    let rawProducts;
    try {
      rawProducts = await getProducts({
        countryId,
        platformId,
        ...(operatorId !== undefined && Number.isFinite(operatorId) ? { operatorId } : {}),
        limit: 100,
      });
    } catch (err: any) {
      return NextResponse.json({ error: 'Gagal memuat harga Nokos: ' + (err?.message || 'Error') }, { status: 502 });
    }

    // Prioritaskan kecocokan unik berdasarkan product.id (karena beberapa server bisa berbagi catalog_product_id)
    let matched =
      nokosProdId !== undefined
        ? rawProducts.find(p => Number(p.id) === nokosProdId)
        : undefined;

    if (!matched && catalogProductId !== undefined) {
      const candidates = rawProducts.filter(p => Number(p.catalog_product_id) === catalogProductId);
      const avail = candidates.filter(p => p.available > 0);
      const pool = avail.length > 0 ? avail : candidates;
      matched =
        (operatorId !== undefined ? pool.find(p => Number(p.operator_id) === operatorId) : undefined) ||
        pool[0];
    }

    if (!matched) {
      return NextResponse.json({ error: 'Produk Nokos tidak ditemukan atau tidak tersedia' }, { status: 404 });
    }
    if (matched.available <= 0) {
      return NextResponse.json({ error: 'Stok nomor Nokos saat ini kosong' }, { status: 400 });
    }

    const profitRp = await getNokosProfitRp();
    const calcPrice = calcNokosSellPrice(matched.price, profitRp);

    module = 'nokos';
    quantity = 1;
    serverAmount = calcPrice;
    meta.nokos_country_id = countryId;
    meta.nokos_platform_id = platformId;
    if (operatorId !== undefined) meta.nokos_operator_id = operatorId;
    meta.smscode_product_id = matched.id;
    meta.smscode_catalog_product_id = matched.catalog_product_id;
    meta.smscode_max_price = matched.price;
    meta.nokos_server_locked = true;
  }
  // 2. PRODUK DATABASE (UUID product_id)
  else if (typeof product_id === 'string' && UUID_REGEX.test(product_id)) {
    const { data: product, error: prodErr } = await serviceSupabase
      .from('products')
      .select('id, name, module, category, price_sell, provider_code, is_active')
      .eq('id', product_id)
      .single();

    if (prodErr || !product) {
      return NextResponse.json({ error: 'Produk tidak ditemukan' }, { status: 404 });
    }
    if (!product.is_active) {
      return NextResponse.json({ error: 'Produk sedang tidak aktif' }, { status: 400 });
    }

    module = product.module || 'manual';
    resolvedProductId = product.id;

    if (module === 'manual_app' || product.category === 'app_premium') {
      const { data: plans } = await serviceSupabase
        .from('product_plans')
        .select('id, plan_name, price, stock, is_active')
        .eq('product_id', product.id)
        .eq('is_active', true);

      if (plans && plans.length > 0) {
        if (!plan_id || typeof plan_id !== 'string' || !UUID_REGEX.test(plan_id)) {
          return NextResponse.json({ error: 'Silakan pilih plan aplikasi terlebih dahulu' }, { status: 400 });
        }
        const selectedPlan = plans.find((pl: any) => pl.id === plan_id);
        if (!selectedPlan) {
          return NextResponse.json({ error: 'Plan tidak ditemukan atau tidak aktif' }, { status: 404 });
        }
        if (selectedPlan.stock === 0) {
          return NextResponse.json({ error: 'Stok plan ini sudah habis' }, { status: 400 });
        }
        serverAmount = Number(selectedPlan.price);
        resolvedProductName = `${product.name} — ${selectedPlan.plan_name}`;
        meta.plan_id = selectedPlan.id;
      } else {
        serverAmount = Number(product.price_sell);
        resolvedProductName = product.name;
      }
      quantity = 1;
    } else if (module === 'digiflazz') {
      const cleanSku = normalizeDigiflazzSku(product.provider_code);
      if (!cleanSku) {
        return NextResponse.json({ error: 'Kode SKU produk belum lengkap' }, { status: 400 });
      }
      quantity = 1;
      serverAmount = Number(product.price_sell);
      resolvedProductName = product.name;
      meta.buyer_sku_code = cleanSku;
      meta.customer_no = typeof target_input === 'string' ? target_input.trim() : '';
      if (!meta.customer_no) {
        return NextResponse.json({ error: 'Nomor tujuan wajib diisi' }, { status: 400 });
      }
    } else if (module === 'sprintpedia') {
      const { data: smmLimits } = await serviceSupabase
        .from('products')
        .select('min_qty, max_qty')
        .eq('id', product.id)
        .maybeSingle();
      const qty = Math.floor(Number(rawQuantity) || 0);
      const minQty = Number(smmLimits?.min_qty) || 10;
      const maxQty = Number(smmLimits?.max_qty) || 100000;
      if (!Number.isFinite(qty) || qty < minQty || qty > maxQty) {
        return NextResponse.json({ error: `Jumlah harus antara ${minQty} - ${maxQty}` }, { status: 400 });
      }
      if (!target_input || !String(target_input).trim()) {
        return NextResponse.json({ error: 'Link / username target wajib diisi' }, { status: 400 });
      }
      quantity = qty;
      serverAmount = Math.round((Number(product.price_sell) / 1000) * qty);
      resolvedProductName = `${product.name} (${qty.toLocaleString()})`;
      meta.smm_provider_code = product.provider_code;
      meta.smm_quantity = qty;
      meta.smm_service_name = product.name;
    } else if (module === 'manual_robux') {
      if (!target_input || !String(target_input).trim()) {
        return NextResponse.json({ error: 'Data akun Roblox wajib diisi' }, { status: 400 });
      }
      quantity = 1;
      serverAmount = Number(product.price_sell);
      resolvedProductName = `Robux Vilog — ${product.name}`;
    } else {
      const qty = Math.max(1, Math.min(100, Math.floor(Number(rawQuantity) || 1)));
      quantity = qty;
      serverAmount = Number(product.price_sell) * qty;
      resolvedProductName = product.name;
    }
  }
  // 3. SMM LIVE-FETCH (tanpa product_id UUID, pakai SprintPedia service ID di nominal_code)
  else if (
    !product_id &&
    nominal_code &&
    (
      module_hint === 'sprintpedia' ||
      product_category === 'SMM' ||
      (typeof product_name === 'string' && product_name.includes('SMM')) ||
      /^\d+$/.test(String(nominal_code).trim())
    )
  ) {
    const qty = Math.floor(Number(rawQuantity) || 0);
    if (!Number.isFinite(qty) || qty <= 0) {
      return NextResponse.json({ error: 'Jumlah order SMM tidak valid' }, { status: 400 });
    }
    if (!target_input || !String(target_input).trim()) {
      return NextResponse.json({ error: 'Link / username target wajib diisi' }, { status: 400 });
    }

    const serviceIdStr = String(nominal_code).trim();
    const { services } = await getLiveSmmServices();
    let matchedService: {
      provider_code: string;
      name: string;
      price_sell: number;
      min_qty: number;
      max_qty: number;
    } | null = services.find(s => String(s.provider_code) === serviceIdStr) || null;

    if (!matchedService) {
      const { data: dbService } = await serviceSupabase
        .from('products')
        .select('name, price_sell, provider_code, min_qty, max_qty, is_active')
        .eq('module', 'sprintpedia')
        .eq('provider_code', serviceIdStr)
        .eq('is_active', true)
        .maybeSingle();

      if (dbService) {
        matchedService = {
          provider_code: String(dbService.provider_code),
          name: dbService.name,
          price_sell: Number(dbService.price_sell),
          min_qty: Number(dbService.min_qty) || 10,
          max_qty: Number(dbService.max_qty) || 100000,
        };
      }
    }

    if (!matchedService) {
      return NextResponse.json({ error: 'Layanan SMM tidak ditemukan atau sedang tidak tersedia' }, { status: 404 });
    }

    if (qty < matchedService.min_qty || qty > matchedService.max_qty) {
      return NextResponse.json({
        error: `Jumlah harus antara ${matchedService.min_qty.toLocaleString()} - ${matchedService.max_qty.toLocaleString()}`,
      }, { status: 400 });
    }

    module = 'sprintpedia';
    quantity = qty;
    serverAmount = Math.round((Number(matchedService.price_sell) / 1000) * qty);
    resolvedProductName = `${matchedService.name} (${qty.toLocaleString()})`;
    meta.smm_provider_code = matchedService.provider_code;
    meta.smm_quantity = qty;
    meta.smm_service_name = matchedService.name;
  } else {
    return NextResponse.json({ error: 'Produk tidak valid atau tidak ditemukan' }, { status: 400 });
  }

  serverAmount = Math.round(serverAmount);
  if (!Number.isFinite(serverAmount) || serverAmount < MIN_TRANSACTION_AMOUNT || serverAmount > MAX_TRANSACTION_AMOUNT) {
    const priceDetail = Number.isFinite(serverAmount)
      ? ` (nominal dihitung: Rp ${serverAmount.toLocaleString('id-ID')})`
      : '';
    return NextResponse.json(
      {
        error: `Minimal transaksi pembayaran QRIS adalah Rp ${MIN_TRANSACTION_AMOUNT.toLocaleString('id-ID')} (maksimal Rp ${MAX_TRANSACTION_AMOUNT.toLocaleString('id-ID')})${priceDetail}.`,
      },
      { status: 400 },
    );
  }

  const expiresAt = new Date();
  expiresAt.setMinutes(expiresAt.getMinutes() + 15);

  const { data: order, error } = await serviceSupabase
    .from('orders')
    .insert({
      order_code: orderCode,
      user_id: user.id,
      product_id: resolvedProductId,
      module,
      product_name: resolvedProductName,
      quantity,
      amount: serverAmount,
      buyer_name: typeof buyer_name === 'string' ? buyer_name.trim().slice(0, 100) || null : null,
      buyer_phone: typeof buyer_phone === 'string' ? buyer_phone.trim().slice(0, 30) || null : null,
      buyer_input: typeof target_input === 'string' ? target_input.trim().slice(0, 500) || null : null,
      payment_status: 'pending',
      payment_method: 'qris',
      process_status: 'waiting',
      expires_at: expiresAt.toISOString(),
      meta: Object.keys(meta).length > 0 ? meta : null,
    })
    .select('id, order_code')
    .single();

  if (error) {
    return NextResponse.json({ error: 'Gagal membuat pesanan: ' + error.message }, { status: 500 });
  }

  // Test mode HANYA untuk owner terverifikasi di DB — member selalu pakai KiPay
  let testMode = false;
  if (await isOwnerUser(user.id)) {
    const testSettings = await getSettings(['test_mode']);
    testMode = testSettings.test_mode === 'true';
  }

  let qrString: string | null = null;
  let qrImage: string | null = null;
  let kipayExpiresAt: string | null = null;
  let totalPayment: number | null = null;
  let uniqueCode: number | null = null;
  let gatewayMode: string | null = null;
  let gatewayError: string | null = null;

  if (!testMode) {
    try {
      const kipay = await getKiPay();
      const r = await createKiPayTransaction(kipay, {
        amount: serverAmount,
        note: orderCode,
      });

      if (r.ok && r.trxId && (r.qrPayload || r.amount)) {
        qrString = r.qrPayload;
        qrImage = `/api/orders/qr/${order.id}`;
        kipayExpiresAt = r.expiresAt;
        totalPayment = r.amount ?? serverAmount;
        uniqueCode = r.uniqueCode;
        gatewayMode = r.mode;

        await serviceSupabase.from('orders').update({
          payment_ref: r.trxId,
          qris_url: qrString,
          ...(kipayExpiresAt ? { expires_at: kipayExpiresAt } : {}),
          meta: {
            ...meta,
            kipay_trx_id: r.trxId,
            kipay_mode: r.mode,
            kipay_requested_amount: r.requestedAmount ?? serverAmount,
            kipay_unique_code: r.uniqueCode,
            kipay_amount: totalPayment,
            kipay_fee: r.feeAmount,
            kipay_fee_bearer: r.feeBearer,
            kipay_cancel_token: r.cancelToken,
            kipay_qr_payload: qrString,
          },
        }).eq('id', order.id);
      } else {
        gatewayError = r.error || 'Transaksi QRIS tidak valid dari KiPay';
        await serviceSupabase.from('orders').update({
          meta: { ...meta, gateway_error: gatewayError },
        }).eq('id', order.id);
      }
    } catch (err: any) {
      gatewayError = err?.message || String(err);
    }
  }

  return NextResponse.json({
    orderId: order.id,
    orderCode: order.order_code,
    qrString,
    qrImage,
    testMode,
    amount: serverAmount,
    totalPayment,
    uniqueCode,
    gatewayMode,
    gatewayError,
    expiresAt: kipayExpiresAt || expiresAt.toISOString(),
  });
}
