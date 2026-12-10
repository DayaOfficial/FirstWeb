'use client';

import { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ChevronRight, User, LayoutDashboard, KeyRound, LogOut,
  Search, Filter, Camera, Trash2, Package, Loader2, RefreshCw,
  Eye, EyeOff, X, CheckCircle2, AlertCircle, ShieldCheck, Clock
} from 'lucide-react';
import { formatRupiah, formatDate } from '@/lib/utils';
import { createClient } from '@/lib/supabase/client';
import NokosSupportNotice from '@/components/nokos/nokos-support-notice';

interface Profile {
  id: string;
  username: string;
  email: string;
  avatar_url: string | null;
  role: 'user' | 'owner';
  status: string;
  created_at: string;
}

interface OrderRow {
  id: string;
  order_code: string;
  product_name: string;
  module: string;
  amount: number;
  quantity: number;
  payment_status: string;
  process_status: string;
  created_at: string;
  expires_at?: string;
  buyer_input?: string;
  provider_ref?: string | null;
  meta?: {
    smm_provider_code?: string;
    smm_quantity?: number;
    smm_service_name?: string;
    smm_start_count?: number;
    smm_remains?: number;
    smm_charge?: number;
    smm_last_check?: string;
    smm_error?: string;
    digi_sn?: string | null;
    digi_message?: string | null;
    digi_error?: string | null;
    digi_rc?: string | null;
    digi_status?: string | null;
    phone_number?: string;
    otp_code?: string;
    smscode_order_id?: number;
    smscode_status?: string;
    smscode_error?: string;
    needs_refund?: boolean;
  } | null;
}

const MODULES = [
  { value: '', label: 'Semua' },
  { value: 'digiflazz', label: 'Topup Game / Pulsa / Token' },
  { value: 'sprintpedia', label: 'SMM Panel' },
  { value: 'nokos', label: 'Nokos' },
  { value: 'manual_app', label: 'App Premium' },
  { value: 'manual_robux', label: 'Robux Vilog' },
];

const moduleLabel = (mod: string) => {
  const found = MODULES.find(m => m.value === mod);
  return found?.label || mod;
};

function getStatusStyle(status: string) {
  const styles: Record<string, string> = {
    success: 'bg-accent-green/10 text-accent-green border-accent-green/30',
    sukses: 'bg-accent-green/10 text-accent-green border-accent-green/30',
    paid: 'bg-accent-green/10 text-accent-green border-accent-green/30',
    processing: 'bg-amber-500/10 text-amber-600 border-amber-500/30',
    pending: 'bg-accent-blue/10 text-accent-blue border-accent-blue/30',
    waiting: 'bg-gray-100 text-gray-500 border-gray-300',
    failed: 'bg-error/10 text-error border-error/30',
    expired: 'bg-gray-100 text-gray-500 border-gray-300',
    canceled: 'bg-gray-100 text-gray-500 border-gray-300',
    refunded: 'bg-amber-100 text-amber-700 border-amber-300',
    partial: 'bg-amber-500/10 text-amber-600 border-amber-500/30',
  };
  return styles[status] || 'bg-gray-100 text-gray-500 border-gray-300';
}

function getStatusLabel(status: string) {
  const labels: Record<string, string> = {
    success: 'Sukses', sukses: 'Sukses', paid: 'Dibayar',
    processing: 'Diproses', pending: 'Pending',
    waiting: 'Menunggu', failed: 'Gagal',
    expired: 'Kedaluwarsa', canceled: 'Dibatalkan',
    refunded: 'Refund', partial: 'Sebagian',
  };
  return labels[status] || status;
}

interface ProfilViewProps {
  profile: Profile;
  orders: OrderRow[];
  isOwner: boolean;
}

export default function ProfilView({ profile: initialProfile, orders: initialOrders, isOwner }: ProfilViewProps) {
  const router = useRouter();
  const [profile, setProfile] = useState<Profile>(initialProfile);
  const [orders, setOrders] = useState<OrderRow[]>(initialOrders);
  const [filterModule, setFilterModule] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [showCount, setShowCount] = useState(10);
  const [uploading, setUploading] = useState(false);
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [syncingIds, setSyncingIds] = useState<Set<string>>(new Set());
  const [ownerWa, setOwnerWa] = useState('087800001232');

  useEffect(() => {
    fetch('/api/store/contact')
      .then(r => (r.ok ? r.json() : {}))
      .then((s: { owner_wa?: string }) => {
        if (s.owner_wa) setOwnerWa(s.owner_wa);
      })
      .catch(() => { });
  }, []);

  // Auto-sync SMM order statuses saat halaman dibuka
  useEffect(() => {
    const smmOrders = initialOrders.filter(
      o => o.module === 'sprintpedia' &&
        o.payment_status === 'paid' &&
        ['waiting', 'pending', 'processing'].includes(o.process_status) &&
        o.provider_ref
    );
    if (smmOrders.length === 0) return;

    const syncAll = async () => {
      for (const order of smmOrders) {
        try {
          const res = await fetch('/api/orders/check-smm', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ order_id: order.id }),
          });
          if (res.ok) {
            const data = await res.json();
            setOrders(prev => prev.map(o => {
              if (o.id !== order.id) return o;
              return {
                ...o,
                process_status: data.status,
                meta: {
                  ...o.meta,
                  smm_start_count: data.start_count != null ? Number(data.start_count) : o.meta?.smm_start_count,
                  smm_remains: data.remains != null ? Number(data.remains) : o.meta?.smm_remains,
                },
              };
            }));
          }
        } catch { /* ignore */ }
      }
    };
    syncAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Manual sync individual order (SMM atau Digiflazz)
  const handleSyncOrder = async (orderId: string, module = 'sprintpedia') => {
    setSyncingIds(prev => new Set(prev).add(orderId));
    try {
      const endpoint = module === 'digiflazz' ? '/api/orders/check-digiflazz' : '/api/orders/check-smm';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order_id: orderId }),
      });
      if (res.ok) {
        const data = await res.json();
        setOrders(prev => prev.map(o => {
          if (o.id !== orderId) return o;
          if (module === 'digiflazz') {
            return {
              ...o,
              process_status: data.status || o.process_status,
              meta: {
                ...o.meta,
                digi_sn: data.sn !== undefined ? data.sn : o.meta?.digi_sn,
                digi_message: data.message !== undefined ? data.message : o.meta?.digi_message,
                digi_rc: data.rc !== undefined ? data.rc : o.meta?.digi_rc,
                digi_status: data.digi_status !== undefined ? data.digi_status : o.meta?.digi_status,
                digi_error: data.status === 'failed' ? (data.error || data.message || o.meta?.digi_error) : null,
              },
            };
          }
          return {
            ...o,
            process_status: data.status,
            meta: {
              ...o.meta,
              smm_start_count: data.start_count != null ? Number(data.start_count) : o.meta?.smm_start_count,
              smm_remains: data.remains != null ? Number(data.remains) : o.meta?.smm_remains,
            },
          };
        }));
      }
    } catch { /* ignore */ }
    setSyncingIds(prev => { const n = new Set(prev); n.delete(orderId); return n; });
  };

  const [checkingPayId, setCheckingPayId] = useState<string | null>(null);
  const [payCheckMsg, setPayCheckMsg] = useState<Record<string, string>>({});

  const handleCheckPayment = async (order: OrderRow) => {
    if (checkingPayId) return;
    setCheckingPayId(order.id);
    setPayCheckMsg(prev => ({ ...prev, [order.id]: '' }));
    try {
      const res = await fetch(`/api/orders/verify?orderId=${order.id}&manual=1`);
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.paid) {
        setOrders(prev =>
          prev.map(o =>
            o.id === order.id
              ? {
                ...o,
                payment_status: 'paid',
                process_status:
                  o.module === 'manual_app' || o.module === 'manual'
                    ? 'success'
                    : o.module === 'nokos'
                      ? 'processing'
                      : o.process_status,
              }
              : o
          )
        );
        router.refresh();
        if (order.module === 'nokos') {
          router.push(`/nokos?resume=${order.id}`);
        }
      } else {
        const info = data?.error || (data?.gatewayStatus ? `Status pembayaran: ${data.gatewayStatus}` : 'Pembayaran belum terdeteksi di KiPay.');
        setPayCheckMsg(prev => ({ ...prev, [order.id]: info }));
      }
    } catch {
      setPayCheckMsg(prev => ({ ...prev, [order.id]: 'Gagal mengecek status pembayaran (jaringan).' }));
    }
    setCheckingPayId(null);
  };

  // Password change modal state
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [pwCurrent, setPwCurrent] = useState('');
  const [pwNew, setPwNew] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [pwShowCurrent, setPwShowCurrent] = useState(false);
  const [pwShowNew, setPwShowNew] = useState(false);
  const [pwShowConfirm, setPwShowConfirm] = useState(false);
  const [pwLoading, setPwLoading] = useState(false);
  const [pwError, setPwError] = useState('');
  const [pwSuccess, setPwSuccess] = useState(false);

  const resetPasswordForm = () => {
    setPwCurrent(''); setPwNew(''); setPwConfirm('');
    setPwShowCurrent(false); setPwShowNew(false); setPwShowConfirm(false);
    setPwError(''); setPwSuccess(false); setPwLoading(false);
  };

  const openPasswordModal = () => { resetPasswordForm(); setShowPasswordModal(true); };
  const closePasswordModal = () => { setShowPasswordModal(false); resetPasswordForm(); };

  // Client-side validation
  const pwNewValid = pwNew.length >= 8 && /[A-Z]/.test(pwNew) && /[0-9]/.test(pwNew);
  const pwConfirmMatch = pwNew === pwConfirm && pwConfirm.length > 0;
  const pwSameAsOld = pwCurrent.length > 0 && pwNew === pwCurrent;
  const pwFormValid = pwCurrent.length > 0 && pwNewValid && pwConfirmMatch && !pwSameAsOld;

  const handleChangePassword = async () => {
    if (!pwFormValid) return;
    setPwLoading(true); setPwError('');
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: pwCurrent, newPassword: pwNew }),
      });
      const data = await res.json();
      if (res.ok) {
        setPwSuccess(true);
        setTimeout(() => closePasswordModal(), 2000);
      } else {
        setPwError(data.error || 'Gagal mengubah password.');
      }
    } catch {
      setPwError('Terjadi kesalahan jaringan. Coba lagi.');
    }
    setPwLoading(false);
  };

  // Auto-scroll ke section berdasarkan hash (#riwayat, #pengaturan)
  useEffect(() => {
    const hash = window.location.hash.replace('#', '');
    if (hash) {
      setTimeout(() => {
        const el = document.getElementById(hash);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 300);
    }
  }, []);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !profile) return;
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (!allowed.includes(file.type)) { alert('Format avatar harus JPG, PNG, WebP, atau GIF'); return; }
    if (file.size > 2 * 1024 * 1024) { alert('Ukuran file maksimal 2MB'); return; }

    setUploading(true);
    try {
      const supabase = createClient();
      const extMap: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
      const ext = extMap[file.type] || 'jpg';
      const filePath = `${profile.id}/avatar.${ext}`;

      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(filePath, file, { upsert: true });

      if (uploadError) throw uploadError;

      const { data: { publicUrl } } = supabase.storage
        .from('avatars')
        .getPublicUrl(filePath);

      await supabase
        .from('profiles')
        .update({ avatar_url: publicUrl, updated_at: new Date().toISOString() })
        .eq('id', profile.id);

      setProfile(prev => ({ ...prev, avatar_url: publicUrl }));
    } catch {
      alert('Gagal upload avatar. Pastikan bucket "avatars" sudah dibuat di Supabase Storage.');
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (!profile) return;
    try {
      const supabase = createClient();
      await supabase
        .from('profiles')
        .update({ avatar_url: null, updated_at: new Date().toISOString() })
        .eq('id', profile.id);
      setProfile(prev => ({ ...prev, avatar_url: null }));
    } catch {
      // ignore
    }
  };

  const handleLogout = async () => {
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
    } catch {
      // ignore
    }
    router.push('/');
    router.refresh();
  };

  // Filter & search
  const filteredOrders = orders
    .filter(o => !filterModule || o.module === filterModule)
    .filter(o => !searchQuery.trim() || o.order_code.toLowerCase().includes(searchQuery.toLowerCase()) || (o.product_name || '').toLowerCase().includes(searchQuery.toLowerCase()));

  const visibleOrders = filteredOrders.slice(0, showCount);
  const hasMore = filteredOrders.length > showCount;

  return (
    <div className="space-y-8 animate-fade-in">
      {/* Breadcrumb */}
      <nav className="flex items-center gap-2 text-sm text-on-surface-variant">
        <Link href="/" className="hover:text-primary transition-colors">Beranda</Link>
        <ChevronRight size={14} />
        <span className="text-primary font-semibold">Profil Saya</span>
      </nav>

      <h1 className="text-2xl lg:text-3xl font-bold text-primary font-[family-name:var(--font-heading)] flex items-center gap-2">
        <User size={28} /> Profil Saya
      </h1>

      {/* Profile Card — Redesigned */}
      <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant/30 shadow-soft overflow-hidden">
        {/* Gradient Banner — taller */}
        <div className="gradient-primary h-28 relative" />

        {/* Content area — avatar overlapping gradient edge */}
        <div className="px-6 pb-6 relative">
          {/* Avatar — centered, overlaps gradient by ~60% */}
          <div className="flex justify-center sm:justify-start -mt-14 mb-4">
            <div className="relative group">
              {profile.avatar_url ? (
                <img src={profile.avatar_url} alt="Avatar"
                  className="w-24 h-24 rounded-full border-[5px] border-surface-container-lowest object-cover shadow-lg" />
              ) : (
                <div className="w-24 h-24 rounded-full border-[5px] border-surface-container-lowest bg-surface-container-high flex items-center justify-center shadow-lg">
                  <span className="text-3xl font-bold text-on-surface-variant/60">{profile.username.charAt(0).toUpperCase()}</span>
                </div>
              )}
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                className="absolute bottom-1 right-1 w-8 h-8 rounded-full gradient-primary flex items-center justify-center text-white shadow-md hover:opacity-90 transition-opacity disabled:opacity-50 ring-2 ring-surface-container-lowest"
              >
                {uploading ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
              </button>
              <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={handleAvatarUpload} className="hidden" />
            </div>
          </div>

          {/* Name & Email — fully in white area, centered on mobile */}
          <div className="text-center sm:text-left mb-6">
            <h2 className="text-xl font-bold text-on-surface font-[family-name:var(--font-heading)]">{profile.username}</h2>
            <p className="text-sm text-on-surface-variant mt-0.5">{profile.email}</p>
          </div>

          {/* Info Grid — 4 columns, separated by border */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-0 rounded-xl border border-outline-variant/30 overflow-hidden mb-6">
            <div className="p-4 text-center border-r border-b sm:border-b-0 border-outline-variant/30">
              <p className="text-[11px] text-on-surface-variant uppercase tracking-wider mb-1">Member Sejak</p>
              <p className="text-sm font-bold text-on-surface">{new Date(profile.created_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
            </div>
            <div className="p-4 text-center border-b sm:border-b-0 sm:border-r border-outline-variant/30">
              <p className="text-[11px] text-on-surface-variant uppercase tracking-wider mb-1">Status</p>
              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${(profile.status === 'approved' || profile.status === 'active') ? 'bg-accent-green/10 text-accent-green border border-accent-green/30' : 'bg-amber-100 text-amber-700 border border-amber-300'}`}>
                {(profile.status === 'approved' || profile.status === 'active') ? '● Aktif' : profile.status === 'pending' ? '● Menunggu' : (profile.status || '● Aktif')}
              </span>
            </div>
            <div className="p-4 text-center border-r border-outline-variant/30">
              <p className="text-[11px] text-on-surface-variant uppercase tracking-wider mb-1">Total Transaksi</p>
              <p className="text-sm font-bold text-on-surface">{orders.length}</p>
            </div>
            <div className="p-4 text-center">
              <p className="text-[11px] text-on-surface-variant uppercase tracking-wider mb-1">Total Belanja</p>
              <p className="text-sm font-bold text-primary">
                {formatRupiah(orders.filter(o => o.payment_status === 'paid').reduce((sum, o) => sum + (o.amount || 0), 0))}
              </p>
            </div>
          </div>

          {/* Action Buttons Row */}
          <div className="flex flex-wrap gap-2">
            {profile.avatar_url && (
              <button onClick={handleRemoveAvatar}
                className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold text-on-surface-variant bg-surface-container-high hover:bg-surface-container border border-outline-variant/30 transition-colors">
                <Trash2 size={14} /> Hapus Foto
              </button>
            )}
            <button onClick={openPasswordModal}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold text-on-surface-variant bg-surface-container-high hover:bg-surface-container border border-outline-variant/30 transition-colors">
              <KeyRound size={14} /> Ganti Password
            </button>
            {isOwner && (
              <Link href="/panel/x7k9m2-daya-owner"
                className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold text-white gradient-primary shadow-sm hover:opacity-90 transition-opacity">
                <LayoutDashboard size={14} /> Panel Owner
              </Link>
            )}
            <button onClick={handleLogout}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold text-error bg-error/5 hover:bg-error/10 border border-error/20 transition-colors ml-auto">
              <LogOut size={14} /> Keluar
            </button>
          </div>
        </div>
      </div>

      {/* Riwayat Transaksi */}
      <section id="riwayat" className="space-y-4 scroll-mt-20">
        <h2 className="text-lg font-bold text-on-surface font-[family-name:var(--font-heading)]">Riwayat Transaksi</h2>

        {/* Filter & Search */}
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <Search size={16} className="text-on-surface-variant" />
            </div>
            <input type="text" value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
              placeholder="Cari kode pesanan..."
              className="w-full pl-10 pr-4 py-2.5 border border-outline-variant rounded-xl bg-surface-container-lowest text-sm focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary transition-all" />
          </div>
          <div className="relative">
            <Filter size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none" />
            <select value={filterModule} onChange={e => setFilterModule(e.target.value)}
              className="pl-9 pr-8 py-2.5 border border-outline-variant rounded-xl bg-surface-container-lowest text-sm focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary appearance-none cursor-pointer min-w-[160px]">
              {MODULES.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </div>
        </div>

        {/* Order List */}
        <div className="bg-surface-container-lowest rounded-xl border border-outline-variant/30 shadow-soft overflow-hidden divide-y divide-outline-variant/30">
          {visibleOrders.map(order => {
            const isPending = order.payment_status === 'pending';
            const expiresAt = order.expires_at
              ? new Date(order.expires_at)
              : new Date(new Date(order.created_at).getTime() + 15 * 60 * 1000);
            const isExpired = new Date() > expiresAt;
            const canResume = isPending && !isExpired;
            const isExpanded = expandedOrderId === order.id;

            return (
              <div key={order.id}>
                <button
                  onClick={() => setExpandedOrderId(isExpanded ? null : order.id)}
                  className="w-full p-4 hover:bg-surface-container-low transition-colors text-left"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                    <div className="flex-1 min-w-0">
                      <p className="text-xs text-on-surface-variant font-mono">{order.order_code}</p>
                      <p className="text-sm font-semibold text-on-surface truncate">{order.product_name || 'Produk'}</p>
                      <p className="text-xs text-on-surface-variant mt-0.5">{formatDate(order.created_at)}</p>
                    </div>
                    <div className="flex items-center gap-3 sm:gap-4 shrink-0">
                      <p className="text-sm font-bold text-on-surface font-[family-name:var(--font-heading)]">{formatRupiah(order.amount)}</p>
                      <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-semibold border ${getStatusStyle(order.process_status)}`}>
                        {getStatusLabel(order.process_status)}
                      </span>
                      <ChevronRight size={16} className={`text-on-surface-variant transition-transform duration-200 ${isExpanded ? 'rotate-90' : ''}`} />
                    </div>
                  </div>
                </button>

                {/* Detail Panel */}
                {isExpanded && (
                  <div className="px-4 pb-4 space-y-3 animate-fade-in border-t border-outline-variant/20 bg-surface-container-low/50">
                    <div className="grid grid-cols-2 gap-3 pt-3">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-on-surface-variant mb-0.5">Kode Pesanan</p>
                        <p className="text-xs font-mono font-semibold text-on-surface">{order.order_code}</p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-on-surface-variant mb-0.5">Kategori</p>
                        <p className="text-xs font-semibold text-on-surface">{moduleLabel(order.module)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-on-surface-variant mb-0.5">Status Pembayaran</p>
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${getStatusStyle(order.payment_status)}`}>
                          {getStatusLabel(order.payment_status)}
                        </span>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-on-surface-variant mb-0.5">Status Proses</p>
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${getStatusStyle(order.process_status)}`}>
                          {getStatusLabel(order.process_status)}
                        </span>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-on-surface-variant mb-0.5">Total</p>
                        <p className="text-sm font-bold text-primary font-[family-name:var(--font-heading)]">{formatRupiah(order.amount)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-on-surface-variant mb-0.5">Tanggal</p>
                        <p className="text-xs font-semibold text-on-surface">{formatDate(order.created_at)}</p>
                      </div>

                      {/* SMM-specific details */}
                      {order.buyer_input && (
                        <div className="col-span-2">
                          <p className="text-[10px] uppercase tracking-wider text-on-surface-variant mb-0.5">Target</p>
                          <p className="text-xs font-semibold text-on-surface break-all">{order.buyer_input}</p>
                        </div>
                      )}
                      {order.module === 'sprintpedia' && order.quantity > 0 && (
                        <div>
                          <p className="text-[10px] uppercase tracking-wider text-on-surface-variant mb-0.5">Jumlah</p>
                          <p className="text-xs font-bold text-on-surface">{order.quantity.toLocaleString()}</p>
                        </div>
                      )}

                      {/* SMM Progress — Start → Target */}
                      {order.module === 'sprintpedia' && order.meta?.smm_start_count != null && (
                        <div className="col-span-2 bg-surface-container-lowest rounded-xl p-3 border border-outline-variant/15 space-y-2">
                          <p className="text-[10px] uppercase tracking-wider text-on-surface-variant font-semibold">Progress Suntik</p>
                          <div className="flex items-center justify-between text-xs">
                            <div>
                              <span className="text-on-surface-variant">Start:</span>{' '}
                              <span className="font-bold text-on-surface">{order.meta.smm_start_count.toLocaleString()}</span>
                            </div>
                            <div className="text-primary font-bold">→</div>
                            <div>
                              <span className="text-on-surface-variant">Target:</span>{' '}
                              <span className="font-bold text-on-surface">{(order.meta.smm_start_count + order.quantity).toLocaleString()}</span>
                            </div>
                          </div>
                          {/* Progress bar */}
                          {order.meta.smm_remains != null && (
                            <>
                              <div className="w-full bg-surface-container-high rounded-full h-2 overflow-hidden">
                                <div
                                  className="h-full rounded-full transition-all duration-500"
                                  style={{
                                    width: `${order.quantity > 0 ? Math.min(100, Math.max(0, ((order.quantity - (order.meta.smm_remains || 0)) / order.quantity) * 100)) : 0}%`,
                                    background: order.process_status === 'success' ? 'var(--accent-green)' : 'var(--primary)',
                                  }}
                                />
                              </div>
                              <div className="flex justify-between text-[10px] text-on-surface-variant">
                                <span>Terkirim: {(order.quantity - (order.meta.smm_remains || 0)).toLocaleString()}/{order.quantity.toLocaleString()}</span>
                                {order.meta.smm_remains > 0 && <span>Sisa: {order.meta.smm_remains.toLocaleString()}</span>}
                              </div>
                            </>
                          )}
                          {order.process_status === 'success' && (
                            <p className="text-xs font-bold text-accent-green flex items-center gap-1">✅ Selesai — {(order.meta.smm_start_count + order.quantity).toLocaleString()}</p>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Sync button for SMM orders */}
                    {order.module === 'sprintpedia' && order.provider_ref && order.process_status !== 'success' && (
                      <button
                        onClick={() => handleSyncOrder(order.id, 'sprintpedia')}
                        disabled={syncingIds.has(order.id)}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-primary/10 text-primary text-xs font-semibold hover:bg-primary/20 transition-all disabled:opacity-50 cursor-pointer"
                      >
                        {syncingIds.has(order.id) ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                        {syncingIds.has(order.id) ? 'Menyinkronkan...' : 'Cek Status Terbaru'}
                      </button>
                    )}

                    {/* Digiflazz details & status check */}
                    {order.module === 'digiflazz' && order.payment_status === 'paid' && (
                      <div className="space-y-2">
                        {(order.meta?.digi_sn || order.meta?.digi_message || order.meta?.digi_error) && (
                          <div className="bg-surface-container-lowest rounded-xl p-3 border border-outline-variant/15 space-y-1.5 text-xs">
                            <p className="text-[10px] uppercase tracking-wider text-on-surface-variant font-semibold">
                              Detail Transaksi Digiflazz
                            </p>
                            {order.meta?.digi_sn && (
                              <div className="flex items-start justify-between gap-2">
                                <span className="text-on-surface-variant shrink-0">SN / Token:</span>
                                <span className="font-bold text-accent-green font-mono text-right break-all">
                                  {order.meta.digi_sn}
                                </span>
                              </div>
                            )}
                            {(order.meta?.digi_error || order.meta?.digi_message) && (
                              <div className="flex items-start justify-between gap-2">
                                <span className="text-on-surface-variant shrink-0">Keterangan:</span>
                                <span className={`font-medium text-right break-words ${order.process_status === 'failed' ? 'text-error' : 'text-on-surface'}`}>
                                  {order.meta.digi_error || order.meta.digi_message}
                                  {order.meta?.digi_rc ? ` (RC: ${order.meta.digi_rc})` : ''}
                                </span>
                              </div>
                            )}
                          </div>
                        )}
                        {order.process_status === 'processing' && (
                          <button
                            onClick={() => handleSyncOrder(order.id, 'digiflazz')}
                            disabled={syncingIds.has(order.id)}
                            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-primary/10 text-primary text-xs font-semibold hover:bg-primary/20 transition-all disabled:opacity-50 cursor-pointer"
                          >
                            {syncingIds.has(order.id) ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                            {syncingIds.has(order.id) ? 'Memeriksa Digiflazz...' : 'Cek Status & SN Terbaru'}
                          </button>
                        )}
                      </div>
                    )}

                    {/* Nokos-specific details */}
                    {order.module === 'nokos' && order.meta?.phone_number && (
                      <div className="col-span-2 bg-surface-container-lowest rounded-xl p-3 border border-outline-variant/15 space-y-2">
                        <p className="text-[10px] uppercase tracking-wider text-on-surface-variant font-semibold">Detail Nokos</p>
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-on-surface-variant">Nomor:</span>
                          <span className="font-bold text-on-surface font-mono">{order.meta.phone_number}</span>
                        </div>
                        {order.meta.otp_code && (
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-on-surface-variant">Kode OTP:</span>
                            <span className="font-bold text-accent-green font-mono tracking-wider">{order.meta.otp_code}</span>
                          </div>
                        )}
                        {order.meta.smscode_status && (
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-on-surface-variant">Status SMS:</span>
                            <span className="font-semibold text-on-surface">{order.meta.smscode_status}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Nokos resume / failed / canceled / expired */}
                    {order.module === 'nokos' && order.payment_status === 'paid' && (() => {
                      const smsUpper = String(order.meta?.smscode_status || '').toUpperCase();
                      const isNokosFailed = order.process_status === 'failed' || smsUpper === 'FAILED' || Boolean(order.meta?.needs_refund && !order.meta?.otp_code && order.process_status !== 'canceled');
                      const isNokosCanceled = order.process_status === 'canceled' || order.process_status === 'expired' || smsUpper === 'CANCELED' || smsUpper === 'CANCELLED' || smsUpper === 'EXPIRED';

                      if (isNokosFailed || isNokosCanceled) {
                        return (
                          <NokosSupportNotice
                            variant={
                              isNokosFailed && !isNokosCanceled
                                ? 'failed'
                                : smsUpper === 'EXPIRED' || order.process_status === 'expired'
                                  ? 'expired'
                                  : 'canceled'
                            }
                            ownerWa={ownerWa}
                            orderCode={order.order_code}
                            orderId={order.id}
                            productName={order.product_name}
                            amount={order.amount}
                            phoneNumber={order.meta?.phone_number}
                            errorDetail={isNokosFailed ? order.meta?.smscode_error : undefined}
                          />
                        );
                      }

                      if (order.process_status === 'processing') {
                        return (
                          <Link
                            href={`/nokos?resume=${order.id}`}
                            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full gradient-primary text-white text-sm font-semibold shadow-md hover:opacity-90 transition-all"
                          >
                            <ShieldCheck size={16} />
                            Lanjutkan Pesanan Nokos
                          </Link>
                        );
                      }

                      return null;
                    })()}

                    {canResume && (
                      <Link
                        href={`/pembayaran/${order.id}`}
                        className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full gradient-primary text-white text-sm font-semibold shadow-md hover:opacity-90 transition-all"
                      >
                        <Clock size={16} />
                        Lanjutkan Pembayaran
                      </Link>
                    )}

                    {(order.payment_status === 'pending' || order.payment_status === 'expired') && (
                      <div className="space-y-2">
                        <button
                          type="button"
                          onClick={() => handleCheckPayment(order)}
                          disabled={checkingPayId === order.id}
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-primary/40 text-primary text-xs font-semibold hover:bg-primary/5 transition-all disabled:opacity-50"
                        >
                          {checkingPayId === order.id ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                          {checkingPayId === order.id ? 'Memeriksa KiPay...' : 'Cek Ulang Status Pembayaran (Sudah Transfer / ACC)'}
                        </button>
                        {payCheckMsg[order.id] && (
                          <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                            {payCheckMsg[order.id]}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {visibleOrders.length === 0 && (
          <div className="text-center py-16 bg-surface-container-lowest rounded-xl border border-outline-variant/30">
            <Package size={48} className="mx-auto mb-4 text-on-surface-variant/30" />
            <p className="text-sm text-on-surface-variant font-semibold">Belum ada transaksi.</p>
            <p className="text-xs text-on-surface-variant mt-1">Yuk mulai belanja!</p>
          </div>
        )}

        {hasMore && (
          <button onClick={() => setShowCount(prev => prev + 10)}
            className="w-full py-3 rounded-xl border border-outline-variant/30 bg-surface-container-lowest text-sm font-semibold text-primary hover:bg-primary/5 transition-colors">
            Muat Lebih Banyak
          </button>
        )}
      </section>

      {/* Password Change Modal */}
      {showPasswordModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 animate-fade-in" onClick={closePasswordModal}>
          <div className="bg-surface-container-lowest rounded-2xl shadow-xl border border-outline-variant/30 w-full max-w-md overflow-hidden" onClick={e => e.stopPropagation()}>
            {/* Header */}
            <div className="flex items-center justify-between p-5 border-b border-outline-variant/30">
              <div className="flex items-center gap-2">
                <ShieldCheck size={20} className="text-primary" />
                <h3 className="text-lg font-bold text-on-surface font-[family-name:var(--font-heading)]">Ubah Password</h3>
              </div>
              <button onClick={closePasswordModal} className="p-1.5 rounded-full hover:bg-surface-container-high text-on-surface-variant transition-colors"><X size={18} /></button>
            </div>

            {/* Body */}
            <div className="p-5 space-y-4">
              {/* Success */}
              {pwSuccess && (
                <div className="flex items-center gap-3 p-4 bg-accent-green/10 border border-accent-green/30 rounded-xl animate-fade-in">
                  <CheckCircle2 size={20} className="text-accent-green shrink-0" />
                  <p className="text-sm font-semibold text-accent-green">Password berhasil diubah!</p>
                </div>
              )}

              {/* Error */}
              {pwError && (
                <div className="flex items-center gap-3 p-4 bg-error/10 border border-error/30 rounded-xl animate-fade-in">
                  <AlertCircle size={20} className="text-error shrink-0" />
                  <p className="text-sm text-error">{pwError}</p>
                </div>
              )}

              {!pwSuccess && (
                <>
                  {/* Password Lama */}
                  <div>
                    <label className="block text-sm font-semibold text-on-surface mb-1.5">Password Lama</label>
                    <div className="relative">
                      <input type={pwShowCurrent ? 'text' : 'password'} value={pwCurrent} onChange={e => setPwCurrent(e.target.value)}
                        placeholder="Masukkan password lama"
                        className="w-full bg-surface-container-low border border-outline-variant rounded-xl py-3 px-4 pr-12 text-sm focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all" />
                      <button type="button" onClick={() => setPwShowCurrent(!pwShowCurrent)} className="absolute right-3 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-primary transition-colors">
                        {pwShowCurrent ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                  </div>

                  {/* Password Baru */}
                  <div>
                    <label className="block text-sm font-semibold text-on-surface mb-1.5">Password Baru</label>
                    <div className="relative">
                      <input type={pwShowNew ? 'text' : 'password'} value={pwNew} onChange={e => setPwNew(e.target.value)}
                        placeholder="Minimal 8 karakter, huruf besar & angka"
                        className="w-full bg-surface-container-low border border-outline-variant rounded-xl py-3 px-4 pr-12 text-sm focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all" />
                      <button type="button" onClick={() => setPwShowNew(!pwShowNew)} className="absolute right-3 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-primary transition-colors">
                        {pwShowNew ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                    {pwNew.length > 0 && (
                      <div className="mt-2 space-y-1">
                        <p className={`text-xs flex items-center gap-1 ${pwNew.length >= 8 ? 'text-accent-green' : 'text-on-surface-variant'}`}>
                          {pwNew.length >= 8 ? <CheckCircle2 size={12} /> : <span className="w-3 h-3 rounded-full border border-outline-variant inline-block" />} Minimal 8 karakter
                        </p>
                        <p className={`text-xs flex items-center gap-1 ${/[A-Z]/.test(pwNew) ? 'text-accent-green' : 'text-on-surface-variant'}`}>
                          {/[A-Z]/.test(pwNew) ? <CheckCircle2 size={12} /> : <span className="w-3 h-3 rounded-full border border-outline-variant inline-block" />} Mengandung huruf besar
                        </p>
                        <p className={`text-xs flex items-center gap-1 ${/[0-9]/.test(pwNew) ? 'text-accent-green' : 'text-on-surface-variant'}`}>
                          {/[0-9]/.test(pwNew) ? <CheckCircle2 size={12} /> : <span className="w-3 h-3 rounded-full border border-outline-variant inline-block" />} Mengandung angka
                        </p>
                      </div>
                    )}
                    {pwSameAsOld && <p className="text-xs text-error mt-1">Password baru harus berbeda dari yang lama.</p>}
                  </div>

                  {/* Konfirmasi */}
                  <div>
                    <label className="block text-sm font-semibold text-on-surface mb-1.5">Konfirmasi Password Baru</label>
                    <div className="relative">
                      <input type={pwShowConfirm ? 'text' : 'password'} value={pwConfirm} onChange={e => setPwConfirm(e.target.value)}
                        placeholder="Ketik ulang password baru"
                        className="w-full bg-surface-container-low border border-outline-variant rounded-xl py-3 px-4 pr-12 text-sm focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all" />
                      <button type="button" onClick={() => setPwShowConfirm(!pwShowConfirm)} className="absolute right-3 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-primary transition-colors">
                        {pwShowConfirm ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                    {pwConfirm.length > 0 && !pwConfirmMatch && <p className="text-xs text-error mt-1">Konfirmasi password tidak sama.</p>}
                  </div>

                  {/* Submit */}
                  <button onClick={handleChangePassword} disabled={!pwFormValid || pwLoading}
                    className="w-full py-3 rounded-full gradient-primary text-white font-semibold text-sm shadow-md hover:opacity-90 transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed">
                    {pwLoading ? <Loader2 size={16} className="animate-spin" /> : <KeyRound size={16} />}
                    {pwLoading ? 'Memproses...' : 'Simpan Password'}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
