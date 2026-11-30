'use client';

import { useEffect, useState } from 'react';
import { ShieldCheck, Loader2, Wallet, RefreshCw, ExternalLink } from 'lucide-react';
import { formatRupiah } from '@/lib/utils';
import { createClient } from '@/lib/supabase/client';

export default function NokosOwnerPage() {
  const supabase = createClient();
  const [loading, setLoading] = useState(true);
  const [balance, setBalance] = useState<number | null>(null);
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [balanceError, setBalanceError] = useState('');
  const [orders, setOrders] = useState<any[]>([]);

  useEffect(() => {
    (async () => {
      const { data: ordersData } = await supabase
        .from('orders')
        .select('id, order_code, product_name, amount, payment_status, process_status, meta, created_at')
        .or('product_name.ilike.%nokos%,meta->>smscode_order_id.not.is.null')
        .order('created_at', { ascending: false })
        .limit(50);
      if (ordersData) setOrders(ordersData);
      setLoading(false);
    })();
  }, []);

  async function fetchBalance() {
    setBalanceLoading(true);
    setBalanceError('');
    try {
      const res = await fetch('/api/nokos/balance');
      const json = await res.json();
      if (json.ok) setBalance(json.data.balance);
      else setBalanceError(json.error || 'Gagal');
    } catch { setBalanceError('Network error'); }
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
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h2 className="text-2xl lg:text-3xl font-bold text-on-surface tracking-tight font-[family-name:var(--font-heading)] flex items-center gap-3">
            <ShieldCheck size={28} className="text-primary" /> Nokos
          </h2>
          <p className="text-sm text-on-surface-variant mt-1">Monitor saldo dan riwayat order SMSCode.gg</p>
        </div>
        <a href="/panel/x7k9m2-daya-owner/pengaturan" className="text-xs text-primary font-semibold flex items-center gap-1 hover:underline">
          <ExternalLink size={14} /> Konfigurasi API di Pengaturan
        </a>
      </div>

      {/* Balance */}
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
        <p className="text-xs text-on-surface-variant mt-3">
          Webhook URL: <code className="bg-surface-container-high px-1.5 py-0.5 rounded text-xs">https://dayamartofficial.my.id/api/nokos/webhook</code>
        </p>
      </div>

      {/* Orders */}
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
