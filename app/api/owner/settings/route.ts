import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { requireOwner } from '@/lib/auth-guard';

// GET — read all settings as key-value object (khusus owner)
export async function GET() {
  const auth = await requireOwner();
  if (auth.response) return auth.response;

  const sb = createServiceClient();
  const { data, error } = await sb.from('settings').select('key, value');
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const settings: Record<string, string> = {};
  (data || []).forEach((row: { key: string; value: string | null }) => {
    settings[row.key] = row.value || '';
  });

  return NextResponse.json(settings);
}

// POST — upsert one or more settings (khusus owner)
export async function POST(req: NextRequest) {
  const auth = await requireOwner();
  if (auth.response) return auth.response;

  const body = await req.json();
  const entries = body.settings || body;

  const upserts = Object.entries(entries).map(([key, value]) => ({
    key,
    value: String(value),
    updated_at: new Date().toISOString(),
  }));

  if (upserts.length === 0) {
    return NextResponse.json({ error: 'No settings provided' }, { status: 400 });
  }

  const sb = createServiceClient();
  const { error } = await sb
    .from('settings')
    .upsert(upserts, { onConflict: 'key' });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ success: true, count: upserts.length });
}
