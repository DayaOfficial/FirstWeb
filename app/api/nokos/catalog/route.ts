import { NextResponse } from 'next/server';
import { getServices, getCountries, getProducts, getOperators, SmsCodeError } from '@/lib/smscode';
import { getSettings } from '@/lib/server-config';

/**
 * GET /api/nokos/catalog?type=services&country_id=6
 * GET /api/nokos/catalog?type=countries
 * GET /api/nokos/catalog?type=products&country_id=6&platform_id=3
 *
 * Proxy ke SMSCode catalog + tempel markup harga.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const type = searchParams.get('type') || 'services';

  try {
    const settings = await getSettings(['nokos_markup_pct', 'nokos_markup_flat']);
    const markupPct = Number(settings.nokos_markup_pct || '0');
    const markupFlat = Number(settings.nokos_markup_flat || '0');

    function applyMarkup(price: number): number {
      let final = price;
      if (markupPct > 0) final = Math.ceil(final * (1 + markupPct / 100));
      if (markupFlat > 0) final += markupFlat;
      return final;
    }

    if (type === 'countries') {
      const data = await getCountries();
      return NextResponse.json({ ok: true, data });
    }

    if (type === 'services') {
      const countryId = searchParams.get('country_id');
      const data = await getServices(countryId ? Number(countryId) : undefined);
      return NextResponse.json({ ok: true, data });
    }

    if (type === 'products') {
      const countryId = searchParams.get('country_id');
      const platformId = searchParams.get('platform_id');
      const operatorId = searchParams.get('operator_id');
      if (!countryId || !platformId) {
        return NextResponse.json({ error: 'country_id dan platform_id wajib' }, { status: 400 });
      }
      const raw = await getProducts({
        countryId: Number(countryId),
        platformId: Number(platformId),
        ...(operatorId ? { operatorId: Number(operatorId) } : {}),
        limit: 100,
      });
      const data = raw.map(p => ({ ...p, sell_price: applyMarkup(p.price), cost_price: p.price }));
      return NextResponse.json({ ok: true, data });
    }

    if (type === 'operators') {
      const countryId = searchParams.get('country_id');
      const platformId = searchParams.get('platform_id');
      if (!countryId || !platformId) {
        return NextResponse.json({ error: 'country_id dan platform_id wajib' }, { status: 400 });
      }
      const data = await getOperators(Number(countryId), Number(platformId));
      return NextResponse.json({ ok: true, data });
    }

    return NextResponse.json({ error: 'type tidak valid' }, { status: 400 });
  } catch (err) {
    if (err instanceof SmsCodeError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
