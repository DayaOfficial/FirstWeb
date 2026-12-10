import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Wrench, Lock } from 'lucide-react';
import { Logo } from '@/components/brand/Logo';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { getSettings } from '@/lib/server-config';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Website Sedang Maintenance',
};

export default async function MaintenancePage() {
  const settings = await getSettings(['maintenance_mode', 'maintenance_message', 'store_name']);
  const maintenanceOn =
    process.env.MAINTENANCE_MODE === 'true' || settings.maintenance_mode === 'true';

  if (!maintenanceOn) {
    redirect('/');
  }

  // Cek apakah pengunjung sudah login sebagai owner
  let isOwner = false;
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      const sb = createServiceClient();
      const { data: prof } = await sb
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .maybeSingle();
      isOwner = prof?.role === 'owner' || user.app_metadata?.role === 'owner';
    }
  } catch {
    /* ignore */
  }

  const storeName = settings.store_name || 'DAYA MART';
  const message =
    settings.maintenance_message ||
    'Website sedang dalam proses pemeliharaan dan pengujian sistem. Layanan sementara tidak dapat diakses. Silakan kembali beberapa saat lagi.';

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4 py-12">
      <div className="w-full max-w-md bg-surface-container-lowest border border-outline-variant/40 rounded-2xl p-8 text-center shadow-soft space-y-6">
        <div className="flex flex-col items-center gap-3">
          <Logo size={52} />
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-100 text-amber-800 border border-amber-200 text-xs font-semibold">
            <Wrench size={13} /> Mode Pemeliharaan
          </span>
        </div>

        <div className="space-y-2">
          <h1 className="text-2xl font-bold text-on-surface font-[family-name:var(--font-heading)]">
            Website Sedang Maintenance
          </h1>
          <p className="text-sm text-on-surface-variant leading-relaxed">{message}</p>
        </div>

        <div className="pt-2 space-y-3 border-t border-outline-variant/20">
          {isOwner ? (
            <Link
              href="/"
              className="w-full inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full gradient-primary text-white font-semibold text-sm shadow-md hover:opacity-90 transition-all"
            >
              Masuk ke {storeName} (Mode Owner)
            </Link>
          ) : (
            <Link
              href="/login?redirect=/"
              className="inline-flex items-center justify-center gap-1.5 text-xs text-on-surface-variant hover:text-primary transition-colors"
            >
              <Lock size={12} /> Akses Khusus Owner
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
