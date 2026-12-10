'use client';

import { ShoppingCart, Search, Inbox, Loader2, RefreshCw, CheckCircle2 } from 'lucide-react';
import { formatRupiah, cn } from '@/lib/utils';
import { useState, useEffect } from 'react';

interface OrderRow {
  id: string;
  order_code: string;
  product_name: string;
  module: string;
  amount: number;
  buyer_name: string | null;
  buyer_input?: string | null;
  payment_status: string;
  process_status: string;
  provider_ref?: string | null;
  meta?: Record<string, any> | null;
  created_at: string;
}

const statusColors: Record<string, string> = {
  success: 'bg-green-50 text-green-700 border-green-200',
  paid: 'bg-green-50 text-green-700 border-green-200',
  processing: 'bg-blue-50 text-blue-700 border-blue-200',
  waiting: 'bg-amber-50 text-amber-700 border-amber-200',
  pending: 'bg-amber-50 text-amber-700 border-amber-200',
  canceled: 'bg-red-50 text-red-700 border-red-200',
  expired: 'bg-gray-100 text-gray-600 border-gray-300',
  failed: 'bg-red-50 text-red-700 border-red-200',
};

const paymentLabels: Record<string, string> = {
  paid: 'Lunas',
  pending: 'Belum Bayar',
  canceled: 'Dibatalkan',
  expired: 'Kedaluwarsa',
};

const statusLabels: Record<string, string> = {
  success: 'Selesai',
  paid: 'Lunas',
  processing: 'Diproses',
  waiting: 'Menunggu',
  pending: 'Pending',
  canceled: 'Dibatalkan',
  expired: 'Kedaluwarsa',
  failed: 'Gagal',
};

export default function OwnerPesananPage() {
  const [search, setSearch] = useState('');
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [actionId, setActionId] = useState<string | null>(null);
  const [retryResult, setRetryResult] = useState<string | null>(null);

  const loadOrders = async () => {
    try {
      const res = await fetch('/api/owner/orders/confirm');
      if (res.ok) {
        const json = await res.json();
        setOrders((json.orders as OrderRow[]) || []);
      }
    } catch { /* ignore */ }
    setLoading(false);
  };

  useEffect(() => { loadOrders(); }, []);

  const handleOrderAction = async (orderId: string, action: 'verify_kipay' | 'manual_approve' | 'retry_fulfill') => {
    if (action === 'manual_approve' && !confirm('ACC manual pembayaran order ini? Order akan langsung ditandai lunas dan diproses.')) {
      return;
    }
    setActionId(`${orderId}:${action}`);
    setRetryResult(null);
    try {
      const res = await fetch('/api/owner/orders/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, action }),
      });
      const data = await res.json();
      if (res.ok && data.ok !== false) {
        setRetryResult(`✅ ${data.message || 'Berhasil diperbarui'}`);
        await loadOrders();
      } else {
        setRetryResult(`❌ ${data.error || 'Gagal memproses'}`);
      }
    } catch {
      setRetryResult('❌ Gagal: kesalahan jaringan');
    }
    setActionId(null);
  };

  const handleRetrySMM = async () => {
    setRetrying(true);
    setRetryResult(null);
    try {
      const res = await fetch('/api/orders/retry-smm', { method: 'POST' });
      const data = await res.json();
      if (data.ok) {
        const errorDetails = (data.results || [])
          .filter((r: any) => !r.ok)
          .map((r: any) => `${r.order_code}: ${r.error}`)
          .join('\n');
        const msg = `✅ ${data.success} berhasil, ${data.failed} gagal dari ${data.total} order`;
        setRetryResult(errorDetails ? `${msg}\n\n❌ Detail error:\n${errorDetails}` : msg);
        loadOrders();
      } else {
        setRetryResult(`❌ ${data.error || 'Gagal retry'}`);
      }
    } catch {
      setRetryResult('❌ Gagal: kesalahan jaringan');
    }
    setRetrying(false);
  };

  const filtered = orders.filter(o =>
    (o.order_code || '').toLowerCase().includes(search.toLowerCase()) ||
    (o.buyer_name || '').toLowerCase().includes(search.toLowerCase()) ||
    (o.product_name || '').toLowerCase().includes(search.toLowerCase())
  );

  const totalOrders = orders.length;
  const successCount = orders.filter(o => o.process_status === 'success').length;
  const processingCount = orders.filter(o => o.payment_status === 'paid' && ['processing', 'waiting', 'pending'].includes(o.process_status)).length;
  const stuckCount = orders.filter(o => o.module === 'sprintpedia' && o.payment_status === 'paid' && ['waiting', 'failed'].includes(o.process_status)).length;
  const canceledCount = orders.filter(o => ['canceled', 'failed', 'expired'].includes(o.process_status) || ['canceled', 'expired'].includes(o.payment_status)).length;

  const formatDate = (iso: string) => {
    try {
      return new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch { return iso; }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl lg:text-3xl font-bold text-on-surface tracking-tight font-[family-name:var(--font-heading)] flex items-center gap-3">
            <ShoppingCart size={28} className="text-primary" />
            Pesanan
          </h2>
          <p className="text-sm text-on-surface-variant mt-1">Kelola, cek KiPay, dan ACC pesanan masuk.</p>
        </div>
        <div className="flex items-center gap-3">
          {stuckCount > 0 && (
            <button
              onClick={handleRetrySMM}
              disabled={retrying}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 text-white text-sm font-semibold hover:bg-amber-600 transition-all disabled:opacity-50 cursor-pointer"
            >
              {retrying ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
              Retry SMM ({stuckCount})
            </button>
          )}
          <div className="relative w-full sm:w-auto">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" />
            <input type="text" value={search} onChange={e => setSearch(e.target.value)} placeholder="Cari pesanan..."
              className="w-full sm:w-72 bg-surface-container-lowest border border-outline-variant rounded-full py-2 pl-10 pr-4 text-sm focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all" />
          </div>
        </div>
      </div>

      {retryResult && (
        <div className="bg-surface-container-lowest rounded-xl p-3 border border-outline-variant/20 text-sm font-medium whitespace-pre-wrap">
          {retryResult}
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-surface-container-lowest rounded-xl p-4 shadow-soft border border-outline-variant/20 text-center">
          <p className="text-2xl font-bold text-on-surface font-[family-name:var(--font-heading)]">{loading ? '—' : totalOrders}</p>
          <p className="text-xs text-on-surface-variant mt-1">Total Pesanan</p>
        </div>
        <div className="bg-surface-container-lowest rounded-xl p-4 shadow-soft border border-outline-variant/20 text-center">
          <p className="text-2xl font-bold text-green-600 font-[family-name:var(--font-heading)]">{loading ? '—' : successCount}</p>
          <p className="text-xs text-on-surface-variant mt-1">Selesai</p>
        </div>
        <div className="bg-surface-container-lowest rounded-xl p-4 shadow-soft border border-outline-variant/20 text-center">
          <p className="text-2xl font-bold text-blue-600 font-[family-name:var(--font-heading)]">{loading ? '—' : processingCount}</p>
          <p className="text-xs text-on-surface-variant mt-1">Diproses</p>
        </div>
        <div className="bg-surface-container-lowest rounded-xl p-4 shadow-soft border border-outline-variant/20 text-center">
          <p className="text-2xl font-bold text-red-600 font-[family-name:var(--font-heading)]">{loading ? '—' : canceledCount}</p>
          <p className="text-xs text-on-surface-variant mt-1">Dibatalkan / Gagal</p>
        </div>
      </div>

      {/* Orders Table */}
      <div className="bg-surface-container-lowest rounded-xl shadow-soft overflow-hidden border border-outline-variant/20">
        {loading ? (
          <div className="p-12 text-center"><Loader2 size={28} className="mx-auto animate-spin text-primary" /></div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center">
            <Inbox size={48} className="mx-auto mb-4 text-on-surface-variant/20" />
            <p className="text-sm font-semibold text-on-surface-variant">
              {search ? 'Tidak ada pesanan yang cocok.' : 'Belum ada transaksi. Pesanan pembeli akan muncul di sini.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[920px]">
              <thead>
                <tr className="bg-surface-container/50 border-b border-outline-variant">
                  <th className="py-3 px-4 text-xs font-semibold text-on-surface-variant uppercase tracking-wider">Order ID</th>
                  <th className="py-3 px-4 text-xs font-semibold text-on-surface-variant uppercase tracking-wider">Pelanggan</th>
                  <th className="py-3 px-4 text-xs font-semibold text-on-surface-variant uppercase tracking-wider">Produk</th>
                  <th className="py-3 px-4 text-xs font-semibold text-on-surface-variant uppercase tracking-wider">Total</th>
                  <th className="py-3 px-4 text-xs font-semibold text-on-surface-variant uppercase tracking-wider">Bayar / Proses</th>
                  <th className="py-3 px-4 text-xs font-semibold text-on-surface-variant uppercase tracking-wider">Tanggal</th>
                  <th className="py-3 px-4 text-xs font-semibold text-on-surface-variant uppercase tracking-wider">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/50">
                {filtered.map(order => {
                  const isBusyKipay = actionId === `${order.id}:verify_kipay`;
                  const isBusyAcc = actionId === `${order.id}:manual_approve`;
                  const isBusyRetry = actionId === `${order.id}:retry_fulfill`;

                  return (
                    <tr key={order.id} className="hover:bg-surface-container-low transition-colors">
                      <td className="py-3 px-4 text-xs font-mono font-semibold text-on-surface">{order.order_code}</td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-full gradient-primary text-white flex items-center justify-center text-[10px] font-bold">
                            {(order.buyer_name || '?').charAt(0).toUpperCase()}
                          </div>
                          <span className="text-sm text-on-surface">{order.buyer_name || 'Member'}</span>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <span className="text-sm text-on-surface block">{order.product_name}</span>
                        <span className="text-[10px] text-on-surface-variant block">
                          {order.module}
                          {order.buyer_input ? ` · Tujuan: ${order.buyer_input}` : ''}
                        </span>
                        {order.meta?.digi_sn && (
                          <span className="text-[11px] font-mono text-green-700 block mt-0.5">
                            SN: {order.meta.digi_sn}
                          </span>
                        )}
                        {(order.meta?.digi_error || order.meta?.digi_message || order.meta?.smm_error) && order.process_status === 'failed' && (
                          <span className="text-[11px] text-red-600 block mt-0.5 max-w-xs break-words">
                            {order.meta.digi_error || order.meta.digi_message || order.meta.smm_error}
                            {order.meta.digi_rc ? ` (rc: ${order.meta.digi_rc})` : ''}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-sm font-semibold text-on-surface">{formatRupiah(Number(order.amount))}</td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap gap-1">
                          <span className={cn('inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border', statusColors[order.payment_status] || '')}>
                            {paymentLabels[order.payment_status] || order.payment_status}
                          </span>
                          <span className={cn('inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border', statusColors[order.process_status] || '')}>
                            {statusLabels[order.process_status] || order.process_status}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-on-surface-variant whitespace-nowrap">{formatDate(order.created_at)}</td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5">
                          {order.payment_status !== 'paid' && (
                            <>
                              <button
                                onClick={() => handleOrderAction(order.id, 'verify_kipay')}
                                disabled={!!actionId}
                                className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-semibold hover:bg-blue-100 disabled:opacity-50 inline-flex items-center gap-1"
                              >
                                {isBusyKipay ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
                                Cek KiPay
                              </button>
                              <button
                                onClick={() => handleOrderAction(order.id, 'manual_approve')}
                                disabled={!!actionId}
                                className="px-2.5 py-1 rounded-lg bg-green-600 text-white text-[11px] font-semibold hover:bg-green-700 disabled:opacity-50 inline-flex items-center gap-1"
                              >
                                {isBusyAcc ? <Loader2 size={11} className="animate-spin" /> : <CheckCircle2 size={11} />}
                                ACC Bayar
                              </button>
                            </>
                          )}
                          {order.payment_status === 'paid' &&
                            (order.module === 'sprintpedia' || order.module === 'digiflazz') &&
                            (['waiting', 'failed'].includes(order.process_status) ||
                              (order.module === 'digiflazz' && order.process_status === 'processing')) && (
                              <button
                                onClick={() => handleOrderAction(order.id, 'retry_fulfill')}
                                disabled={!!actionId}
                                className="px-2.5 py-1 rounded-lg bg-amber-500 text-white text-[11px] font-semibold hover:bg-amber-600 disabled:opacity-50 inline-flex items-center gap-1"
                              >
                                {isBusyRetry ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
                                {order.process_status === 'processing' ? 'Cek Status' : 'Proses Ulang'}
                              </button>
                            )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
