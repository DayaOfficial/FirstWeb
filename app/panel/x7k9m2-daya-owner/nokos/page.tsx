'use client';

import { useEffect, useState } from 'react';
import { ShieldCheck, Loader2, ExternalLink } from 'lucide-react';
import { formatRupiah } from '@/lib/utils';
import { createClient } from '@/lib/supabase/client';

export default function NokosOwnerPage() {
  const supabase = createClient();
  const [loading, setLoading] = useState(true);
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
          <p className="text-sm text-on-surface-variant mt-1">Riwayat order SMSCode.gg</p>
        </div>
        <div className="flex gap-3">
          <a href="/panel/x7k9m2-daya-owner/api" className="text-xs text-primary font-semibold flex items-center gap-1 hover:underline">
            <ExternalLink size={14} /> Konfigurasi API
          </a>
          <a href="/panel/x7k9m2-daya-owner/saldo" className="text-xs text-primary font-semibold flex items-center gap-1 hover:underline">
            <ExternalLink size={14} /> Cek Saldo
          </a>
        </div>
      </div>

      <div className="text-xs text-on-surface-variant bg-surface-container-low rounded-lg px-4 py-2.5 border border-outline-variant/20">
        Webhook URL: <code className="bg-surface-container-high px-1.5 py-0.5 rounded text-xs">https://dayamartofficial.my.id/api/nokos/webhook</code>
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
              <div className="text-right flex flex-col items-end gap-1">
                <p className="text-sm font-bold text-primary">{formatRupiah(o.amount)}</p>
                <div className="flex items-center gap-1.5 flex-wrap justify-end">
                  {o.meta?.needs_refund && o.payment_status === 'paid' && o.process_status !== 'success' && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                      Perlu Refund
                    </span>
                  )}
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${o.payment_status === 'paid' ? 'bg-green-50 text-green-700' : o.payment_status === 'pending' ? 'bg-amber-50 text-amber-700' : 'bg-gray-100 text-gray-600'}`}>
                    {o.payment_status === 'paid' ? 'Lunas' : o.payment_status === 'pending' ? 'Belum Bayar' : o.payment_status === 'expired' ? 'Expired' : 'Batal'}
                  </span>
                  <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${o.process_status === 'success' ? 'bg-green-50 text-green-700' :
                    o.process_status === 'canceled' || o.process_status === 'failed' ? 'bg-red-50 text-red-700' :
                      o.process_status === 'processing' ? 'bg-blue-50 text-blue-700' :
                        'bg-gray-100 text-gray-600'
                    }`}>
                    {o.meta?.smscode_status || o.process_status}
                  </span>
                </div>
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
