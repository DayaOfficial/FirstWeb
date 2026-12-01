import { createServiceClient } from '@/lib/supabase/server';
import { requireOwner } from '@/lib/auth-guard';
import { NextResponse } from 'next/server';

// GET — ambil semua user (kecuali owner)
export async function GET() {
  try {
    const auth = await requireOwner();
    if (auth.response) return auth.response;

    const service = createServiceClient();
    const { data, error } = await service
      .from('profiles')
      .select('id, username, email, status, role, created_at')
      .neq('role', 'owner')
      .order('created_at', { ascending: false });

    if (error) {
      console.error('[users] fetch error:', error.message);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json(data || []);
  } catch (err) {
    console.error('[users] unexpected error:', err);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
