'use client';

import { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ChevronRight, ShieldCheck, Package, Copy, Search,
  CheckCircle2, Loader2, RefreshCw, XCircle, Phone, KeyRound, Signal, Repeat2,
} from 'lucide-react';
import { formatRupiah } from '@/lib/utils';
import { getServiceLogoUrl, stringToColor } from '@/lib/service-logos';
import PaymentStep from '@/components/checkout/payment-step';
import NokosSupportNotice from '@/components/nokos/nokos-support-notice';

export default function NokosPageWrapper() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center py-20"><Loader2 size={40} className="animate-spin text-primary" /></div>}>
      <NokosPage />
    </Suspense>
  );
}

interface CatalogService { id: number; code: string; name: string; active: boolean }
interface CatalogCountry { id: number; code: string; name: string; dial_code: string; emoji: string; active: boolean }
interface CatalogOperator { operator_id: number | null; code: string; name: string; local_name: string | null }
interface CatalogProduct {
  id: number; name: string; country_id: number; platform_id: number;
  catalog_product_id: number; operator_id: number | null; operator_name: string | null;
  available: number; price: number; sell_price: number; cost_price: number; active: boolean;
}

function NokosPage() {
  const searchParams = useSearchParams();
  /* ── Catalog ── */
  const [services, setServices] = useState<CatalogService[]>([]);
  const [countries, setCountries] = useState<CatalogCountry[]>([]);
  const [operators, setOperators] = useState<CatalogOperator[]>([]);
  const [products, setProducts] = useState<CatalogProduct[]>([]);

  const [loadingServices, setLoadingServices] = useState(true);
  const [loadingCountries, setLoadingCountries] = useState(false);
  const [loadingOperators, setLoadingOperators] = useState(false);
  const [loadingProducts, setLoadingProducts] = useState(false);

  /* ── Search ── */
  const [searchService, setSearchService] = useState('');
  const [searchCountry, setSearchCountry] = useState('');

  /* ── Selection ── */
  const [selectedService, setSelectedService] = useState<CatalogService | null>(null);
  const [selectedCountry, setSelectedCountry] = useState<CatalogCountry | null>(null);
  const [selectedOperator, setSelectedOperator] = useState<CatalogOperator | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<CatalogProduct | null>(null);

  /* ── Payment flow ── */
  const [ordering, setOrdering] = useState(false);
  const [showPayment, setShowPayment] = useState(false);
  const [paymentData, setPaymentData] = useState<{
    orderId: string; orderCode: string; qrString: string | null;
    qrImage: string | null; testMode: boolean; amount: number;
    totalPayment: number | null; expiresAt: string | null; productName: string;
    catalogProductId?: number; costPrice?: number;
  } | null>(null);

  /* ── SMSCode order ── */
  const [phoneNumber, setPhoneNumber] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [smsStatus, setSmsStatus] = useState('');
  const [pollingActive, setPollingActive] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const changingRef = useRef(false);
  const creatingOrderRef = useRef(false);
  const [copied, setCopied] = useState<'phone' | 'otp' | null>(null);
  const [resending, setResending] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [showNumberStep, setShowNumberStep] = useState(false);
  const [changingNumber, setChangingNumber] = useState(false);
  const [numberObtainedAt, setNumberObtainedAt] = useState<number>(0);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const [ownerWa, setOwnerWa] = useState('087800001232');
  const [smsErrorMsg, setSmsErrorMsg] = useState('');

  /* ── Load Owner WhatsApp contact ── */
  useEffect(() => {
    fetch('/api/store/contact')
      .then(r => (r.ok ? r.json() : {}))
      .then((s: { owner_wa?: string }) => {
        if (s.owner_wa) setOwnerWa(s.owner_wa);
      })
      .catch(() => {});
  }, []);

  /* ── Restore from session ── */
  useEffect(() => {
    if (searchParams.get('resume')) return;
    try {
      const raw = sessionStorage.getItem('daya_pending_nokos');
      if (raw) {
        const p = JSON.parse(raw);
        if (p.paymentData?.orderId) {
          if (p.step === 'number' || p.step === 'done') {
            setPaymentData(p.paymentData);
            setSelectedService(p.selectedService);
            setSelectedCountry(p.selectedCountry);
            setSelectedProduct(p.selectedProduct);
            if (p.smsErrorMsg) setSmsErrorMsg(p.smsErrorMsg);
            if (p.numberObtainedAt) setNumberObtainedAt(Number(p.numberObtainedAt));
            setPhoneNumber(p.phoneNumber || '');
            setOtpCode(p.otpCode || '');
            const status = p.smsStatus || 'ACTIVE';
            setSmsStatus(status);
            setShowNumberStep(true);
            if (!p.otpCode && !['COMPLETED', 'CANCELED', 'EXPIRED', 'FAILED'].includes(status)) {
              setPollingActive(true);
            }
          } else {
            // Pastikan order pending di sessionStorage belum dibatalkan / kedaluwarsa sebelum ditampilkan kembali
            fetch(`/api/orders/status?orderId=${p.paymentData.orderId}`)
              .then(r => (r.ok ? r.json() : null))
              .then(st => {
                if (!st || ['canceled', 'expired', 'failed'].includes(st.payment_status)) {
                  sessionStorage.removeItem('daya_pending_nokos');
                  return;
                }
                setPaymentData(p.paymentData);
                setSelectedService(p.selectedService);
                setSelectedCountry(p.selectedCountry);
                setSelectedProduct(p.selectedProduct);
                if (p.smsErrorMsg) setSmsErrorMsg(p.smsErrorMsg);
                if (p.numberObtainedAt) setNumberObtainedAt(Number(p.numberObtainedAt));
                setShowPayment(true);
              })
              .catch(() => {
                sessionStorage.removeItem('daya_pending_nokos');
              });
          }
        }
      }
    } catch { /* ignore */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const persist = useCallback((extra: Record<string, unknown> = {}) => {
    try {
      sessionStorage.setItem('daya_pending_nokos', JSON.stringify({
        paymentData, selectedService, selectedCountry, selectedProduct,
        phoneNumber, otpCode, smsStatus, smsErrorMsg, numberObtainedAt, ...extra,
      }));
    } catch { /* ignore */ }
  }, [paymentData, selectedService, selectedCountry, selectedProduct, phoneNumber, otpCode, smsStatus, smsErrorMsg, numberObtainedAt]);

  /* ── 2-minute cooldown timer ── */
  const COOLDOWN_MS = 2 * 60 * 1000;
  useEffect(() => {
    if (!numberObtainedAt || numberObtainedAt === 0) { setCooldownLeft(0); return; }
    const tick = () => {
      const elapsed = Date.now() - numberObtainedAt;
      const left = Math.max(0, Math.ceil((COOLDOWN_MS - elapsed) / 1000));
      setCooldownLeft(left);
      if (left <= 0) return true;
      return false;
    };
    if (tick()) return;
    const iv = setInterval(() => { if (tick()) clearInterval(iv); }, 1000);
    return () => clearInterval(iv);
  }, [numberObtainedAt]);

  /* ── Resume from ?resume=ORDER_ID (from riwayat transaksi) ── */
  const [resuming, setResuming] = useState(false);
  useEffect(() => {
    const resumeId = searchParams.get('resume');
    if (!resumeId || paymentData || showNumberStep || showPayment) return;

    let cancelled = false;
    const doResume = async () => {
      setResuming(true);
      try {
        const res = await fetch(`/api/nokos/order/${resumeId}`);
        const json = await res.json();
        if (cancelled) return;

        if (!json.ok) {
          alert('Pesanan tidak ditemukan atau sudah selesai.');
          setResuming(false);
          return;
        }

        const pd = {
          orderId: resumeId,
          orderCode: json.order_code || '',
          qrString: null,
          qrImage: null,
          testMode: false,
          amount: json.amount || 0,
          totalPayment: null,
          expiresAt: null,
          productName: json.product_name || 'Nokos (Resume)',
        };
        setPaymentData(pd);
        setSmsErrorMsg(json.error || '');

        if (json.status === 'FAILED') {
          setPhoneNumber(json.phone_number || '');
          setSmsStatus('FAILED');
          setShowNumberStep(true);
        } else if (json.phone_number) {
          setPhoneNumber(json.phone_number);
          setOtpCode(json.otp_code || '');
          setSmsStatus(json.status || 'ACTIVE');
          setShowNumberStep(true);
          if (json.number_obtained_at) {
            setNumberObtainedAt(new Date(json.number_obtained_at).getTime());
          }
          if (!json.otp_code && json.status !== 'COMPLETED' && json.status !== 'CANCELED' && json.status !== 'EXPIRED') {
            setPollingActive(true);
          }
        } else if (json.status === 'CANCELED' || json.status === 'EXPIRED') {
          setSmsStatus(json.status);
          setShowNumberStep(true);
        } else {
          setSmsStatus('FAILED');
          setSmsErrorMsg(json.error || 'Nomor belum tersedia. Hubungi WhatsApp Owner untuk refund atau dibantu pembeliannya.');
          setShowNumberStep(true);
        }
      } catch {
        if (!cancelled) alert('Gagal memuat pesanan. Coba lagi.');
      }
      if (!cancelled) setResuming(false);
    };

    doResume();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  /* ── Load services ── */
  useEffect(() => {
    (async () => {
      setLoadingServices(true);
      try {
        const res = await fetch('/api/nokos/catalog?type=services');
        const json = await res.json();
        if (json.ok) setServices(json.data.filter((s: CatalogService) => s.active));
      } catch { /* ignore */ }
      setLoadingServices(false);
    })();
  }, []);

  /* ── Select service → load countries ── */
  const selectService = async (svc: CatalogService) => {
    setSelectedService(svc);
    setSelectedCountry(null);
    setSelectedOperator(null);
    setSelectedProduct(null);
    setOperators([]);
    setProducts([]);
    setLoadingCountries(true);
    try {
      const res = await fetch('/api/nokos/catalog?type=countries');
      const json = await res.json();
      if (json.ok) setCountries(json.data.filter((c: CatalogCountry) => c.active));
    } catch { /* ignore */ }
    setLoadingCountries(false);
  };

  /* ── Select country → load operators ── */
  const selectCountry = async (country: CatalogCountry) => {
    if (!selectedService) return;
    setSelectedCountry(country);
    setSelectedOperator(null);
    setSelectedProduct(null);
    setProducts([]);
    setLoadingOperators(true);
    try {
      const res = await fetch(`/api/nokos/catalog?type=operators&country_id=${country.id}&platform_id=${selectedService.id}`);
      const json = await res.json();
      if (json.ok) {
        setOperators(json.data);
        if (json.data.length > 0) {
          handleSelectOperator(json.data[0], country);
        }
      }
    } catch { /* ignore */ }
    setLoadingOperators(false);
  };

  /* ── Select operator → load products ── */
  const handleSelectOperator = async (op: CatalogOperator, country?: CatalogCountry) => {
    if (!selectedService) return;
    const c = country || selectedCountry;
    if (!c) return;
    setSelectedOperator(op);
    setSelectedProduct(null);
    setLoadingProducts(true);
    try {
      const opParam = op.operator_id !== null ? `&operator_id=${op.operator_id}` : '';
      const res = await fetch(`/api/nokos/catalog?type=products&country_id=${c.id}&platform_id=${selectedService.id}${opParam}`);
      const json = await res.json();
      if (json.ok) {
        setProducts(json.data.filter((p: CatalogProduct) => p.available > 0));
      } else {
        setProducts([]);
      }
    } catch { setProducts([]); }
    setLoadingProducts(false);
  };

  /* ── Buy → create QRIS ── */
  const handleBuy = async (product: CatalogProduct) => {
    if (!selectedService || !selectedCountry || ordering) return;
    setSelectedProduct(product);
    setOrdering(true);

    try {
      const productName = `Nokos ${selectedService.name} — ${selectedCountry.emoji} ${selectedCountry.name}`;
      const res = await fetch('/api/orders/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          product_name: productName,
          amount: product.sell_price,
          module_hint: 'nokos',
          nokos_country_id: selectedCountry.id,
          nokos_platform_id: selectedService.id,
          nokos_operator_id: selectedOperator?.operator_id ?? null,
          nokos_catalog_product_id: product.catalog_product_id,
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
        amount: data.amount ?? product.sell_price,
        totalPayment: data.totalPayment || null,
        expiresAt: data.expiresAt || null,
        productName,
        catalogProductId: product.catalog_product_id,
        costPrice: product.cost_price,
      };
      setPaymentData(pd);
      setShowPayment(true);
      persist({ paymentData: pd, selectedProduct: product, selectedService, selectedCountry, step: 'payment' });
    } catch {
      alert('Gagal: Kesalahan jaringan');
    }
    setOrdering(false);
  };

  /* ── Payment success → create SMSCode order ── */
  const handlePaymentSuccess = useCallback(async () => {
    if (!paymentData || creatingOrderRef.current) return;
    const catalogProductId = selectedProduct?.catalog_product_id ?? paymentData.catalogProductId;
    const maxPrice = selectedProduct?.cost_price ?? paymentData.costPrice;

    creatingOrderRef.current = true;
    try {
      const res = await fetch('/api/nokos/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dayamart_order_id: paymentData.orderId,
          ...(catalogProductId ? { catalog_product_id: catalogProductId } : {}),
          ...(maxPrice ? { max_price: maxPrice } : {}),
        }),
      });
      const json = await res.json();
      if (json.ok && json.phone_number) {
        const obtainedAt = json.number_obtained_at ? new Date(json.number_obtained_at).getTime() : Date.now();
        setPhoneNumber(json.phone_number);
        setOtpCode(json.otp_code || '');
        setSmsStatus(json.status || 'ACTIVE');
        setSmsErrorMsg('');
        setNumberObtainedAt(obtainedAt);
        setShowPayment(false);
        setShowNumberStep(true);
        if (!json.otp_code && !['COMPLETED', 'CANCELED', 'EXPIRED'].includes(json.status)) {
          setPollingActive(true);
        }
        persist({ step: 'number', phoneNumber: json.phone_number, otpCode: json.otp_code || '', smsStatus: json.status || 'ACTIVE', smsErrorMsg: '', numberObtainedAt: obtainedAt });
      } else {
        const errText = json.error || 'Gagal mendapatkan nomor (stok kosong / tidak tersedia).';
        setSmsErrorMsg(errText);
        setSmsStatus('FAILED');
        setShowPayment(false);
        setShowNumberStep(true);
        persist({ step: 'number', smsStatus: 'FAILED', smsErrorMsg: errText });
      }
    } catch {
      const netErr = 'Terjadi kesalahan jaringan saat memproses nomor. Buka Riwayat Transaksi atau hubungi WhatsApp Owner.';
      setSmsErrorMsg(netErr);
      setSmsStatus('FAILED');
      setShowPayment(false);
      setShowNumberStep(true);
      persist({ step: 'number', smsStatus: 'FAILED', smsErrorMsg: netErr });
    } finally {
      creatingOrderRef.current = false;
    }
  }, [paymentData, selectedProduct, persist]);

  /* ── Poll OTP ── */
  useEffect(() => {
    if (!pollingActive || !paymentData?.orderId) return;
    const poll = async () => {
      if (changingRef.current) return;
      try {
        const res = await fetch(`/api/nokos/order/${paymentData.orderId}`);
        const json = await res.json();
        if (changingRef.current || !json.ok) return;
        if (json.status === 'CHANGING') return;
        setSmsStatus(json.status);
        if (json.error) setSmsErrorMsg(json.error);
        if (json.otp_code) {
          setOtpCode(json.otp_code);
          setPollingActive(false);
          persist({ otpCode: json.otp_code, smsStatus: json.status });
        }
        if (json.status === 'CANCELED' || json.status === 'EXPIRED' || json.status === 'FAILED') {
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
    try { await fetch(`/api/nokos/order/${paymentData.orderId}/resend`, { method: 'POST' }); setPollingActive(true); } catch { /* */ }
    setResending(false);
  };
  const handleFinish = async () => {
    if (!paymentData?.orderId || finishing) return;
    setFinishing(true);
    try {
      await fetch(`/api/nokos/order/${paymentData.orderId}/finish`, { method: 'POST' });
      setSmsStatus('COMPLETED');
      sessionStorage.removeItem('daya_pending_nokos');
    } catch { /* */ }
    setFinishing(false);
  };
  const handleCancel = async () => {
    if (!paymentData?.orderId || canceling || changingNumber || otpCode) return;
    if (cooldownLeft > 0) {
      alert(`Tunggu ${cooldownLeft} detik lagi sebelum bisa membatalkan.`);
      return;
    }
    if (!confirm('Batalkan pesanan Nokos ini? Karena pembayaran langsung tanpa saldo akun, setelah dibatalkan silakan hubungi WhatsApp Owner untuk refund atau dibantu pembeliannya.')) return;
    setCanceling(true);
    try {
      const res = await fetch(`/api/nokos/order/${paymentData.orderId}/cancel`, { method: 'POST' });
      const json = await res.json();
      if (json.wait_seconds) {
        alert(`Tunggu ${json.wait_seconds} detik lagi sebelum bisa membatalkan.`);
      } else if (json.otp_code) {
        setOtpCode(json.otp_code);
        setPollingActive(false);
        alert(json.error || 'Kode OTP sudah diterima, pesanan tidak bisa dibatalkan lagi.');
      } else if (!res.ok || !json.ok) {
        alert(json.error || 'Gagal membatalkan pesanan. Coba lagi.');
      } else {
        setSmsStatus('CANCELED');
        setPollingActive(false);
        sessionStorage.removeItem('daya_pending_nokos');
      }
    } catch {
      alert('Gagal: Kesalahan jaringan.');
    }
    setCanceling(false);
  };
  const handleChangeNumber = async () => {
    if (!paymentData?.orderId || changingNumber || canceling || otpCode) return;
    if (cooldownLeft > 0) {
      alert(`Tunggu ${cooldownLeft} detik lagi sebelum bisa ganti nomor.`);
      return;
    }
    if (!confirm('Ganti ke nomor baru tanpa bayar lagi? Nomor lama akan dilepas dan diganti nomor baru.')) return;
    changingRef.current = true;
    setPollingActive(false);
    setChangingNumber(true);
    try {
      const res = await fetch(`/api/nokos/order/${paymentData.orderId}/change`, { method: 'POST' });
      const json = await res.json();
      if (json.wait_seconds) {
        alert(`Tunggu ${json.wait_seconds} detik lagi sebelum bisa ganti nomor.`);
        setPollingActive(true);
      } else if (json.otp_code) {
        setOtpCode(json.otp_code);
        persist({ otpCode: json.otp_code, smsStatus });
        alert(json.error || 'Kode OTP sudah masuk, nomor tidak bisa diganti lagi.');
      } else if (json.ok && json.phone_number) {
        const obtainedAt = json.number_obtained_at ? new Date(json.number_obtained_at).getTime() : Date.now();
        setPhoneNumber(json.phone_number);
        setOtpCode('');
        setSmsErrorMsg('');
        setSmsStatus(json.status || 'ACTIVE');
        setNumberObtainedAt(obtainedAt);
        changingRef.current = false;
        setPollingActive(true);
        persist({ step: 'number', phoneNumber: json.phone_number, otpCode: '', smsStatus: json.status || 'ACTIVE', smsErrorMsg: '', numberObtainedAt: obtainedAt });
      } else if (json.needs_refund) {
        const errText = json.error || 'Gagal mendapatkan nomor baru (stok kosong). Nomor lama sudah dibatalkan.';
        setSmsErrorMsg(errText);
        setSmsStatus('FAILED');
        persist({ step: 'number', smsStatus: 'FAILED', smsErrorMsg: errText });
      } else {
        alert(json.error || 'Gagal ganti nomor. Coba lagi.');
        setPollingActive(true);
      }
    } catch {
      alert('Gagal: Kesalahan jaringan.');
      setPollingActive(true);
    } finally {
      changingRef.current = false;
      setChangingNumber(false);
    }
  };
  const copyText = (text: string, type: 'phone' | 'otp') => {
    navigator.clipboard.writeText(text);
    setCopied(type);
    setTimeout(() => setCopied(null), 2000);
  };
  const resetAll = () => {
    setSelectedService(null); setSelectedCountry(null); setSelectedOperator(null); setSelectedProduct(null);
    setCountries([]); setOperators([]); setProducts([]);
    setPaymentData(null); setPhoneNumber(''); setOtpCode(''); setSmsStatus(''); setSmsErrorMsg('');
    setNumberObtainedAt(0);
    changingRef.current = false;
    creatingOrderRef.current = false;
    setShowPayment(false); setShowNumberStep(false); setPollingActive(false);
    setSearchService(''); setSearchCountry('');
    sessionStorage.removeItem('daya_pending_nokos');
  };

  /* ── Filtered lists ── */
  const filteredServices = services.filter(s => s.name.toLowerCase().includes(searchService.toLowerCase()));
  const filteredCountries = countries.filter(c =>
    c.name.toLowerCase().includes(searchCountry.toLowerCase()) ||
    c.code.toLowerCase().includes(searchCountry.toLowerCase())
  );

  const chipBase = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer transition-all whitespace-nowrap';
  const chipDefault = 'border-outline-variant/40 text-on-surface hover:border-primary/60 hover:bg-primary/5';
  const chipActive = 'border-primary bg-primary/10 text-primary ring-1 ring-primary/30';

  /* ════════════════════════════════════════════════
     RESUMING SPINNER
     ════════════════════════════════════════════════ */
  if (resuming) {
    return (
      <div className="flex flex-col items-center justify-center py-20 animate-fade-in">
        <Loader2 size={40} className="animate-spin text-primary mb-4" />
        <p className="text-sm text-on-surface-variant font-semibold">Memuat pesanan...</p>
      </div>
    );
  }

  /* ════════════════════════════════════════════════
     NUMBER / OTP STEP
     ════════════════════════════════════════════════ */
  if (showNumberStep) {
    const normStatus = (smsStatus || '').toUpperCase();
    const isDone = normStatus === 'COMPLETED';
    const isCanceled = normStatus === 'CANCELED' || normStatus === 'CANCELLED' || normStatus === 'EXPIRED';
    const isFailed = normStatus === 'FAILED';

    return (
      <div className="space-y-6 animate-fade-in">
        <nav className="flex items-center gap-2 text-sm text-on-surface-variant flex-wrap">
          <Link href="/" className="hover:text-primary transition-colors">Beranda</Link>
          <ChevronRight size={14} />
          <button onClick={resetAll} className="hover:text-primary transition-colors">Nokos</button>
          <ChevronRight size={14} />
          <span className="text-primary font-semibold">{isDone ? 'Selesai' : isCanceled ? 'Dibatalkan' : isFailed ? 'Gagal' : 'Menunggu OTP'}</span>
        </nav>
        <div className="max-w-md mx-auto space-y-6">
          <div className="text-center">
            {isDone && <CheckCircle2 size={56} className="mx-auto mb-3 text-accent-green" />}
            {isCanceled && <XCircle size={56} className="mx-auto mb-3 text-error" />}
            {isFailed && <XCircle size={56} className="mx-auto mb-3 text-error" />}
            {!isDone && !isCanceled && !isFailed && <Loader2 size={56} className="mx-auto mb-3 text-primary animate-spin" />}
            <h2 className="text-xl font-bold text-on-surface font-[family-name:var(--font-heading)]">
              {isDone ? 'Selesai!' : smsStatus === 'EXPIRED' ? 'Waktu Habis' : isCanceled ? 'Dibatalkan' : isFailed ? 'Gagal Mendapatkan Nomor' : 'Menunggu Kode OTP...'}
            </h2>
            {selectedService && selectedCountry ? (
              <p className="text-sm text-on-surface-variant mt-1">
                {selectedService.name} — {selectedCountry.emoji} {selectedCountry.name}
              </p>
            ) : paymentData?.productName ? (
              <p className="text-sm text-on-surface-variant mt-1">{paymentData.productName}</p>
            ) : null}
            {paymentData?.orderCode && (
              <p className="text-xs text-on-surface-variant font-mono mt-0.5">{paymentData.orderCode}</p>
            )}
          </div>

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
              {!isDone && !isCanceled && !isFailed && (
                <p className="text-xs text-on-surface-variant mt-2">
                  Gunakan nomor ini untuk mendaftar di {selectedService?.name}. OTP akan muncul otomatis.
                </p>
              )}
            </div>
          )}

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

          {!isDone && !isCanceled && !isFailed && (
            <div className="flex flex-col gap-3">
              {otpCode && (
                <button onClick={handleFinish} disabled={finishing}
                  className="w-full py-3 rounded-full gradient-primary text-white font-semibold text-sm shadow-md hover:opacity-90 transition-all disabled:opacity-50 flex items-center justify-center gap-2">
                  {finishing ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                  Selesai — Nomor Sudah Dipakai
                </button>
              )}
              {!otpCode && (
                <>
                  <button onClick={handleResend} disabled={resending || changingNumber}
                    className="w-full py-3 rounded-full border-2 border-primary text-primary font-semibold text-sm hover:bg-primary/5 transition-colors disabled:opacity-50 flex items-center justify-center gap-2">
                    {resending ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
                    Minta Kirim Ulang SMS
                  </button>
                  <button onClick={handleChangeNumber} disabled={changingNumber || canceling || cooldownLeft > 0}
                    className="w-full py-2.5 rounded-full border-2 border-amber-500 text-amber-600 font-semibold text-sm hover:bg-amber-50 transition-colors disabled:opacity-50 flex items-center justify-center gap-2">
                    {changingNumber ? <Loader2 size={16} className="animate-spin" /> : <Repeat2 size={16} />}
                    {changingNumber
                      ? 'Mengganti Nomor...'
                      : cooldownLeft > 0
                      ? `Ganti Nomor (tunggu ${Math.floor(cooldownLeft / 60)}:${(cooldownLeft % 60).toString().padStart(2, '0')})`
                      : 'Ganti Nomor'}
                  </button>

                  {cooldownLeft > 0 && (
                    <p className="text-xs text-on-surface-variant text-center">
                      ⏱ Ganti nomor & batalkan tersedia dalam {Math.floor(cooldownLeft / 60)}:{(cooldownLeft % 60).toString().padStart(2, '0')}
                    </p>
                  )}

                  <button onClick={handleCancel} disabled={canceling || changingNumber || cooldownLeft > 0}
                    className="w-full py-2.5 rounded-full border border-outline-variant text-on-surface-variant font-semibold text-sm hover:border-error hover:text-error transition-colors disabled:opacity-50 flex items-center justify-center gap-2">
                    {canceling ? <Loader2 size={16} className="animate-spin" /> : <XCircle size={16} />}
                    {cooldownLeft > 0
                      ? `Batalkan (tunggu ${Math.floor(cooldownLeft / 60)}:${(cooldownLeft % 60).toString().padStart(2, '0')})`
                      : 'Batalkan Pesanan'}
                  </button>
                </>
              )}
            </div>
          )}

          {(isFailed || isCanceled) && (
            <NokosSupportNotice
              variant={isFailed ? 'failed' : smsStatus === 'EXPIRED' ? 'expired' : 'canceled'}
              ownerWa={ownerWa}
              orderCode={paymentData?.orderCode}
              orderId={paymentData?.orderId}
              productName={paymentData?.productName}
              amount={paymentData?.amount}
              phoneNumber={phoneNumber || undefined}
              errorDetail={isFailed ? (smsErrorMsg || undefined) : undefined}
            />
          )}

          {(isDone || isCanceled || isFailed) && (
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

  /* ════════════════════════════════════════════════
     PAYMENT STEP
     ════════════════════════════════════════════════ */
  if (showPayment && paymentData) {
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
          key={paymentData.orderId}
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
          onCancel={() => {
            try { sessionStorage.removeItem('daya_pending_nokos'); } catch {}
          }}
          failureContent={(payStatus) => (
            <div className="max-w-md mx-auto text-center py-10 animate-fade-in space-y-5">
              <XCircle size={56} className="mx-auto text-error" />
              <div className="space-y-1">
                <h2 className="text-xl font-bold text-on-surface font-[family-name:var(--font-heading)]">
                  {payStatus === 'expired' ? 'Waktu Habis' : payStatus === 'canceled' ? 'Transaksi Dibatalkan' : 'Pembayaran Gagal'}
                </h2>
                <p className="text-xs text-on-surface-variant">{paymentData.productName}</p>
              </div>
              <NokosSupportNotice
                variant={payStatus}
                ownerWa={ownerWa}
                orderCode={paymentData.orderCode}
                orderId={paymentData.orderId}
                productName={paymentData.productName}
                amount={paymentData.amount}
              />
              <div className="flex flex-col gap-3">
                <button
                  onClick={resetAll}
                  className="w-full py-3 rounded-full gradient-primary text-white font-semibold text-sm shadow-md hover:opacity-90 transition-all"
                >
                  Pesan Lagi
                </button>
                <Link href="/profil" className="text-sm text-primary font-semibold hover:underline">
                  Lihat Riwayat Transaksi →
                </Link>
              </div>
            </div>
          )}
          successContent={
            <div className="max-w-md mx-auto text-center py-12 animate-fade-in space-y-5">
              <Loader2 size={56} className="mx-auto text-primary animate-spin" />
              <div className="space-y-2">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-accent-green/10 text-accent-green text-xs font-semibold">
                  <CheckCircle2 size={14} /> Pembayaran Berhasil
                </span>
                <h2 className="text-xl font-bold text-on-surface font-[family-name:var(--font-heading)]">
                  Tunggu Sebentar, Nokos Sedang Dimuat...
                </h2>
                <p className="text-sm text-on-surface-variant">
                  Nomor virtual Anda sedang disiapkan dan akan langsung tampil di halaman ini. Jangan tutup atau tinggalkan halaman ini.
                </p>
              </div>
            </div>
          }
        />
      </div>
    );
  }

  /* ════════════════════════════════════════════════
     MAIN CATALOG — Single-page chip layout
     ════════════════════════════════════════════════ */
  return (
    <div className="space-y-6 animate-fade-in">
      <nav className="flex items-center gap-2 text-sm text-on-surface-variant">
        <Link href="/" className="hover:text-primary transition-colors">Beranda</Link>
        <ChevronRight size={14} />
        <span className="text-primary font-semibold">Nokos</span>
      </nav>

      <div>
        <h1 className="text-xl lg:text-2xl font-bold text-primary font-[family-name:var(--font-heading)] flex items-center gap-2">
          <ShieldCheck size={24} /> Nomor Kosong (Nokos)
        </h1>
        <p className="text-xs text-on-surface-variant mt-1">Nomor virtual untuk verifikasi OTP otomatis</p>
      </div>

      {/* ── SERVICE ── */}
      <section>
        <div className="flex items-center gap-3 mb-3">
          <h2 className="text-xs font-bold text-on-surface-variant uppercase tracking-wider">
            Service {services.length > 0 && <span className="text-primary">({filteredServices.length} of {services.length})</span>}
          </h2>
          <div className="relative flex-1 max-w-xs">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant" />
            <input type="text" placeholder="Cari service..." value={searchService} onChange={e => setSearchService(e.target.value)}
              className="w-full bg-surface-container-low border border-outline-variant rounded-full py-1.5 pl-8 pr-3 text-xs focus:outline-none focus:border-primary transition-all" />
          </div>
        </div>
        {loadingServices ? (
          <div className="flex items-center justify-center py-8"><Loader2 size={24} className="animate-spin text-primary" /></div>
        ) : (
          <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto pr-1">
            {filteredServices.map(svc => {
              const logoUrl = getServiceLogoUrl(svc.code, svc.name);
              return (
                <button key={svc.id} onClick={() => selectService(svc)}
                  className={`${chipBase} ${selectedService?.id === svc.id ? chipActive : chipDefault}`}>
                  {logoUrl ? (
                    <img src={logoUrl} alt="" width={16} height={16} className="rounded-sm" onError={(e) => {
                      const t = e.currentTarget;
                      t.style.display = 'none';
                      if (t.nextElementSibling) (t.nextElementSibling as HTMLElement).style.display = 'flex';
                    }} />
                  ) : null}
                  <span className="w-4 h-4 rounded-sm text-[8px] font-bold text-white flex items-center justify-center shrink-0" style={{ backgroundColor: stringToColor(svc.name), display: logoUrl ? 'none' : 'flex' }}>
                    {svc.name.charAt(0).toUpperCase()}
                  </span>
                  {svc.name}
                </button>
              );
            })}
            {filteredServices.length === 0 && (
              <p className="text-xs text-on-surface-variant py-4">Tidak ditemukan.</p>
            )}
          </div>
        )}
      </section>

      {/* ── COUNTRY ── */}
      {selectedService && (
        <section className="animate-fade-in">
          <div className="flex items-center gap-3 mb-3">
            <h2 className="text-xs font-bold text-on-surface-variant uppercase tracking-wider">
              Country {countries.length > 0 && <span className="text-primary">({filteredCountries.length} of {countries.length})</span>}
            </h2>
            <div className="relative flex-1 max-w-xs">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant" />
              <input type="text" placeholder="Cari negara..." value={searchCountry} onChange={e => setSearchCountry(e.target.value)}
                className="w-full bg-surface-container-low border border-outline-variant rounded-full py-1.5 pl-8 pr-3 text-xs focus:outline-none focus:border-primary transition-all" />
            </div>
          </div>
          {loadingCountries ? (
            <div className="flex items-center justify-center py-8"><Loader2 size={24} className="animate-spin text-primary" /></div>
          ) : (
            <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto pr-1">
              {filteredCountries.map(c => (
                <button key={c.id} onClick={() => selectCountry(c)}
                  className={`${chipBase} ${selectedCountry?.id === c.id ? chipActive : chipDefault}`}>
                  <span className="text-base leading-none">{c.emoji}</span>
                  {c.name}
                </button>
              ))}
              {filteredCountries.length === 0 && (
                <p className="text-xs text-on-surface-variant py-4">Tidak ditemukan.</p>
              )}
            </div>
          )}
        </section>
      )}

      {/* ── OPERATOR ── */}
      {selectedCountry && operators.length > 0 && (
        <section className="animate-fade-in">
          <h2 className="text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-3">
            Operator <span className="text-primary">({operators.length})</span>
          </h2>
          {loadingOperators ? (
            <div className="flex items-center justify-center py-6"><Loader2 size={24} className="animate-spin text-primary" /></div>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {operators.map((op, i) => (
                <button key={op.operator_id ?? `any-${i}`} onClick={() => handleSelectOperator(op)}
                  className={`${chipBase} ${
                    (selectedOperator?.operator_id === op.operator_id && selectedOperator?.code === op.code)
                      ? chipActive : chipDefault
                  }`}>
                  <Signal size={12} />
                  {op.name}
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ── PRODUCTS ── */}
      {selectedOperator && (
        <section className="animate-fade-in">
          <h2 className="text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-3">
            Products <span className="text-primary">({products.length})</span>
          </h2>
          {loadingProducts ? (
            <div className="flex items-center justify-center py-6"><Loader2 size={24} className="animate-spin text-primary" /></div>
          ) : products.length === 0 ? (
            <div className="text-center py-8 text-on-surface-variant">
              <Package size={32} className="mx-auto mb-2 opacity-30" />
              <p className="text-xs">Stok habis untuk kombinasi ini.</p>
            </div>
          ) : (
            <div className="space-y-1.5">
              {products.map(p => (
                <div key={p.id}
                  className="flex items-center justify-between bg-surface-container-lowest border border-outline-variant/30 rounded-xl px-4 py-2.5 hover:border-primary/40 transition-all group">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-on-surface truncate">{p.name}</p>
                    <div className="flex items-center gap-3 mt-0.5">
                      {p.operator_name && <span className="text-[10px] text-on-surface-variant">{p.operator_name}</span>}
                      <span className="text-[10px] text-accent-green font-semibold">Stok: {p.available}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 ml-3">
                    <span className="text-sm font-bold text-primary">{formatRupiah(p.sell_price)}</span>
                    <button onClick={() => handleBuy(p)} disabled={ordering}
                      className="px-4 py-1.5 rounded-full gradient-primary text-white text-xs font-semibold hover:opacity-90 transition-all disabled:opacity-50 flex items-center gap-1.5">
                      {ordering && selectedProduct?.id === p.id ? <Loader2 size={12} className="animate-spin" /> : <Package size={12} />}
                      Beli
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {!selectedService && !loadingServices && services.length === 0 && (
        <div className="text-center py-16 text-on-surface-variant">
          <ShieldCheck size={48} className="mx-auto mb-4 opacity-30" />
          <p className="text-sm">Layanan nokos belum tersedia. Pastikan API token sudah dikonfigurasi.</p>
        </div>
      )}
    </div>
  );
}
