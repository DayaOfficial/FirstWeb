import { createClient, createServiceClient } from '@/lib/supabase/server';
import { verifyAndConfirmKiPayOrder } from '@/lib/confirm-order-paid';
import { redirect } from 'next/navigation';
import ProfilView from './profil-view';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Profil Saya',
};

export default async function ProfilPage() {
  const supabase = await createClient();

  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login?redirect=/profil');
  }

  const service = createServiceClient();

  const { data: profile } = await service
    .from('profiles')
    .select('id, username, email, avatar_url, role, status, created_at')
    .eq('id', user.id)
    .maybeSingle();

  const resolvedProfile = {
    id: profile?.id ?? user.id,
    username: profile?.username ?? (user.user_metadata?.username || user.email?.split('@')[0] || 'User'),
    email: profile?.email ?? (user.email || ''),
    avatar_url: profile?.avatar_url ?? (user.user_metadata?.avatar_url || null),
    role: (profile?.role === 'owner' || (!profile && user.app_metadata?.role === 'owner'))
      ? ('owner' as const)
      : ('user' as const),
    status: profile?.status ?? ((user.app_metadata?.status as string) || 'active'),
    created_at: profile?.created_at ?? (user.created_at || new Date().toISOString()),
  };

  // Load orders milik user
  let { data: orders } = await service
    .from('orders')
    .select('id, order_code, product_name, module, amount, quantity, payment_status, process_status, created_at, expires_at, buyer_input, provider_ref, payment_ref, meta')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(100);

  // Rekonsiliasi otomatis order pending/expired 48 jam terakhir dengan KiPay
  const cutoffMs = Date.now() - 48 * 60 * 60 * 1000;
  const toCheck = (orders ?? [])
    .filter((o: any) =>
      (o.payment_status === 'pending' || o.payment_status === 'expired') &&
      new Date(o.created_at).getTime() >= cutoffMs &&
      (o.meta?.kipay_trx_id || o.payment_ref)
    )
    .slice(0, 5);

  if (toCheck.length > 0) {
    let anyUpdated = false;
    await Promise.allSettled(
      toCheck.map(async (o: any) => {
        if (!o.meta?.kipay_trx_id && !o.payment_ref) return;
        const r = await verifyAndConfirmKiPayOrder(o.id, { allowExpired: true });
        if (r.paid) anyUpdated = true;
      })
    );
    if (anyUpdated) {
      const refreshed = await service
        .from('orders')
        .select('id, order_code, product_name, module, amount, quantity, payment_status, process_status, created_at, expires_at, buyer_input, provider_ref, payment_ref, meta')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(100);
      orders = refreshed.data;
    }
  }

  // Sembunyikan hanya keranjang pending yang sudah lewat batas bayar (> 1 jam sejak dibuat) jika memang belum dibayar
  // Order yang pernah dibayar / dibatalkan / gagal / pending baru tetap tampil di riwayat
  const now = Date.now();
  const cleanedOrders = (orders ?? []).filter((o: any) => {
    if (o.payment_status === 'pending') {
      const expiresAt = o.expires_at
        ? new Date(o.expires_at).getTime()
        : new Date(o.created_at).getTime() + 15 * 60 * 1000;
      const graceMs = 60 * 60 * 1000;
      if (now > expiresAt + graceMs) {
        return false;
      }
    }
    return true;
  });

  return (
    <ProfilView
      profile={resolvedProfile}
      orders={cleanedOrders as any}
      isOwner={resolvedProfile.role === 'owner'}
    />
  );
}
