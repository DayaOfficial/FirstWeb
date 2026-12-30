import { NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-guard';
import { getDigiflazz } from '@/lib/server-config';
import { createServiceClient } from '@/lib/supabase/server';
import { fetchPriceListWithMeta, isDigiflazzKeyError, type DigiflazzPriceListResult } from '@/lib/providers/digiflazz';
import { mapDigiflazzCategory } from '@/lib/digiflazz-sync';

export const maxDuration = 45;
export const dynamic = 'force-dynamic';

/**
 * GET /api/owner/digiflazz/raw
 *
 * Diagnostik: menampilkan jumlah raw produk yang dikembalikan API Digiflazz
 * beserta rincian error, transport proxy/direct, pemetaan kategori, dan total di DB.
 */
export async function GET() {
  const auth = await requireOwner();
  if (auth.response) return auth.response;

  const cfg = await getDigiflazz();
  if (!cfg.username || !cfg.readKeys.length) {
    return NextResponse.json({ error: 'Konfigurasi Digiflazz belum ada. Isi di Koneksi & API.' }, { status: 400 });
  }

  let preRes: DigiflazzPriceListResult | null = null;
  let preErr: string | null = null;
  try {
    preRes = await fetchPriceListWithMeta('prepaid');
    if (preRes.error) preErr = preRes.error;
  } catch (e: unknown) {
    preErr = e instanceof Error ? e.message : 'Gagal fetch prepaid';
  }

  let pasRes: DigiflazzPriceListResult | null = null;
  let pasErr: string | null = null;
  const skipPasca = Boolean(preErr && (preRes?.rc === '83' || isDigiflazzKeyError(preRes?.rc, preErr)));
  if (skipPasca) {
    pasErr = 'Dilewati karena permintaan prepaid ditolak Digiflazz.';
  } else {
    try {
      pasRes = await fetchPriceListWithMeta('pasca');
      if (pasRes.error) pasErr = pasRes.error;
    } catch (e: unknown) {
      pasErr = e instanceof Error ? e.message : 'Gagal fetch pasca';
    }
  }

  const prepaidData = preRes?.items ?? [];
  const pascaData = pasRes?.items ?? [];

  const categoryCount: Record<string, number> = {};
  const mappedCategories: Record<string, number> = {};
  let prepaidActiveCount = 0;

  for (const item of prepaidData) {
    const cat = item.category || 'unknown';
    categoryCount[cat] = (categoryCount[cat] || 0) + 1;
    if (item.seller_product_status && item.buyer_product_status) {
      prepaidActiveCount++;
      const mapped = mapDigiflazzCategory(cat);
      mappedCategories[mapped] = (mappedCategories[mapped] || 0) + 1;
    }
  }

  const pascaCategoryCount: Record<string, number> = {};
  let pascaActiveCount = 0;
  for (const item of pascaData) {
    const cat = item.category || 'unknown';
    pascaCategoryCount[cat] = (pascaCategoryCount[cat] || 0) + 1;
    if (item.seller_product_status) {
      pascaActiveCount++;
      const mapped = mapDigiflazzCategory(cat) || 'Tagihan';
      mappedCategories[mapped] = (mappedCategories[mapped] || 0) + 1;
    }
  }

  // Hitung produk Digiflazz yang benar-benar tersimpan di DB
  const sb = createServiceClient();
  const { count: dbCount, error: dbError } = await sb
    .from('products')
    .select('*', { count: 'exact', head: true })
    .eq('module', 'digiflazz');

  return NextResponse.json({
    username: cfg.username,
    prepaid_count: prepaidData.length,
    prepaid_active_count: prepaidActiveCount,
    pasca_count: pascaData.length,
    pasca_active_count: pascaActiveCount,
    prepaid_categories: categoryCount,
    pasca_categories: pascaCategoryCount,
    mapped_categories: mappedCategories,
    prepaid_rc: preRes?.rc ?? null,
    pasca_rc: pasRes?.rc ?? null,
    prepaid_message: preRes?.message || preErr || null,
    pasca_message: pasRes?.message || pasErr || null,
    prepaid_error: preErr,
    pasca_error: pasErr,
    transport: preRes?.transport ?? null,
    tried_keys: preRes?.triedKeys ?? [],
    db_digiflazz_count: dbCount ?? 0,
    db_error: dbError?.message ?? null,
    sample_prepaid: prepaidData.slice(0, 5),
    sample_pasca: pascaData.slice(0, 5),
    hint:
      preErr
        ? preErr
        : prepaidData.length < 20
          ? 'Jumlah produk kecil. Aktifkan lebih banyak produk di dashboard Digiflazz (Atur Harga), lalu sinkron ulang.'
          : undefined,
  });
}
