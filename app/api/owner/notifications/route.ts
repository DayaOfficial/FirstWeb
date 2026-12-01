import { createServiceClient } from '@/lib/supabase/server';
import { requireOwner } from '@/lib/auth-guard';
import { NextResponse } from 'next/server';

// GET — ambil semua notifikasi (khusus owner)
export async function GET() {
  try {
    const auth = await requireOwner();
    if (auth.response) return auth.response;

    const service = createServiceClient();
    const { data, error } = await service
      .from('notifications')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json(data || []);
  } catch {
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}

// PATCH — mark as read (khusus owner)
export async function PATCH(req: Request) {
  try {
    const auth = await requireOwner();
    if (auth.response) return auth.response;

    const { id, markAll } = await req.json();
    const service = createServiceClient();

    if (markAll) {
      await service.from('notifications').update({ is_read: true }).eq('is_read', false);
    } else if (id) {
      await service.from('notifications').update({ is_read: true }).eq('id', id);
    }

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}

// DELETE — hapus notifikasi (khusus owner)
export async function DELETE(req: Request) {
  try {
    const auth = await requireOwner();
    if (auth.response) return auth.response;

    const { id } = await req.json();
    if (!id) return NextResponse.json({ error: 'id wajib' }, { status: 400 });

    const service = createServiceClient();
    await service.from('notifications').delete().eq('id', id);

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
