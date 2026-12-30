import { createServiceClient } from '@/lib/supabase/server';
import { requireOwner } from '@/lib/auth-guard';
import { runDigiflazzSync } from '@/lib/digiflazz-sync';
import { NextResponse } from 'next/server';

export const maxDuration = 60;

export async function POST() {
  // Auth check: hanya owner (terverifikasi dari profiles DB)
  const auth = await requireOwner();
  if (auth.response) return auth.response;

  const sb = createServiceClient();

  try {
    const result = await runDigiflazzSync(sb);

    // Log sync (non-blocking)
    try {
      await sb.from('sync_logs').insert({
        provider: 'digiflazz',
        action: 'price_list_sync',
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
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[sync-digiflazz] fatal:', message);

    try {
      await sb.from('sync_logs').insert({
        provider: 'digiflazz',
        action: 'price_list_sync',
        total_items: 0,
        status: 'error',
        error_message: message,
      });
    } catch {
      /* abaikan error log */
    }

    return NextResponse.json({ error: message }, { status: 500 });
  }
}
