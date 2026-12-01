import { createServiceClient } from '@/lib/supabase/server';
import { requireOwner } from '@/lib/auth-guard';
import { NextResponse } from 'next/server';

export async function POST(req: Request) {
  try {
    const auth = await requireOwner();
    if (auth.response) return auth.response;
    const ownerUser = auth.user;

    const { userId, action } = await req.json();

    if (!userId || !['approved', 'rejected', 'blocked', 'unblocked'].includes(action)) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    }

    if (userId === ownerUser.id) {
      return NextResponse.json({ error: 'Tidak bisa mengubah status akun owner sendiri.' }, { status: 400 });
    }

    const serviceSupabase = createServiceClient();

    const { data: targetProfile } = await serviceSupabase
      .from('profiles')
      .select('role')
      .eq('id', userId)
      .maybeSingle();

    if (!targetProfile) {
      return NextResponse.json({ error: 'User tidak ditemukan.' }, { status: 404 });
    }
    if (targetProfile.role === 'owner') {
      return NextResponse.json({ error: 'Tidak bisa mengubah status akun owner.' }, { status: 403 });
    }

    const statusMap: Record<string, string> = {
      approved: 'approved',
      rejected: 'rejected',
      blocked: 'blocked',
      unblocked: 'approved',
    };
    const newStatus = statusMap[action];
    const updateData: Record<string, unknown> = { status: newStatus };
    if (action === 'approved' || action === 'unblocked') {
      updateData.approved_at = new Date().toISOString();
    }
    const { error: updateError } = await serviceSupabase
      .from('profiles')
      .update(updateData)
      .eq('id', userId);

    if (updateError) {
      console.error('[user-action] update profile error:', updateError.message);
      return NextResponse.json({ error: 'Gagal mengupdate status user.' }, { status: 500 });
    }

    // Sync role & status ke app_metadata (server-only claims)
    const { error: metaError } = await serviceSupabase.auth.admin.updateUserById(userId, {
      app_metadata: { role: targetProfile.role || 'user', status: newStatus },
    });

    if (metaError) {
      console.error('[user-action] update app_metadata error:', metaError.message);
    }

    const { error: deleteNotifError } = await serviceSupabase
      .from('notifications')
      .delete()
      .eq('user_id', userId)
      .eq('type', 'registration');

    if (deleteNotifError) {
      console.error('[user-action] delete notification error:', deleteNotifError.message);
    }

    return NextResponse.json({ success: true, status: newStatus });
  } catch (err) {
    console.error('[user-action] unexpected error:', err);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
