import { NextResponse } from 'next/server';
import { getLiveSmmServices } from '@/lib/sprint-catalog';

export const dynamic = 'force-dynamic';

/**
 * GET /api/store/smm-live
 * Live-fetches SprintPedia services with 2-min cache and applies owner markup.
 */
export async function GET() {
  try {
    const result = await getLiveSmmServices();
    return NextResponse.json({
      services: result.services,
      total: result.services.length,
      active: result.services.length,
      fromCache: result.fromCache,
      ...(result.stale ? { stale: true } : {}),
      ...(result.error ? { error: result.error } : {}),
    });
  } catch (err: any) {
    console.error('[smm-live] unexpected error:', err);
    return NextResponse.json({ services: [], error: err.message }, { status: 500 });
  }
}
