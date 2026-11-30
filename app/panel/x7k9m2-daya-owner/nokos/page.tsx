'use client';

import { useEffect, useState } from 'react';
import { ShieldCheck, Loader2, Wallet, RefreshCw, Save, Eye, EyeOff } from 'lucide-react';
import { formatRupiah } from '@/lib/utils';
import { createClient } from '@/lib/supabase/client';

export default function NokosOwnerPage() {
  const supabase = createClient();
  const [loading, setLoading] = useState(true);

  // Settings
  const [token, setToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [markupPct, setMarkupPct] = useState('0');
  const [markupFlat, setMarkupFlat] = useState('0');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [saving, setSaving] = useState(false);

  // Balance
  const [balance, setBalance] = useState<number | null>(null);
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [balanceError, setBalanceError] = useState('');

  // Recent SMSCode orders (from DayaMart orders with smscode meta)
  const [orders, setOrders] = useState<any[]>([]);

  useEffect(() => {
    (async () => {
      const keys = ['smscode_token', 'nokos_markup_pct', 'nokos_markup_flat', 'smscode_webhook_secret'];
      const { data } = await supabase.from('settings').select('key, value').in('key', keys);
      if (data) {
        for (const r of data) {
          if (r.key === 'smscode_token') setToken(r.value || '');
          if (r.key === 'nokos_markup_pct') setMarkupPct(r.value || '0');
          if (r.key === 'nokos_markup_flat') setMarkupFlat(r.value || '0');
          if (r.key === 'smscode_webhook_secret') setWebhookSecret(r.value || '');
        }
      }

      // Load recent nokos orders
      const { data: ordersData } = await supabase
        .from('orders')
        .select('id, order_code, product_name, amount, payment_status, process_status, meta, created_at')
        .or('product_name.ilike.%nokos%,meta->>smscode_order_id.not.is.null')
        .order('created_at', { ascending: false })
        .limit(20);
      if (ordersData) setOrders(ordersData);

      setLoading(false);
    })();
  }, []);

  async function saveSettings() {
    setSaving(true);
    const pairs = [
      { key: 'smscode_token', value: token },
      { key: 'nokos_markup_pct', value: markupPct },
      { key: 'nokos_markup_flat', value: markupFlat },
      { key: 'smscode_webhook_secret', value: webhookSecret },
    ];
    for (const p of pairs) {
      await supabase.from('settings').upsert(p, { onConflict: 'key' });
    }
    setSaving(false);
    alert('Tersimpan!');
  }

  async function fetchBalance() {
    setBalanceLoading(true);
    setBalanceError('');
    try {
      const res = await fetch('/api/nokos/balance');
      const json = await res.json();
      if (json.ok) {
        setBalance(json.data.balance);
      } else {
        setBalanceError(json.error || 'Gagal');
      }
    } catch (err) {
      setBalanceError('Network error');
    }
    setBalanceLoading(false);
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 size={32} className="animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl lg:text-3xl font-bold text-on-surface tracking-tight font-[family-name:var(--font-heading)] flex items-center gap-3">
          <ShieldCheck size={28} className="text-primary" /> Nokos — SMSCode.gg
        </h2>
        <p className="text-sm text-on-surface-variant mt-1">
          Konfigurasi integrasi SMSCode.gg untuk layanan nomor virtual otomatis.
        </p>
      </div>

      {/* ── BALANCE ── */}
      <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant/30 shadow-soft p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold text-on-surface flex items-center gap-2">
            <Wallet size={20} className="text-primary" /> Saldo SMSCode
          </h3>
          <button onClick={fetchBalance} disabled={balanceLoading}
            className="px-4 py-2 rounded-full bg-primary/10 text-primary text-sm font-semibold flex items-center gap-2 hover:bg-primary/20 transition-colors disabled:opacity-50">
            {balanceLoading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            Cek Saldo
          </button>
        </div>
        {balance !== null && (
          <p className="text-3xl font-extrabold text-primary font-[family-name:var(--font-heading)]">
            {formatRupiah(balance)}
          </p>
        )}
        {balanceError && <p className="text-sm text-error">{balanceError}</p>}
        {balance === null && !balanceError && (
          <p className="text-sm text-on-surface-variant">Klik &quot;Cek Saldo&quot; untuk melihat saldo akun SMSCode.gg</p>
        )}
      </div>

      {/* ── SETTINGS ── */}
      <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant/30 shadow-soft p-6 space-y-5">
        <h3 className="text-lg font-bold text-on-surface">Pengaturan API</h3>

        {/* Token */}
        <div>
          <label className="block text-sm font-semibold text-on-surface mb-1.5">API Token</label>
          <div className="flex gap-2">
            <input type={showToken ? 'text' : 'password'} value={token} onChange={e => setToken(e.target.value)}
              placeholder="Bearer token dari dashboard SMSCode.gg"
              className="flex-1 bg-surface-container-low border border-outline-variant rounded-xl py-3 px-4 text-sm focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all font-mono" />
            <button onClick={() => setShowToken(!showToken)}
              className="p-3 rounded-xl border border-outline-variant hover:border-primary transition-colors">
              {showToken ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
          <p className="text-xs text-on-surface-variant mt-1">
            Dapatkan di <a href="https://smscode.gg" target="_blank" rel="noopener noreferrer" className="text-primary underline">smscode.gg</a> → Account Settings
          </p>
        </div>

        {/* Markup */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-semibold text-on-surface mb-1.5">Markup Persentase (%)</label>
            <input type="number" value={markupPct} onChange={e => setMarkupPct(e.target.value)} min="0"
              placeholder="0"
              className="w-full bg-surface-container-low border border-outline-variant rounded-xl py-3 px-4 text-sm focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all" />
            <p className="text-xs text-on-surface-variant mt-1">Contoh: 20 = harga modal + 20%</p>
          </div>
          <div>
            <label className="block text-sm font-semibold text-on-surface mb-1.5">Markup Flat (Rp)</label>
            <input type="number" value={markupFlat} onChange={e => setMarkupFlat(e.target.value)} min="0"
              placeholder="0"
              className="w-full bg-surface-container-low border border-outline-variant rounded-xl py-3 px-4 text-sm focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all" />
            <p className="text-xs text-on-surface-variant mt-1">Ditambahkan setelah persentase. Contoh: 2000 = + Rp2.000</p>
          </div>
        </div>

        {/* Webhook Secret */}
        <div>
          <label className="block text-sm font-semibold text-on-surface mb-1.5">Webhook Secret</label>
          <input type="text" value={webhookSecret} onChange={e => setWebhookSecret(e.target.value)}
            placeholder="Dari SMSCode dashboard → Webhook"
            className="w-full bg-surface-container-low border border-outline-variant rounded-xl py-3 px-4 text-sm focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all font-mono" />
          <p className="text-xs text-on-surface-variant mt-1">
            Webhook URL: <code className="bg-surface-container-high px-1.5 py-0.5 rounded text-xs">https://dayamartofficial.my.id/api/nokos/webhook</code>
          </p>
        </div>

        <button onClick={saveSettings} disabled={saving}
          className="px-6 py-2.5 rounded-full gradient-primary text-white font-semibold text-sm shadow-md hover:opacity-90 transition-all disabled:opacity-50 flex items-center gap-2">
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          Simpan Pengaturan
        </button>
      </div>

      {/* ── RECENT ORDERS ── */}
      <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant/30 shadow-soft overflow-hidden">
        <div className="p-5 border-b border-outline-variant/20">
          <h3 className="text-lg font-bold text-on-surface">Riwayat Order Nokos</h3>
        </div>
        <div className="divide-y divide-outline-variant/20">
          {orders.map(o => (
            <div key={o.id} className="px-5 py-3 flex items-center justify-between hover:bg-surface-container-low/50 transition-colors">
              <div>
                <p className="text-sm font-semibold text-on-surface">{o.product_name}</p>
                <p className="text-xs text-on-surface-variant">
                  {o.order_code} · {new Date(o.created_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                </p>
                {o.meta?.phone_number && (
                  <p className="text-xs text-primary font-mono mt-0.5">{o.meta.phone_number}</p>
                )}
              </div>
              <div className="text-right">
                <p className="text-sm font-bold text-primary">{formatRupiah(o.amount)}</p>
                <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                  o.process_status === 'success' ? 'bg-green-50 text-green-700' :
                  o.process_status === 'canceled' ? 'bg-red-50 text-red-700' :
                  o.process_status === 'processing' ? 'bg-blue-50 text-blue-700' :
                  'bg-gray-100 text-gray-600'
                }`}>
                  {o.meta?.smscode_status || o.process_status}
                </span>
              </div>
            </div>
          ))}
          {orders.length === 0 && (
            <div className="px-5 py-10 text-center text-on-surface-variant text-sm">
              Belum ada order nokos.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
