import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { syncSprintPedia } from '@/app/api/owner/products/sync-sprintpedia/route';
import { isCronAuthorized } from '@/lib/auth-guard';

export async function GET(req: Request) {
  if (!isCronAuthorized(req)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const sb = createServiceClient();

  try {
    const result = await syncSprintPedia(sb);

    await sb.from('sync_logs').insert({
      provider: 'sprintpedia',
      action: 'auto_sync',
      total_items: result.total,
      status: result.errors > 0 ? 'partial' : 'success',
      error_message: result.errors > 0 ? `${result.errors} operasi gagal` : null,
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';

    await sb.from('sync_logs').insert({
      provider: 'sprintpedia',
      action: 'auto_sync',
      total_items: 0,
      status: 'error',
      error_message: message,
    });

    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
