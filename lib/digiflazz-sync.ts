import { createServiceClient } from '@/lib/supabase/server';
import { fetchPriceListWithMeta, normalizeDigiflazzSku, type DigiflazzProduct } from '@/lib/providers/digiflazz';
import { getSettings, type DigiflazzFetchMeta } from '@/lib/server-config';

// Mapping brand Digiflazz ke game_key di game_input_templates
const BRAND_TO_GAMEKEY: Record<string, string> = {
  'FREE FIRE': 'free_fire',
  'MOBILE LEGENDS': 'mobile_legends',
  'PUBG MOBILE': 'pubg_mobile',
  'GENSHIN IMPACT': 'genshin_impact',
  'HONKAI STAR RAIL': 'honkai_star_rail',
  'VALORANT': 'valorant',
  'ROBLOX': 'roblox',
  'HIGGS DOMINO': 'higgs_domino',
  'CALL OF DUTY MOBILE': 'codm',
  'CALL OF DUTY': 'codm',
  'EFOOTBALL': 'efootball',
  'ARENA OF VALOR': 'arena_of_valor',
  'UNDAWN': 'undawn',
  'DREAM LEAGUE SOCCER': 'dream_league',
  'CLASH OF CLANS': 'clash_of_clans',
  'LOL WILD RIFT': 'wild_rift',
  'WILD RIFT': 'wild_rift',
  'LEAGUE OF LEGENDS': 'wild_rift',
  'STEAM WALLET': 'steam_wallet',
  'STEAM': 'steam_wallet',
};

const slug = (s: string) =>
  (s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+$/, '');

export function mapDigiflazzCategory(cat: string): string {
  const c = (cat ?? '').toLowerCase();
  if (c.includes('game')) return 'Game';
  if (c.includes('pulsa')) return 'Pulsa';
  if (c.includes('data')) return 'Data';
  if (c.includes('masa aktif')) return 'Pulsa';
  if (c.includes('paket sms') || c.includes('sms & telpon')) return 'Pulsa';
  if (c.includes('aktivasi perdana')) return 'Pulsa';
  if (c.includes('pln') || c.includes('token listrik')) return 'PLN';
  if (c.includes('e-money') || c.includes('e-wallet') || c.includes('emoney')) return 'E-Wallet';
  if (
    c.includes('tv') ||
    c.includes('gas') ||
    c.includes('pdam') ||
    c.includes('bpjs') ||
    c.includes('telkom') ||
    c.includes('internet') ||
    c.includes('pascabayar') ||
    c.includes('pasca')
  ) {
    return 'Tagihan';
  }
  if (c.includes('voucher') || c.includes('aktivasi voucher')) return 'Voucher';
  return cat;
}

export interface DigiflazzSyncResult {
  ok: boolean;
  error?: string;
  synced: number;
  inserted: number;
  updated: number;
  unchanged: number;
  prepaid: number;
  pasca: number;
  inactive_skipped: number;
  errors: number;
  error_detail?: string;
  pasca_warning?: string;
  counts_by_category: Record<string, number>;
  transport?: DigiflazzFetchMeta;
  hint?: string;
}

/**
 * Shared Digiflazz product sync (dipakai oleh API owner & cron).
 * Hanya menulis kolom standar tabel `products` agar tahan perbedaan skema DB,
 * mem-preserve harga jual/status aktif/gambar yang sudah diatur owner, dan
 * tidak melaporkan sukses palsu bila insert/update database gagal.
 */
export async function runDigiflazzSync(
  sb: ReturnType<typeof createServiceClient>,
): Promise<DigiflazzSyncResult> {
  // === Fetch prepaid (wajib berhasil) ===
  const preRes = await fetchPriceListWithMeta('prepaid');
  if (preRes.error) {
    throw new Error(preRes.error);
  }
  const prepaidItems = preRes.items;

  // === Fetch pasca (best-effort jika akun belum pakai pascabayar) ===
  let pascaItems: DigiflazzProduct[] = [];
  let pascaWarning: string | undefined;
  try {
    const pasRes = await fetchPriceListWithMeta('pasca');
    if (pasRes.error) {
      pascaWarning = pasRes.error;
      console.warn('[sync-digiflazz] pasca warning:', pasRes.error);
    } else {
      pascaItems = pasRes.items;
    }
  } catch (err: unknown) {
    pascaWarning = err instanceof Error ? err.message : 'Gagal fetch pasca';
    console.warn('[sync-digiflazz] pasca fetch failed, skipping:', pascaWarning);
  }

  if (prepaidItems.length === 0 && pascaItems.length === 0) {
    return {
      ok: false,
      error:
        'Digiflazz mengembalikan 0 produk untuk akun ini. Aktifkan/pilih produk di dashboard Digiflazz (Daftar Harga / Atur Produk), atau klik tombol Raw di Koneksi & API.',
      synced: 0,
      inserted: 0,
      updated: 0,
      unchanged: 0,
      prepaid: 0,
      pasca: 0,
      inactive_skipped: 0,
      errors: 0,
      pasca_warning: pascaWarning,
      counts_by_category: {},
      transport: preRes.transport,
    };
  }

  // === Read global markup setting (izinkan 0%) ===
  const markupSettings = await getSettings(['digiflazz_markup_percent', 'digiflazz_markup_type']);
  const markupType = markupSettings.digiflazz_markup_type || 'percent';
  const rawMarkup = markupSettings.digiflazz_markup_percent;
  const markupValue = rawMarkup !== undefined && rawMarkup !== '' ? Number(rawMarkup) : 15;
  const profitType = markupType === 'nominal' ? 'fixed' : 'percent';
  const safeMarkupValue = Number.isFinite(markupValue) ? markupValue : 15;

  function calcSellPrice(modal: number): number {
    if (markupType === 'nominal') return Math.round(modal + safeMarkupValue);
    return Math.round(modal * (1 + safeMarkupValue / 100));
  }

  // === Build normalized rows (kunci objek seragam agar bulk insert PostgREST valid) ===
  interface NormalizedRow {
    module: string;
    provider_code: string;
    name: string;
    brand: string;
    category: string;
    price_modal: number;
    price_sell: number;
    game_key: string | null;
    game_slug: string | null;
    game_name: string | null;
    stock: number;
  }

  const allRows: NormalizedRow[] = [];
  const seenCodes = new Set<string>();
  const countsByCategory: Record<string, number> = {};
  let inactiveSkipped = 0;

  for (const item of prepaidItems) {
    if (!item.seller_product_status || !item.buyer_product_status) {
      inactiveSkipped++;
      continue;
    }
    const sku = String(item.buyer_sku_code || '').trim();
    if (!sku || seenCodes.has(sku)) continue;
    seenCodes.add(sku);

    const brandStr = item.brand || '';
    const brandUpper = brandStr.toUpperCase();
    const gameKey = BRAND_TO_GAMEKEY[brandUpper] ?? null;
    const category = mapDigiflazzCategory(item.category || '');
    const isGame = category === 'Game';
    const modal = Number(item.price) || 0;

    countsByCategory[category] = (countsByCategory[category] || 0) + 1;

    allRows.push({
      module: 'digiflazz',
      provider_code: sku,
      name: item.product_name,
      brand: brandStr,
      category,
      price_modal: modal,
      price_sell: calcSellPrice(modal),
      game_key: gameKey,
      game_slug: isGame ? slug(brandStr) : null,
      game_name: isGame ? brandStr : null,
      stock: item.unlimited_stock ? 9999 : Number(item.stock) || 0,
    });
  }

  for (const item of pascaItems) {
    if (!item.seller_product_status) {
      inactiveSkipped++;
      continue;
    }
    const sku = String(item.buyer_sku_code || '').trim();
    if (!sku || seenCodes.has(sku)) continue;
    seenCodes.add(sku);

    const category = mapDigiflazzCategory(item.category || '') || 'Tagihan';
    const adminFee = Number(item.price) || 0;

    countsByCategory[category] = (countsByCategory[category] || 0) + 1;

    allRows.push({
      module: 'digiflazz',
      provider_code: sku,
      name: item.product_name,
      brand: item.brand || '',
      category,
      price_modal: adminFee,
      price_sell: calcSellPrice(adminFee),
      game_key: null,
      game_slug: null,
      game_name: null,
      stock: 9999,
    });
  }

  if (allRows.length === 0) {
    return {
      ok: false,
      error: `Digiflazz mengirim ${prepaidItems.length + pascaItems.length} produk, tetapi semuanya sedang berstatus nonaktif/gangguan (${inactiveSkipped} dilewati). Aktifkan produk di dashboard Digiflazz lalu coba lagi.`,
      synced: 0,
      inserted: 0,
      updated: 0,
      unchanged: 0,
      prepaid: prepaidItems.length,
      pasca: pascaItems.length,
      inactive_skipped: inactiveSkipped,
      errors: 0,
      pasca_warning: pascaWarning,
      counts_by_category: countsByCategory,
      transport: preRes.transport,
    };
  }

  // === Read existing digiflazz products ===
  const { data: existing, error: existingErr } = await sb
    .from('products')
    .select('id, provider_code, name, brand, category, price_modal, stock, game_key, game_slug, game_name')
    .eq('module', 'digiflazz');

  if (existingErr) {
    throw new Error(`Gagal membaca produk dari database: ${existingErr.message}`);
  }

  interface ExistingProductRow {
    id: string;
    provider_code: string | null;
    name: string | null;
    brand: string | null;
    category: string | null;
    price_modal: number | string | null;
    stock: number | null;
    game_key: string | null;
    game_slug: string | null;
    game_name: string | null;
  }

  const existingMap = new Map<string, ExistingProductRow>();
  for (const r of (existing || []) as ExistingProductRow[]) {
    const skuKey = normalizeDigiflazzSku(r.provider_code);
    if (skuKey && !existingMap.has(skuKey)) {
      existingMap.set(skuKey, r);
    }
  }

  // === Split: insert baru vs update yang berubah ===
  const toInsert: (NormalizedRow & {
    is_active: boolean;
    profit_type: string;
    profit_value: number;
  })[] = [];
  const toUpdate: { id: string; updates: Partial<NormalizedRow> }[] = [];
  let unchangedCount = 0;

  for (const row of allRows) {
    const ex = existingMap.get(row.provider_code);
    if (!ex) {
      toInsert.push({
        ...row,
        // Namespace `df:` agar tidak bentrok dengan UNIQUE constraint `products_provider_code_key`
        // (mis. ID numerik SprintPedia `"1"`, `"100"`, `"180"`, `"185"` juga disimpan di tabel `products`).
        provider_code: `df:${row.provider_code}`,
        is_active: true,
        profit_type: profitType,
        profit_value: safeMarkupValue,
      });
    } else {
      const changed =
        ex.name !== row.name ||
        (ex.brand ?? '') !== row.brand ||
        (ex.category ?? '') !== row.category ||
        Number(ex.price_modal ?? 0) !== row.price_modal ||
        Number(ex.stock ?? 0) !== row.stock ||
        (ex.game_key ?? null) !== row.game_key ||
        (ex.game_slug ?? null) !== row.game_slug ||
        (ex.game_name ?? null) !== row.game_name;

      if (changed) {
        toUpdate.push({
          id: ex.id,
          updates: {
            name: row.name,
            brand: row.brand,
            category: row.category,
            price_modal: row.price_modal,
            stock: row.stock,
            game_key: row.game_key,
            game_slug: row.game_slug,
            game_name: row.game_name,
            // PRESERVE: price_sell, is_active, image_url, profit_type, profit_value
          },
        });
      } else {
        unchangedCount++;
      }
    }
  }

  // === Batch insert (500 per batch) ===
  let insertedCount = 0;
  let insertErrors = 0;
  let firstDbError: string | undefined;

  for (let i = 0; i < toInsert.length; i += 500) {
    const batch = toInsert.slice(i, i + 500);
    const { error } = await sb.from('products').insert(batch);
    if (error) {
      console.error('[sync-digiflazz] batch insert error:', error.message);
      // Fallback row-by-row bila 1-2 baris bentrok constraint agar sisa produk tetap masuk
      if (batch.length > 1 && /duplicate key|unique constraint/i.test(error.message)) {
        for (const item of batch) {
          const { error: rowErr } = await sb.from('products').insert(item);
          if (rowErr) {
            if (!firstDbError) firstDbError = rowErr.message;
            insertErrors++;
          } else {
            insertedCount++;
          }
        }
      } else {
        if (!firstDbError) firstDbError = error.message;
        insertErrors++;
      }
    } else {
      insertedCount += batch.length;
    }
  }

  // === Parallel updates ===
  let updatedCount = 0;
  let updateErrors = 0;

  for (let i = 0; i < toUpdate.length; i += 50) {
    const batch = toUpdate.slice(i, i + 50);
    await Promise.all(
      batch.map(async (u) => {
        const { error } = await sb
          .from('products')
          .update(u.updates)
          .eq('id', u.id);
        if (error) {
          if (!firstDbError) firstDbError = error.message;
          updateErrors++;
        } else {
          updatedCount++;
        }
      }),
    );
  }

  const totalErrors = insertErrors + updateErrors;
  const savedTotal = insertedCount + updatedCount + unchangedCount;

  if (allRows.length > 0 && savedTotal === 0 && totalErrors > 0) {
    throw new Error(`Gagal menyimpan produk ke database: ${firstDbError || 'Kesalahan database'}`);
  }

  return {
    ok: totalErrors === 0,
    synced: savedTotal,
    inserted: insertedCount,
    updated: updatedCount,
    unchanged: unchangedCount,
    prepaid: prepaidItems.length,
    pasca: pascaItems.length,
    inactive_skipped: inactiveSkipped,
    errors: totalErrors,
    error_detail: firstDbError,
    pasca_warning: pascaWarning,
    counts_by_category: countsByCategory,
    transport: preRes.transport,
    hint:
      prepaidItems.length < 20
        ? 'Jumlah produk di akun Digiflazz Anda masih sedikit. Aktifkan lebih banyak produk di dashboard Digiflazz, lalu sinkron ulang.'
        : undefined,
  };
}
