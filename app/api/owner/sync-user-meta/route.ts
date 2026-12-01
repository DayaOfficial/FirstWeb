import { createServiceClient } from '@/lib/supabase/server';
import { requireOwner } from '@/lib/auth-guard';
import { NextResponse } from 'next/server';

/**
 * POST /api/owner/sync-user-meta
 * Sync profile role & status into server-controlled app_metadata for all users.
 */
export async function POST() {
  try {
    const auth = await requireOwner();
    if (auth.response) return auth.response;

    const serviceSupabase = createServiceClient();

    const { data: profiles, error: fetchError } = await serviceSupabase
      .from('profiles')
      .select('id, role, status');

    if (fetchError) {
      console.error('[sync-user-meta] fetch profiles error:', fetchError.message);
      return NextResponse.json({ error: 'Gagal membaca profiles' }, { status: 500 });
    }

    let synced = 0;
    let failed = 0;

    for (const p of (profiles || [])) {
      const { error: metaError } = await serviceSupabase.auth.admin.updateUserById(p.id, {
        app_metadata: { role: p.role || 'user', status: p.status || 'pending' },
      });

      if (metaError) {
        console.error(`[sync-user-meta] failed for user ${p.id}:`, metaError.message);
        failed++;
      } else {
        synced++;
      }
    }

    return NextResponse.json({ success: true, synced, failed, total: (profiles || []).length });
  } catch (err) {
    console.error('[sync-user-meta] unexpected error:', err);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
