import { createClient, createServiceClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import OwnerPanelShell from '@/components/layout/OwnerPanelShell';

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) redirect('/login?redirect=/panel/x7k9m2-daya-owner');

  // Cek otoritatif dari service client (JANGAN fallback ke user_metadata)
  const service = createServiceClient();
  const { data: profile } = await service
    .from('profiles')
    .select('role, status, username')
    .eq('id', user.id)
    .maybeSingle();

  const isOwner = profile?.role === 'owner';
  const isActive = profile?.status === 'approved' || profile?.status === 'active';

  if (!isOwner || !isActive) {
    redirect('/');
  }

  const ownerName = profile?.username || user.user_metadata?.username || user.email?.split('@')[0] || 'Owner';

  return (
    <OwnerPanelShell ownerName={ownerName}>
      {children}
    </OwnerPanelShell>
  );
}
