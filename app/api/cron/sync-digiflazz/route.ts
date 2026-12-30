import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { runDigiflazzSync } from '@/lib/digiflazz-sync';
import { isCronAuthorized } from '@/lib/auth-guard';

export const maxDuration = 60;

/**
 * GET /api/cron/sync-digiflazz
 *
 * Cron job: Auto-sinkronisasi produk Digiflazz terjadwal.
 * Dilindungi oleh CRON_SECRET bearer token.
 */
export async function GET(req: Request) {
  if (!isCronAuthorized(req)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const sb = createServiceClient();

  try {
    const result = await runDigiflazzSync(sb);

    try {
      await sb.from('sync_logs').insert({
        provider: 'digiflazz',
        action: 'auto_sync',
        total_items: result.synced,
        status: !result.ok ? 'error' : result.errors > 0 ? 'partial' : 'success',
        error_message:
          result.error ||
          (result.errors > 0 ? result.error_detail || `${result.errors} batch gagal` : null),
      });
    } catch {
      /* abaikan error log */
    }

    if (!result.ok && result.synced === 0) {
      return NextResponse.json(result, { status: 400 });
    }

    return NextResponse.json(result);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';

    try {
      await sb.from('sync_logs').insert({
        provider: 'digiflazz',
        action: 'auto_sync',
        total_items: 0,
        status: 'error',
        error_message: msg,
      });
    } catch {
      /* abaikan error log */
    }

    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
