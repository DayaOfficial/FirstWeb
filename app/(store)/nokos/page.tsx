'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import {
  ChevronRight, ShieldCheck, ArrowLeft, Package, Copy,
  CheckCircle2, Loader2, RefreshCw, XCircle, Phone, KeyRound,
} from 'lucide-react';
import { formatRupiah } from '@/lib/utils';
import BrandImage from '@/components/ui/BrandImage';
import { createClient } from '@/lib/supabase/client';
import PaymentStep from '@/components/checkout/payment-step';

interface CatalogService { id: number; code: string; name: string; active: boolean }
interface CatalogCountry { id: number; code: string; name: string; dial_code: string; emoji: string; active: boolean }
interface CatalogProduct {
  id: number; name: string; country_id: number; platform_id: number;
  catalog_product_id: number; operator_id: number | null; operator_name: string | null;
  available: number; price: number; sell_price: number; cost_price: number; active: boolean;
}

type Step = 'services' | 'countries' | 'confirm' | 'payment' | 'number' | 'done';

export default function NokosPage() {
  /* ── Catalog state ── */
  const [services, setServices] = useState<CatalogService[]>([]);
  const [countries, setCountries] = useState<CatalogCountry[]>([]);
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [loading, setLoading] = useState(true);

  /* ── Selection ── */
  const [selectedService, setSelectedService] = useState<CatalogService | null>(null);
  const [selectedCountry, setSelectedCountry] = useState<CatalogCountry | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<CatalogProduct | null>(null);

  /* ── Flow state ── */
  const [step, setStep] = useState<Step>('services');
  const [ordering, setOrdering] = useState(false);

  /* ── Payment state ── */
  const [paymentData, setPaymentData] = useState<{
    orderId: string; orderCode: string; qrString: string | null;
    qrImage: string | null; testMode: boolean; amount: number;
    totalPayment: number | null; expiresAt: string | null; productName: string;
  } | null>(null);

  /* ── SMSCode order state ── */
  const [phoneNumber, setPhoneNumber] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [smsStatus, setSmsStatus] = useState('');
  const [pollingActive, setPollingActive] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [copied, setCopied] = useState<'phone' | 'otp' | null>(null);
  const [resending, setResending] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [canceling, setCanceling] = useState(false);

  /* ── Restore pending from sessionStorage ── */
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('daya_pending_nokos');
      if (raw) {
        const p = JSON.parse(raw);
        if (p.paymentData?.orderId) {
          setPaymentData(p.paymentData);
          setSelectedService(p.selectedService);
          setSelectedCountry(p.selectedCountry);
          setSelectedProduct(p.selectedProduct);
          if (p.step === 'number' || p.step === 'done') {
            setPhoneNumber(p.phoneNumber || '');
            setOtpCode(p.otpCode || '');
            setSmsStatus(p.smsStatus || 'ACTIVE');
            setStep(p.step);
          } else {
            setStep('payment');
          }
        }
      }
    } catch { /* ignore */ }
  }, []);

  /* ── Persist to sessionStorage ── */
  const persist = useCallback((extra: Record<string, unknown> = {}) => {
    try {
      sessionStorage.setItem('daya_pending_nokos', JSON.stringify({
        paymentData, selectedService, selectedCountry, selectedProduct,
        step, phoneNumber, otpCode, smsStatus, ...extra,
      }));
    } catch { /* ignore */ }
  }, [paymentData, selectedService, selectedCountry, selectedProduct, step, phoneNumber, otpCode, smsStatus]);

  /* ── Load services on mount ── */
  useEffect(() => {
    (async () => {
      setLoading(true);
      const res = await fetch('/api/nokos/catalog?type=services');
      const json = await res.json();
      if (json.ok) setServices(json.data.filter((s: CatalogService) => s.active));
      setLoading(false);
    })();
  }, []);

  /* ── Load countries when service selected ── */
  const selectService = async (svc: CatalogService) => {
    setSelectedService(svc);
    setLoading(true);
    const res = await fetch('/api/nokos/catalog?type=countries');
    const json = await res.json();
    if (json.ok) setCountries(json.data.filter((c: CatalogCountry) => c.active));
    setStep('countries');
    setLoading(false);
  };

  /* ── Load products when country selected ── */
  const selectCountry = async (country: CatalogCountry) => {
    if (!selectedService) return;
    setSelectedCountry(country);
    setLoading(true);
    const res = await fetch(`/api/nokos/catalog?type=products&country_id=${country.id}&platform_id=${selectedService.id}`);
    const json = await res.json();
    if (json.ok && json.data.length > 0) {
      setProducts(json.data);
      // Auto-select cheapest available product
      const avail = json.data.filter((p: CatalogProduct) => p.available > 0).sort((a: CatalogProduct, b: CatalogProduct) => a.sell_price - b.sell_price);
      if (avail.length > 0) setSelectedProduct(avail[0]);
    } else {
      setProducts([]);
      setSelectedProduct(null);
    }
    setStep('confirm');
    setLoading(false);
  };

  /* ── Create DayaMart order + QRIS ── */
  const handleConfirmBuy = async () => {
    if (!selectedProduct || !selectedService || !selectedCountry || ordering) return;
    setOrdering(true);

    try {
      const productName = `Nokos ${selectedService.name} — ${selectedCountry.emoji} ${selectedCountry.name}`;
      const res = await fetch('/api/orders/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          product_name: productName,
          amount: selectedProduct.sell_price,
          module_hint: 'nokos',
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        alert('Gagal membuat pesanan: ' + (data?.error || 'Unknown'));
        setOrdering(false);
        return;
      }

      const pd = {
        orderId: data.orderId,
        orderCode: data.orderCode,
        qrString: data.qrString || null,
        qrImage: data.qrImage || null,
        testMode: data.testMode || false,
        amount: selectedProduct.sell_price,
        totalPayment: data.totalPayment || null,
        expiresAt: data.expiresAt || null,
        productName,
      };
      setPaymentData(pd);
      setStep('payment');
      persist({ paymentData: pd, step: 'payment' });
    } catch {
      alert('Gagal: Kesalahan jaringan');
    }
    setOrdering(false);
  };

  /* ── After QRIS payment confirmed → create SMSCode order ── */
  const handlePaymentSuccess = useCallback(async () => {
    if (!paymentData || !selectedProduct) return;

    // Create SMSCode order via backend
    const res = await fetch('/api/nokos/order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dayamart_order_id: paymentData.orderId,
        catalog_product_id: selectedProduct.catalog_product_id,
        max_price: selectedProduct.cost_price,
      }),
    });
    const json = await res.json();

    if (json.ok && json.phone_number) {
      setPhoneNumber(json.phone_number);
      setSmsStatus(json.status || 'ACTIVE');
      setStep('number');
      setPollingActive(true);
      persist({ step: 'number', phoneNumber: json.phone_number, smsStatus: json.status || 'ACTIVE' });
    } else {
      alert('Gagal mendapatkan nomor: ' + (json.error || 'Coba lagi'));
    }
  }, [paymentData, selectedProduct, persist]);

  /* ── Poll for OTP ── */
  useEffect(() => {
    if (!pollingActive || !paymentData?.orderId) return;

    const poll = async () => {
      try {
        const res = await fetch(`/api/nokos/order/${paymentData.orderId}`);
        const json = await res.json();
        if (!json.ok) return;

        setSmsStatus(json.status);

        if (json.otp_code) {
          setOtpCode(json.otp_code);
          setPollingActive(false);
          persist({ otpCode: json.otp_code, smsStatus: json.status });
        }

        if (json.status === 'CANCELED' || json.status === 'EXPIRED') {
          setPollingActive(false);
        }
      } catch { /* ignore */ }
    };

    poll();
    pollRef.current = setInterval(poll, 5000);
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [pollingActive, paymentData?.orderId, persist]);

  /* ── Actions ── */
  const handleResend = async () => {
    if (!paymentData?.orderId || resending) return;
    setResending(true);
    try {
      await fetch(`/api/nokos/order/${paymentData.orderId}/resend`, { method: 'POST' });
      setPollingActive(true);
    } catch { /* ignore */ }
    setResending(false);
  };

  const handleFinish = async () => {
    if (!paymentData?.orderId || finishing) return;
    setFinishing(true);
    try {
      await fetch(`/api/nokos/order/${paymentData.orderId}/finish`, { method: 'POST' });
      setSmsStatus('COMPLETED');
      setStep('done');
      sessionStorage.removeItem('daya_pending_nokos');
    } catch { /* ignore */ }
    setFinishing(false);
  };

  const handleCancel = async () => {
    if (!paymentData?.orderId || canceling) return;
    if (!confirm('Batalkan pesanan? Nomor akan dilepas.')) return;
    setCanceling(true);
    try {
      await fetch(`/api/nokos/order/${paymentData.orderId}/cancel`, { method: 'POST' });
      setSmsStatus('CANCELED');
      setPollingActive(false);
      sessionStorage.removeItem('daya_pending_nokos');
    } catch { /* ignore */ }
    setCanceling(false);
  };

  const copyText = (text: string, type: 'phone' | 'otp') => {
    navigator.clipboard.writeText(text);
    setCopied(type);
    setTimeout(() => setCopied(null), 2000);
  };

  const resetAll = () => {
    setSelectedService(null); setSelectedCountry(null); setSelectedProduct(null);
    setPaymentData(null); setPhoneNumber(''); setOtpCode(''); setSmsStatus('');
    setStep('services'); setPollingActive(false);
    sessionStorage.removeItem('daya_pending_nokos');
  };

  /* ═══════════════════════════════════════════
     STEP: NUMBER — Nomor + OTP
     ═══════════════════════════════════════════ */
  if (step === 'number' || step === 'done') {
    const isDone = step === 'done' || smsStatus === 'COMPLETED';
    const isCanceled = smsStatus === 'CANCELED' || smsStatus === 'EXPIRED';

    return (
      <div className="space-y-6 animate-fade-in">
        <nav className="flex items-center gap-2 text-sm text-on-surface-variant flex-wrap">
          <Link href="/" className="hover:text-primary transition-colors">Beranda</Link>
          <ChevronRight size={14} />
          <button onClick={resetAll} className="hover:text-primary transition-colors">Nokos</button>
          <ChevronRight size={14} />
          <span className="text-primary font-semibold">{isDone ? 'Selesai' : isCanceled ? 'Dibatalkan' : 'Menunggu OTP'}</span>
        </nav>

        <div className="max-w-md mx-auto space-y-6">
          {/* Header */}
          <div className="text-center">
            {isDone && <CheckCircle2 size={56} className="mx-auto mb-3 text-accent-green" />}
            {isCanceled && <XCircle size={56} className="mx-auto mb-3 text-error" />}
            {!isDone && !isCanceled && <Loader2 size={56} className="mx-auto mb-3 text-primary animate-spin" />}
            <h2 className="text-xl font-bold text-on-surface font-[family-name:var(--font-heading)]">
              {isDone ? 'Selesai!' : isCanceled ? 'Dibatalkan' : 'Menunggu Kode OTP...'}
            </h2>
            {selectedService && selectedCountry && (
              <p className="text-sm text-on-surface-variant mt-1">
                {selectedService.name} — {selectedCountry.emoji} {selectedCountry.name}
              </p>
            )}
          </div>

          {/* Phone Number */}
          {phoneNumber && (
            <div className="bg-surface-container-low rounded-xl border border-outline-variant p-4">
              <p className="text-xs text-on-surface-variant font-semibold mb-2 flex items-center gap-1.5">
                <Phone size={14} /> Nomor Virtual
              </p>
              <div className="flex items-center justify-between">
                <span className="text-lg font-bold text-on-surface font-mono tracking-wide">{phoneNumber}</span>
                <button onClick={() => copyText(phoneNumber, 'phone')}
                  className="p-2 rounded-lg hover:bg-surface-container-high transition-colors">
                  {copied === 'phone' ? <CheckCircle2 size={18} className="text-accent-green" /> : <Copy size={18} className="text-on-surface-variant" />}
                </button>
              </div>
              {!isDone && !isCanceled && (
                <p className="text-xs text-on-surface-variant mt-2">
                  Gunakan nomor ini untuk mendaftar di {selectedService?.name}. OTP akan muncul otomatis.
                </p>
              )}
            </div>
          )}

          {/* OTP Code */}
          {otpCode && (
            <div className="bg-accent-green/5 rounded-xl border border-accent-green/30 p-4">
              <p className="text-xs text-accent-green font-semibold mb-2 flex items-center gap-1.5">
                <KeyRound size={14} /> Kode OTP
              </p>
              <div className="flex items-center justify-between">
                <span className="text-3xl font-extrabold text-accent-green font-mono tracking-[0.3em]">{otpCode}</span>
                <button onClick={() => copyText(otpCode, 'otp')}
                  className="p-2 rounded-lg hover:bg-accent-green/10 transition-colors">
                  {copied === 'otp' ? <CheckCircle2 size={18} className="text-accent-green" /> : <Copy size={18} className="text-accent-green" />}
                </button>
              </div>
            </div>
          )}

          {/* Actions */}
          {!isDone && !isCanceled && (
            <div className="flex flex-col gap-3">
              {otpCode && (
                <button onClick={handleFinish} disabled={finishing}
                  className="w-full py-3 rounded-full gradient-primary text-white font-semibold text-sm shadow-md hover:opacity-90 transition-all disabled:opacity-50 flex items-center justify-center gap-2">
                  {finishing ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                  Selesai — Nomor Sudah Dipakai
                </button>
              )}
              {!otpCode && (
                <button onClick={handleResend} disabled={resending}
                  className="w-full py-3 rounded-full border-2 border-primary text-primary font-semibold text-sm hover:bg-primary/5 transition-colors disabled:opacity-50 flex items-center justify-center gap-2">
                  {resending ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
                  Minta Kirim Ulang SMS
                </button>
              )}
              <button onClick={handleCancel} disabled={canceling}
                className="w-full py-2.5 rounded-full border border-outline-variant text-on-surface-variant font-semibold text-sm hover:border-error hover:text-error transition-colors disabled:opacity-50 flex items-center justify-center gap-2">
                {canceling ? <Loader2 size={16} className="animate-spin" /> : <XCircle size={16} />}
                Batalkan Pesanan
              </button>
            </div>
          )}

          {(isDone || isCanceled) && (
            <div className="flex flex-col gap-3">
              <button onClick={resetAll}
                className="w-full py-3 rounded-full gradient-primary text-white font-semibold text-sm shadow-md hover:opacity-90 transition-all flex items-center justify-center gap-2">
                <ShieldCheck size={16} /> Pesan Lagi
              </button>
              <Link href="/profil" className="block text-center text-sm text-primary font-semibold hover:underline">
                Lihat Riwayat Transaksi →
              </Link>
            </div>
          )}
        </div>
      </div>
    );
  }

  /* ═══════════════════════════════════════════
     STEP: PAYMENT — QRIS
     ═══════════════════════════════════════════ */
  if (step === 'payment' && paymentData) {
    return (
      <div className="space-y-6 animate-fade-in">
        <nav className="flex items-center gap-2 text-sm text-on-surface-variant flex-wrap">
          <Link href="/" className="hover:text-primary transition-colors">Beranda</Link>
          <ChevronRight size={14} />
          <button onClick={resetAll} className="hover:text-primary transition-colors">Nokos</button>
          <ChevronRight size={14} />
          <span className="text-primary font-semibold">Pembayaran</span>
        </nav>

        <PaymentStep
          orderId={paymentData.orderId}
          qrisUrl={null}
          qrString={paymentData.qrString}
          qrImage={paymentData.qrImage}
          testMode={paymentData.testMode}
          amount={paymentData.amount}
          totalPayment={paymentData.totalPayment ?? undefined}
          productName={paymentData.productName}
          expiresAt={paymentData.expiresAt}
          onSuccess={handlePaymentSuccess}
        />
      </div>
    );
  }

  /* ═══════════════════════════════════════════
     STEP: CONFIRM — Detail & Beli
     ═══════════════════════════════════════════ */
  if (step === 'confirm' && selectedService && selectedCountry) {
    const noProduct = !selectedProduct || products.filter(p => p.available > 0).length === 0;

    return (
      <div className="space-y-6 animate-fade-in">
        <nav className="flex items-center gap-2 text-sm text-on-surface-variant flex-wrap">
          <Link href="/" className="hover:text-primary transition-colors">Beranda</Link>
          <ChevronRight size={14} />
          <button onClick={resetAll} className="hover:text-primary transition-colors">Nokos</button>
          <ChevronRight size={14} />
          <button onClick={() => { setSelectedCountry(null); setStep('countries'); }} className="hover:text-primary transition-colors">{selectedService.name}</button>
          <ChevronRight size={14} />
          <span className="text-primary font-semibold">{selectedCountry.name}</span>
        </nav>

        <button onClick={() => { setSelectedCountry(null); setStep('countries'); }}
          className="flex items-center gap-2 text-sm text-on-surface-variant hover:text-primary transition-colors group">
          <ArrowLeft size={16} className="group-hover:-translate-x-1 transition-transform" />
          Kembali ke Negara
        </button>

        <div className="max-w-2xl mx-auto">
          <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant/30 shadow-soft overflow-hidden">
            <div className="gradient-primary p-6 flex items-center gap-4">
              <span className="text-4xl">{selectedCountry.emoji}</span>
              <div className="text-white">
                <h1 className="text-xl font-bold font-[family-name:var(--font-heading)]">
                  {selectedService.name} — {selectedCountry.name}
                </h1>
                <p className="text-sm text-white/70 mt-1">Nomor virtual untuk verifikasi</p>
              </div>
            </div>

            <div className="p-6 space-y-6">
              {/* Product Selection */}
              {products.filter(p => p.available > 0).length > 1 && (
                <div>
                  <p className="text-xs text-on-surface-variant font-semibold mb-2">Pilih Paket:</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {products.filter(p => p.available > 0).map(p => (
                      <button key={p.id} onClick={() => setSelectedProduct(p)}
                        className={`p-3 rounded-xl border text-left transition-all ${selectedProduct?.id === p.id
                          ? 'border-primary bg-primary/5'
                          : 'border-outline-variant/30 hover:border-primary/40'}`}>
                        <p className="text-sm font-semibold text-on-surface">{p.name}</p>
                        <div className="flex items-center justify-between mt-1">
                          <span className="text-sm font-bold text-primary">{formatRupiah(p.sell_price)}</span>
                          <span className="text-xs text-accent-green">Stok: {p.available}</span>
                        </div>
                        {p.operator_name && <p className="text-xs text-on-surface-variant mt-0.5">{p.operator_name}</p>}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Price & Stock */}
              {selectedProduct && (
                <div className="flex items-center justify-between flex-wrap gap-4">
                  <div>
                    <p className="text-xs text-on-surface-variant mb-1">Harga</p>
                    <p className="text-3xl font-extrabold text-primary font-[family-name:var(--font-heading)]">
                      {formatRupiah(selectedProduct.sell_price)}
                    </p>
                  </div>
                  <div className="px-4 py-2 rounded-full text-sm font-semibold bg-accent-green/10 text-accent-green">
                    ✅ Tersedia: {selectedProduct.available}
                  </div>
                </div>
              )}

              {/* Buy Button */}
              {!noProduct && selectedProduct && (
                <button onClick={handleConfirmBuy} disabled={ordering}
                  className="w-full py-3.5 rounded-full gradient-primary text-white font-semibold text-sm shadow-md hover:opacity-90 transition-all disabled:opacity-50 flex items-center justify-center gap-2">
                  {ordering ? <Loader2 size={18} className="animate-spin" /> : <Package size={18} />}
                  {ordering ? 'Memproses...' : `Pesan Sekarang — ${formatRupiah(selectedProduct.sell_price)}`}
                </button>
              )}

              {noProduct && (
                <button disabled className="w-full py-3.5 rounded-full bg-gray-300 text-gray-500 font-semibold text-sm cursor-not-allowed">
                  Stok Habis
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  /* ═══════════════════════════════════════════
     STEP: COUNTRIES — Pilih Negara
     ═══════════════════════════════════════════ */
  if (step === 'countries' && selectedService) {
    return (
      <div className="space-y-6 animate-fade-in">
        <nav className="flex items-center gap-2 text-sm text-on-surface-variant flex-wrap">
          <Link href="/" className="hover:text-primary transition-colors">Beranda</Link>
          <ChevronRight size={14} />
          <button onClick={resetAll} className="hover:text-primary transition-colors">Nokos</button>
          <ChevronRight size={14} />
          <span className="text-primary font-semibold">{selectedService.name}</span>
        </nav>

        <button onClick={resetAll}
          className="flex items-center gap-2 text-sm text-on-surface-variant hover:text-primary transition-colors group">
          <ArrowLeft size={16} className="group-hover:-translate-x-1 transition-transform" />
          Kembali ke Aplikasi
        </button>

        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
            <ShieldCheck size={24} className="text-primary" />
          </div>
          <div>
            <h1 className="text-2xl lg:text-3xl font-bold text-on-surface font-[family-name:var(--font-heading)]">
              {selectedService.name} — Pilih Negara
            </h1>
            <p className="text-sm text-on-surface-variant mt-1">{countries.length} negara tersedia</p>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-20"><Loader2 size={32} className="animate-spin text-primary" /></div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
            {countries.map(country => (
              <button key={country.id} onClick={() => selectCountry(country)}
                className="bg-surface-container-lowest rounded-2xl border border-outline-variant/30 shadow-soft overflow-hidden flex flex-col items-center p-5 text-center transition-all shadow-hover-effect cursor-pointer hover:border-primary/40">
                <span className="text-4xl mb-3">{country.emoji}</span>
                <h3 className="font-semibold text-base text-on-surface">{country.name}</h3>
                <p className="text-xs text-on-surface-variant mt-1">{country.code}</p>
              </button>
            ))}
          </div>
        )}

        {!loading && countries.length === 0 && (
          <div className="text-center py-16 text-on-surface-variant">
            <Package size={48} className="mx-auto mb-4 opacity-30" />
            <p className="text-sm">Belum ada negara tersedia untuk {selectedService.name}.</p>
          </div>
        )}
      </div>
    );
  }

  /* ═══════════════════════════════════════════
     STEP: SERVICES — Pilih Aplikasi
     ═══════════════════════════════════════════ */
  return (
    <div className="space-y-8 animate-fade-in">
      <nav className="flex items-center gap-2 text-sm text-on-surface-variant">
        <Link href="/" className="hover:text-primary transition-colors">Beranda</Link>
        <ChevronRight size={14} />
        <span className="text-primary font-semibold">Nokos</span>
      </nav>

      <div>
        <h1 className="text-2xl lg:text-3xl font-bold text-primary font-[family-name:var(--font-heading)] flex items-center gap-2">
          <ShieldCheck size={28} /> Nomor Kosong (Nokos)
        </h1>
        <p className="text-sm text-on-surface-variant mt-2">Pilih aplikasi untuk melihat negara yang tersedia.</p>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20"><Loader2 size={32} className="animate-spin text-primary" /></div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
          {services.map(svc => (
            <button key={svc.id} onClick={() => selectService(svc)}
              className="bg-surface-container-lowest rounded-2xl border border-outline-variant/30 shadow-soft overflow-hidden flex flex-col items-center p-5 text-center transition-all shadow-hover-effect hover:border-primary/40">
              <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center mb-3">
                <ShieldCheck size={24} className="text-primary" />
              </div>
              <h3 className="font-bold text-base text-on-surface">{svc.name}</h3>
              <p className="text-xs text-on-surface-variant mt-1">{svc.code}</p>
            </button>
          ))}
        </div>
      )}

      {!loading && services.length === 0 && (
        <div className="text-center py-16 text-on-surface-variant">
          <ShieldCheck size={48} className="mx-auto mb-4 opacity-30" />
          <p className="text-sm">Layanan nokos belum tersedia. Pastikan API token sudah dikonfigurasi.</p>
        </div>
      )}
    </div>
  );
}
