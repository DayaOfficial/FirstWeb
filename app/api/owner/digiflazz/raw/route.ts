import { NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-guard';
import { getDigiflazz } from '@/lib/server-config';
import { fetchPriceListRaw } from '@/lib/providers/digiflazz';

/**
 * GET /api/owner/digiflazz/raw
 *
 * Diagnostik: menampilkan jumlah raw produk yang dikembalikan API Digiflazz (khusus owner).
 */
export async function GET() {
  const auth = await requireOwner();
  if (auth.response) return auth.response;

  const cfg = await getDigiflazz();
  if (!cfg.username || !cfg.readKeys.length) {
    return NextResponse.json({ error: 'Konfigurasi Digiflazz belum ada. Isi di Koneksi & API.' }, { status: 400 });
  }

  let pre: Record<string, unknown> = {};
  let pas: Record<string, unknown> = {};

  try {
    pre = await fetchPriceListRaw('prepaid');
  } catch (e: unknown) {
    pre = { error: e instanceof Error ? e.message : 'Gagal fetch prepaid' };
  }

  try {
    pas = await fetchPriceListRaw('pasca');
  } catch (e: unknown) {
    pas = { error: e instanceof Error ? e.message : 'Gagal fetch pasca' };
  }

  const prepaidData = Array.isArray((pre as Record<string, unknown>)?.data) ? (pre as Record<string, unknown[]>).data : [];
  const pascaData = Array.isArray((pas as Record<string, unknown>)?.data) ? (pas as Record<string, unknown[]>).data : [];

  // Group prepaid by category
  const categoryCount: Record<string, number> = {};
  for (const item of prepaidData as Record<string, string>[]) {
    const cat = item.category || 'unknown';
    categoryCount[cat] = (categoryCount[cat] || 0) + 1;
  }

  // Group pasca by category
  const pascaCategoryCount: Record<string, number> = {};
  for (const item of pascaData as Record<string, string>[]) {
    const cat = item.category || 'unknown';
    pascaCategoryCount[cat] = (pascaCategoryCount[cat] || 0) + 1;
  }

  return NextResponse.json({
    username: cfg.username,
    prepaid_count: prepaidData.length,
    pasca_count: pascaData.length,
    prepaid_categories: categoryCount,
    pasca_categories: pascaCategoryCount,
    prepaid_message: (pre as Record<string, unknown>).message || ((pre as Record<string, any>)?.data?.message ?? null),
    pasca_message: (pas as Record<string, unknown>).message || ((pas as Record<string, any>)?.data?.message ?? null),
    sample_prepaid: (prepaidData as unknown[]).slice(0, 5),
    sample_pasca: (pascaData as unknown[]).slice(0, 5),
    hint: prepaidData.length < 20
      ? 'Jumlah produk kecil. Aktifkan lebih banyak produk di dashboard Digiflazz (Atur Harga), lalu sinkron ulang.'
      : undefined,
  });
}
