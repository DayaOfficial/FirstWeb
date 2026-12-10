'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { Timer, Download, RefreshCw, HelpCircle, QrCode, CheckCircle2, XCircle, Loader2, AlertCircle, Ban, FlaskConical } from 'lucide-react';
import { formatRupiah } from '@/lib/utils';
import QRCode from 'qrcode';

interface PaymentStepProps {
  orderId: string | null;
  qrisUrl: string | null;
  qrString?: string | null;
  qrImage?: string | null;
  testMode?: boolean;
  amount: number;
  totalPayment?: number;
  productName: string;
  expiresAt?: string | null;
  /** Custom success render — jika di-set, tampilkan ini bukan default success screen */
  successContent?: React.ReactNode;
  /** Callback saat pembayaran berhasil */
  onSuccess?: () => void;
  /** Callback saat transaksi dibatalkan oleh user */
  onCancel?: () => void;
}

function clearAllPendingStorage() {
  try {
    sessionStorage.removeItem('daya_pending_checkout');
    sessionStorage.removeItem('daya_pending_nokos');
    sessionStorage.removeItem('daya_pending_apppremium');
  } catch { /* ignore */ }
}

export default function PaymentStep({
  orderId,
  qrisUrl,
  qrString,
  qrImage,
  testMode,
  amount,
  totalPayment,
  productName,
  expiresAt,
  successContent,
  onSuccess,
  onCancel,
}: PaymentStepProps) {
  const EXPIRE_SECONDS = 10 * 60;
  const [timeLeft, setTimeLeft] = useState(() => {
    if (expiresAt) {
      const diff = Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000);
      return Math.max(0, diff);
    }
    return EXPIRE_SECONDS;
  });
  const [status, setStatus] = useState<'waiting' | 'success' | 'failed' | 'expired' | 'canceled'>('waiting');
  const [verifying, setVerifying] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [canceling, setCanceling] = useState(false);
  const [simulating, setSimulating] = useState(false);

  const [fetchedQr, setFetchedQr] = useState<string | null>(null);
  const [fetchedQrImage, setFetchedQrImage] = useState<string | null>(null);
  const [fetchedTotal, setFetchedTotal] = useState<number | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrImgFailed, setQrImgFailed] = useState(false);

  // Refs untuk mencegah race condition antara cancel, polling, dan onSuccess
  const statusRef = useRef(status);
  statusRef.current = status;
  const cancelingRef = useRef(false);
  const terminalRef = useRef(false);
  const pollAbortRef = useRef<AbortController | null>(null);
  const successFiredForOrderRef = useRef<string | null>(null);
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  // Reset state bersih setiap kali orderId berubah
  useEffect(() => {
    cancelingRef.current = false;
    terminalRef.current = false;
    pollAbortRef.current?.abort();
    setStatus('waiting');
    setVerifying(false);
    setVerifyMsg('');
    setCooldown(0);
    setCanceling(false);
    setSimulating(false);
    setFetchedQr(null);
    setFetchedQrImage(null);
    setFetchedTotal(null);
    setQrError(null);
    setQrDataUrl(null);
    setQrImgFailed(false);
    if (expiresAt) {
      const diff = Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000);
      setTimeLeft(Math.max(0, diff));
    } else {
      setTimeLeft(EXPIRE_SECONDS);
    }
  }, [orderId, expiresAt]);

  const effectiveQrImage = qrImage || fetchedQrImage || null;
  const qrisUrlIsImage = !!qrisUrl && /^(https?:|data:image)/.test(qrisUrl);
  const effectiveQrString = qrString || (!qrisUrlIsImage ? qrisUrl : null) || fetchedQr;

  useEffect(() => {
    if (!orderId || testMode || qrString || qrImage || qrisUrl) return;
    let cancelled = false;
    let attempts = 0;
    setQrLoading(true);

    const load = async () => {
      attempts++;
      try {
        const res = await fetch(`/api/orders/resume?orderId=${orderId}`);
        const data = await res.json().catch(() => ({}));
        if (cancelled || cancelingRef.current || terminalRef.current) return;
        if (res.status === 410) {
          terminalRef.current = true;
          setStatus('expired');
          setQrLoading(false);
          return;
        }
        if (data.qrString || data.qrImage) {
          if (data.qrString) setFetchedQr(data.qrString);
          if (data.qrImage) setFetchedQrImage(data.qrImage);
          if (data.totalPayment) setFetchedTotal(Number(data.totalPayment));
          setQrLoading(false);
          return;
        }
        if (data.gatewayError) {
          setQrError(data.gatewayError);
          setQrLoading(false);
          return;
        }
      } catch { /* retry */ }
      if (!cancelled && attempts < 3) setTimeout(load, 2000);
      else if (!cancelled) setQrLoading(false);
    };
    load();
    return () => { cancelled = true; };
  }, [orderId, testMode, qrString, qrImage, qrisUrl]);

  useEffect(() => {
    if (effectiveQrString) {
      QRCode.toDataURL(effectiveQrString, { width: 280, margin: 2 })
        .then(url => setQrDataUrl(url))
        .catch(err => console.error('[QR] render error:', err));
    }
  }, [effectiveQrString]);

  const displayAmount = totalPayment || fetchedTotal || amount;

  // Auto-expire handler — cek dulu ke KiPay sebelum menandai expired
  const handleAutoExpire = useCallback(async () => {
    if (!orderId || cancelingRef.current || terminalRef.current) return;
    pollAbortRef.current?.abort();
    try {
      const res = await fetch('/api/orders/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, reason: 'expired' }),
      });
      if (res.status === 409) {
        const data = await res.json().catch(() => ({}));
        if (data?.paid === true || data?.payment_status === 'paid') {
          setStatus('success');
          return;
        }
      }
    } catch { /* ignore */ }
    terminalRef.current = true;
    clearAllPendingStorage();
    setStatus('expired');
  }, [orderId]);

  // Timer countdown
  useEffect(() => {
    if (status !== 'waiting') return;
    const timer = setInterval(() => {
      setTimeLeft(prev => {
        if (prev <= 1) {
          handleAutoExpire();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [status, handleAutoExpire]);

  // Cooldown timer
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setInterval(() => setCooldown(prev => Math.max(0, prev - 1)), 1000);
    return () => clearInterval(t);
  }, [cooldown]);

  // Poll status setiap 5 detik + cek status DB langsung saat mount
  useEffect(() => {
    if (!orderId || status !== 'waiting') return;
    let unmounted = false;

    const checkOnce = async (checkGateway: boolean) => {
      if (unmounted || cancelingRef.current || terminalRef.current || statusRef.current !== 'waiting') {
        return;
      }

      pollAbortRef.current?.abort();
      const controller = new AbortController();
      pollAbortRef.current = controller;

      try {
        const statusRes = await fetch(`/api/orders/status?orderId=${orderId}`, {
          signal: controller.signal,
        });
        if (unmounted || cancelingRef.current || terminalRef.current || statusRef.current !== 'waiting') {
          return;
        }
        if (statusRes.ok) {
          const statusData = await statusRes.json();
          if (cancelingRef.current || terminalRef.current || statusRef.current !== 'waiting') return;
          if (statusData.payment_status === 'paid') { setStatus('success'); return; }
          if (statusData.payment_status === 'failed') { terminalRef.current = true; setStatus('failed'); return; }
          if (statusData.payment_status === 'expired') { terminalRef.current = true; setStatus('expired'); return; }
          if (statusData.payment_status === 'canceled') { terminalRef.current = true; setStatus('canceled'); return; }
        }

        if (!checkGateway || testMode) return;

        const verifyRes = await fetch(`/api/orders/verify?orderId=${orderId}`, {
          signal: controller.signal,
        });
        if (unmounted || cancelingRef.current || terminalRef.current || statusRef.current !== 'waiting') {
          return;
        }
        if (verifyRes.ok) {
          const verifyData = await verifyRes.json();
          if (cancelingRef.current || terminalRef.current || statusRef.current !== 'waiting') return;
          if (verifyData.payment_status === 'canceled') { terminalRef.current = true; setStatus('canceled'); return; }
          if (verifyData.payment_status === 'expired') { terminalRef.current = true; setStatus('expired'); return; }
          if (verifyData.paid === true && verifyData.payment_status === 'paid') {
            setStatus('success');
            return;
          }
        }
      } catch {
        // ignore abort/network errors during polling
      }
    };

    // Cek DB cepat saat mount (tanpa trigger gateway), lalu polling penuh tiap 5 detik
    checkOnce(false);
    const poll = setInterval(() => checkOnce(true), 5000);
    return () => {
      unmounted = true;
      pollAbortRef.current?.abort();
      clearInterval(poll);
    };
  }, [orderId, status, testMode]);

  // Trigger onSuccess maksimal SEKALI per orderId dan TIDAK pernah saat sedang/sudah dibatalkan
  useEffect(() => {
    if (
      status === 'success' &&
      orderId &&
      !cancelingRef.current &&
      !terminalRef.current &&
      successFiredForOrderRef.current !== orderId &&
      onSuccessRef.current
    ) {
      successFiredForOrderRef.current = orderId;
      onSuccessRef.current();
    }
  }, [status, orderId]);

  // Clear sessionStorage saat terminal state
  useEffect(() => {
    if (['success', 'failed', 'expired', 'canceled'].includes(status)) {
      clearAllPendingStorage();
    }
  }, [status]);

  // Verifikasi pembayaran manual
  const handleVerify = useCallback(async () => {
    if (!orderId || verifying || cancelingRef.current || terminalRef.current || cooldown > 0 || statusRef.current !== 'waiting') return;
    setVerifying(true);
    setVerifyMsg('');
    try {
      const res = await fetch(`/api/orders/verify?orderId=${orderId}&manual=1`);
      if (cancelingRef.current || terminalRef.current) return;
      if (res.ok) {
        const data = await res.json();
        if (data.payment_status === 'canceled') {
          terminalRef.current = true;
          setStatus('canceled');
        } else if (data.paid === true && data.payment_status === 'paid') {
          setStatus('success');
          setVerifyMsg('');
        } else {
          const detail = data.error
            ? ` (${data.error})`
            : data.gatewayStatus
              ? ` (Status KiPay: ${data.gatewayStatus})`
              : '';
          setVerifyMsg(`Pembayaran belum terdeteksi${detail}. Jika baru saja dibayar, tunggu beberapa detik lalu coba lagi.`);
        }
      } else {
        setVerifyMsg('Gagal mengecek status. Coba lagi.');
      }
    } catch {
      setVerifyMsg('Terjadi kesalahan jaringan. Coba lagi.');
    }
    setVerifying(false);
    setCooldown(5);
  }, [orderId, verifying, cooldown]);

  // Cancel handler — kunci polling SEBELUM dialog/network agar tidak terjadi race dengan verify
  const handleCancel = useCallback(async () => {
    if (!orderId || canceling || cancelingRef.current || statusRef.current !== 'waiting') return;
    cancelingRef.current = true;
    pollAbortRef.current?.abort();

    if (!confirm('Yakin ingin membatalkan transaksi ini?')) {
      cancelingRef.current = false;
      return;
    }

    setCanceling(true);
    try {
      const res = await fetch('/api/orders/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId }),
      });
      if (res.ok) {
        terminalRef.current = true;
        clearAllPendingStorage();
        setStatus('canceled');
        onCancelRef.current?.();
      } else {
        const data = await res.json().catch(() => ({}));
        const stRes = await fetch(`/api/orders/status?orderId=${orderId}`).catch(() => null);
        const st = stRes?.ok ? await stRes.json().catch(() => null) : null;
        if (st?.payment_status === 'canceled') {
          terminalRef.current = true;
          clearAllPendingStorage();
          setStatus('canceled');
          onCancelRef.current?.();
        } else if (st?.payment_status === 'expired') {
          terminalRef.current = true;
          clearAllPendingStorage();
          setStatus('expired');
        } else {
          cancelingRef.current = false;
          alert(data.error || 'Gagal membatalkan');
        }
      }
    } catch {
      cancelingRef.current = false;
      alert('Gagal: kesalahan jaringan');
    }
    setCanceling(false);
  }, [orderId, canceling]);

  // Simulate payment handler (test mode owner only)
  const handleSimulate = useCallback(async () => {
    if (!orderId || simulating || cancelingRef.current || terminalRef.current || statusRef.current !== 'waiting') return;
    setSimulating(true);
    try {
      const res = await fetch('/api/orders/simulate-paid', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId }),
      });
      if (res.ok) {
        setStatus('success');
      } else {
        const data = await res.json().catch(() => ({}));
        alert(data.error || 'Gagal simulasi');
      }
    } catch {
      alert('Gagal: kesalahan jaringan');
    }
    setSimulating(false);
  }, [orderId, simulating]);

  // Download QR handler
  const handleDownloadQR = useCallback(() => {
    const src = (!qrImgFailed ? effectiveQrImage : null) || qrDataUrl || (qrisUrlIsImage ? qrisUrl : null);
    if (!src) return;
    const a = document.createElement('a');
    a.href = src;
    a.download = `QRIS-${orderId || 'payment'}.png`;
    a.click();
  }, [qrImgFailed, effectiveQrImage, qrDataUrl, qrisUrl, qrisUrlIsImage, orderId]);

  const minutes = Math.floor(timeLeft / 60);
  const seconds = timeLeft % 60;
  const isLow = timeLeft < 120;

  if (status === 'success') {
    if (successContent) return <>{successContent}</>;

    return (
      <div className="max-w-md mx-auto text-center py-12 animate-fade-in space-y-6">
        <CheckCircle2 size={64} className="mx-auto mb-2 text-accent-green" />
        <h2 className="text-xl font-bold text-on-surface font-[family-name:var(--font-heading)]">Pembayaran Berhasil!</h2>
        <p className="text-sm text-on-surface-variant">Pesanan Anda sedang diproses secara otomatis. Cek status di riwayat transaksi.</p>

        <Link href="/profil" className="inline-flex px-6 py-3 rounded-full gradient-primary text-white font-semibold text-sm shadow-md hover:opacity-90 transition-all">
          Lihat Riwayat Transaksi
        </Link>
      </div>
    );
  }

  if (status === 'expired' || status === 'failed' || status === 'canceled') {
    const handleRecheckExpired = async () => {
      if (!orderId || verifying) return;
      setVerifying(true);
      setVerifyMsg('');
      try {
        const res = await fetch(`/api/orders/verify?orderId=${orderId}&manual=1`);
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.paid === true && data.payment_status === 'paid') {
          terminalRef.current = false;
          setStatus('success');
        } else {
          setVerifyMsg(data.error || (data.gatewayStatus ? `Status KiPay: ${data.gatewayStatus}` : 'Pembayaran belum terdeteksi di KiPay.'));
        }
      } catch {
        setVerifyMsg('Terjadi kesalahan jaringan. Coba lagi.');
      }
      setVerifying(false);
    };

    return (
      <div className="max-w-md mx-auto text-center py-12 animate-fade-in">
        <XCircle size={64} className="mx-auto mb-4 text-error" />
        <h2 className="text-xl font-bold text-on-surface font-[family-name:var(--font-heading)]">
          {status === 'expired' ? 'Waktu Habis' : status === 'canceled' ? 'Transaksi Dibatalkan' : 'Pembayaran Gagal'}
        </h2>
        <p className="text-sm text-on-surface-variant mt-2">
          {status === 'expired'
            ? 'Jika Anda sudah transfer atau pembayaran baru di-ACC, cek ulang status sebelum membuat pesanan baru.'
            : 'Silakan coba lagi atau hubungi kami jika butuh bantuan.'}
        </p>
        {status === 'expired' && orderId && (
          <div className="mt-5 space-y-2">
            <button
              type="button"
              onClick={handleRecheckExpired}
              disabled={verifying}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full border border-primary/40 text-primary text-xs font-semibold hover:bg-primary/5 transition-all disabled:opacity-50"
            >
              {verifying ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
              {verifying ? 'Memeriksa KiPay...' : 'Sudah Bayar / ACC? Cek Ulang'}
            </button>
            {verifyMsg && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                {verifyMsg}
              </p>
            )}
          </div>
        )}
        <Link href="/" className="inline-flex mt-6 px-6 py-3 rounded-full gradient-primary text-white font-semibold text-sm shadow-md hover:opacity-90 transition-all">
          Kembali ke Beranda
        </Link>
      </div>
    );
  }

  const hasQr = !!qrDataUrl || !!effectiveQrImage || qrisUrlIsImage;

  return (
    <div className="max-w-lg mx-auto space-y-6 animate-fade-in">
      {/* Timer */}
      <div className="bg-surface-container-high border border-outline-variant/30 rounded-xl p-6 flex flex-col items-center relative overflow-hidden shadow-sm">
        <div className="absolute inset-0 bg-primary-container/5 animate-pulse rounded-xl" />
        <h2 className="text-base font-bold text-on-surface mb-2 relative z-10 flex items-center gap-2 font-[family-name:var(--font-heading)]">
          <Timer size={20} className="text-primary" />
          Selesaikan Pembayaran Dalam
        </h2>
        <div className={`text-5xl font-extrabold tracking-tighter relative z-10 font-[family-name:var(--font-heading)] ${isLow ? 'text-error' : 'text-primary'}`}>
          {minutes}:{seconds < 10 ? '0' : ''}{seconds}
        </div>
      </div>

      {/* Test Mode Banner */}
      {testMode && (
        <div className="flex items-center gap-3 p-4 bg-amber-50 border border-amber-200 rounded-xl animate-fade-in">
          <FlaskConical size={20} className="text-amber-600 shrink-0" />
          <div>
            <p className="text-sm font-semibold text-amber-800">Mode Uji Aktif</p>
            <p className="text-xs text-amber-700">Pembayaran tidak memanggil KiPay. Gunakan tombol simulasi di bawah.</p>
          </div>
        </div>
      )}

      {/* QRIS */}
      <div className="bg-surface-container-lowest rounded-xl p-8 flex flex-col items-center shadow-soft border border-outline-variant/20">
        <div className="flex items-center justify-between w-full mb-6 pb-4 border-b border-outline-variant/30">
          <div className="flex items-center gap-2">
            <QrCode size={24} className="text-primary" />
            <span className="text-lg font-bold text-on-surface font-[family-name:var(--font-heading)]">QRIS</span>
          </div>
          <span className="text-xs font-semibold text-on-surface-variant bg-surface-container px-3 py-1 rounded-full">GPN</span>
        </div>

        <div className="bg-white p-4 rounded-lg border-2 border-primary-container/20 shadow-inner mb-6">
          {effectiveQrImage && !qrImgFailed ? (
            <img
              src={effectiveQrImage}
              alt="QRIS"
              className="w-64 h-64 object-contain"
              onError={() => setQrImgFailed(true)}
            />
          ) : qrDataUrl ? (
            <img src={qrDataUrl} alt="QRIS" className="w-64 h-64 object-contain" />
          ) : qrisUrlIsImage ? (
            <img src={qrisUrl!} alt="QRIS" className="w-64 h-64 object-contain" />
          ) : testMode ? (
            <div className="w-64 h-64 bg-surface-container-high rounded flex items-center justify-center">
              <div className="text-center">
                <FlaskConical size={48} className="text-amber-500 mx-auto mb-2" />
                <p className="text-xs text-on-surface-variant font-semibold">Mode Uji</p>
                <p className="text-[11px] text-on-surface-variant">Klik &quot;Simulasi Bayar&quot; di bawah</p>
              </div>
            </div>
          ) : qrLoading || (!orderId && !qrError) ? (
            <div className="w-64 h-64 bg-surface-container-high rounded flex items-center justify-center">
              <div className="text-center">
                <Loader2 size={40} className="text-primary animate-spin mx-auto mb-2" />
                <p className="text-xs text-on-surface-variant">Membuat QR Code...</p>
              </div>
            </div>
          ) : (
            <div className="w-64 h-64 bg-surface-container-high rounded flex items-center justify-center p-3">
              <div className="text-center">
                <QrCode size={64} className="text-primary/30 mx-auto mb-2" />
                <p className="text-xs text-on-surface-variant font-semibold">QR Code gagal dibuat.</p>
                {qrError && (
                  <p className="text-[11px] text-error mt-1 break-words">{qrError}</p>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="text-center w-full mb-6">
          <p className="text-xs text-on-surface-variant mb-1">Total Pembayaran</p>
          <p className="text-3xl font-bold text-primary font-[family-name:var(--font-heading)]">{formatRupiah(displayAmount)}</p>
          {displayAmount > amount && (
            <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-full inline-block px-3 py-0.5 mt-1.5 font-medium">
              Termasuk kode unik +{formatRupiah(displayAmount - amount)} (bayar sesuai nominal tepat)
            </p>
          )}
          <p className="text-xs text-on-surface-variant mt-1">{productName}</p>
        </div>

        {verifyMsg && (
          <div className="w-full flex items-center gap-2 p-3 bg-amber-50 border border-amber-200 rounded-xl mb-4 animate-fade-in">
            <AlertCircle size={16} className="text-amber-600 shrink-0" />
            <p className="text-xs text-amber-700">{verifyMsg}</p>
          </div>
        )}

        <div className="flex flex-col gap-3 w-full">
          {testMode && (
            <button
              onClick={handleSimulate}
              disabled={simulating || canceling}
              className="w-full py-3 px-6 rounded-full bg-amber-500 text-white font-semibold text-sm shadow-md hover:bg-amber-600 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {simulating ? <Loader2 size={16} className="animate-spin" /> : <FlaskConical size={16} />}
              {simulating ? 'Memproses...' : '🧪 Simulasi Pembayaran Berhasil (Mode Uji)'}
            </button>
          )}

          <div className="flex flex-col sm:flex-row gap-3">
            {hasQr && (
              <button
                onClick={handleDownloadQR}
                className="flex-1 py-3 px-6 rounded-full gradient-primary text-white font-semibold text-sm shadow-md hover:opacity-90 transition-all flex items-center justify-center gap-2"
              >
                <Download size={16} /> Simpan QR Code
              </button>
            )}
            <button
              onClick={handleVerify}
              disabled={verifying || canceling || cooldown > 0}
              className="flex-1 py-3 px-6 rounded-full border-2 border-pink-500 text-pink-500 font-semibold text-sm hover:bg-pink-500/10 transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {verifying ? (
                <><Loader2 size={16} className="animate-spin" /> Memeriksa...</>
              ) : cooldown > 0 ? (
                <><RefreshCw size={16} /> Tunggu {cooldown}s</>
              ) : (
                <><RefreshCw size={16} /> Verifikasi Pembayaran</>
              )}
            </button>
          </div>

          <button
            onClick={handleCancel}
            disabled={canceling || simulating}
            className="w-full py-3 px-6 rounded-full border-2 border-red-400 text-red-500 font-semibold text-sm hover:bg-red-50 transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {canceling ? <Loader2 size={16} className="animate-spin" /> : <Ban size={16} />}
            {canceling ? 'Membatalkan...' : 'Batal Transaksi'}
          </button>
        </div>
      </div>

      {/* Cara Bayar */}
      <div className="bg-surface-container-low rounded-xl border border-outline-variant/30 overflow-hidden">
        <div className="p-4 border-b border-outline-variant/30 bg-surface-variant/50">
          <h3 className="text-base font-bold text-on-surface flex items-center gap-2 font-[family-name:var(--font-heading)]">
            <HelpCircle size={18} className="text-primary" /> Cara Bayar
          </h3>
        </div>
        <div className="p-5 bg-surface-container-lowest">
          <ol className="list-decimal list-inside space-y-3 text-sm text-on-surface-variant">
            <li>Buka aplikasi e-wallet atau m-banking yang mendukung QRIS (GoPay, OVO, Dana, BCA mobile, dll).</li>
            <li>Pilih menu <strong>Scan QR</strong> atau <strong>Bayar</strong>.</li>
            <li>Scan QR code yang ditampilkan di atas, atau upload dari galeri jika sudah disimpan.</li>
            <li>Pastikan nama merchant adalah <strong>DAYA MART</strong> dan jumlah sesuai.</li>
            <li>Konfirmasi pembayaran di aplikasi Anda. Status akan terupdate otomatis.</li>
            <li>Jika status belum berubah, klik <strong>Verifikasi Pembayaran</strong> untuk mengecek manual.</li>
          </ol>
        </div>
      </div>
    </div>
  );
}
