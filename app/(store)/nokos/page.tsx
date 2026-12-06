'use client';

import { useState, useEffect, useCallback, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ChevronRight,
  ShieldCheck,
  Search,
  Loader2,
  RefreshCw,
  AlertCircle,
  XCircle,
} from 'lucide-react';

export default function NokosPageWrapper() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-20">
          <Loader2 size={40} className="animate-spin text-primary" />
        </div>
      }
    >
      <NokosPage />
    </Suspense>
  );
}

function NokosPage() {
  const searchParams = useSearchParams();
  const resumeId = searchParams.get('resume');

  const [checkingServer, setCheckingServer] = useState(true);
  const [serverError, setServerError] = useState(
    'Tidak dapat menemukan server layanan Nokos. Koneksi ke server gagal.',
  );
  const [searchService, setSearchService] = useState('');
  const [searchCountry, setSearchCountry] = useState('');
  const [lastAttemptAt, setLastAttemptAt] = useState<string>('');

  const probeNokosServer = useCallback(async () => {
    setCheckingServer(true);
    try {
      const res = await fetch('/api/nokos/catalog?type=services', { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        setServerError(
          json?.error ||
            'Tidak dapat menemukan server Nokos. Layanan sementara tidak dapat dijangkau.',
        );
      }
    } catch {
      setServerError(
        'Tidak dapat menemukan server Nokos. Periksa koneksi atau coba beberapa saat lagi.',
      );
    } finally {
      setLastAttemptAt(
        new Date().toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
      );
      setCheckingServer(false);
    }
  }, []);

  useEffect(() => {
    try {
      sessionStorage.removeItem('daya_pending_nokos');
    } catch {
      /* ignore */
    }
    probeNokosServer();
  }, [probeNokosServer]);

  return (
    <div className="space-y-6 animate-fade-in">
      <nav className="flex items-center gap-2 text-sm text-on-surface-variant">
        <Link href="/" className="hover:text-primary transition-colors">
          Beranda
        </Link>
        <ChevronRight size={14} />
        <span className="text-primary font-semibold">Nokos</span>
      </nav>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl lg:text-2xl font-bold text-primary font-[family-name:var(--font-heading)] flex items-center gap-2">
            <ShieldCheck size={24} /> Nomor Kosong (Nokos)
          </h1>
          <p className="text-xs text-on-surface-variant mt-1">
            Nomor virtual untuk verifikasi OTP otomatis
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 self-start sm:self-auto px-3 py-1 rounded-full text-xs font-semibold bg-error/10 text-error border border-error/25">
          <XCircle size={13} />
          Server Tidak Ditemukan
        </span>
      </div>

      {resumeId && (
        <div className="rounded-xl border border-error/30 bg-error/5 p-4 flex items-start gap-3">
          <AlertCircle size={18} className="text-error shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <p className="font-bold text-error">
              Tidak dapat menemukan server untuk memuat pesanan
            </p>
            <p className="text-on-surface-variant">
              Status nomor virtual dan OTP tidak dapat diambil karena server Nokos sedang tidak dapat diakses.
            </p>
          </div>
        </div>
      )}

      {/* ── SERVER CONNECTION ERROR CARD ── */}
      <div className="rounded-2xl border border-error/30 bg-surface-container-lowest p-5 shadow-soft space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-error/10 text-error flex items-center justify-center shrink-0">
              {checkingServer ? (
                <Loader2 size={20} className="animate-spin" />
              ) : (
                <AlertCircle size={20} />
              )}
            </div>
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-on-surface">
                {checkingServer
                  ? 'Menghubungkan ke server Nokos...'
                  : 'Tidak dapat menemukan server'}
              </h2>
              <p className="text-xs text-on-surface-variant leading-relaxed">
                {checkingServer
                  ? 'Sedang memeriksa ketersediaan server dan daftar layanan...'
                  : serverError}
              </p>
              {!checkingServer && lastAttemptAt && (
                <p className="text-[11px] text-on-surface-variant/80 font-mono">
                  ERR_SERVER_NOT_FOUND · Terakhir diperiksa {lastAttemptAt}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={probeNokosServer}
            disabled={checkingServer}
            className="shrink-0 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full border border-primary/40 text-primary text-xs font-semibold hover:bg-primary/5 transition-all disabled:opacity-50"
          >
            {checkingServer ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <RefreshCw size={14} />
            )}
            {checkingServer ? 'Menghubungkan...' : 'Coba Hubungkan Ulang'}
          </button>
        </div>
      </div>

      {/* ── SERVICE SEARCH (FAILS TO FIND SERVICES) ── */}
      <section className="space-y-3">
        <div className="flex items-center gap-3">
          <h2 className="text-xs font-bold text-on-surface-variant uppercase tracking-wider">
            Service
          </h2>
          <div className="relative flex-1 max-w-xs">
            <Search
              size={14}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant"
            />
            <input
              type="text"
              placeholder="Cari service..."
              value={searchService}
              onChange={e => setSearchService(e.target.value)}
              className="w-full bg-surface-container-low border border-outline-variant rounded-full py-1.5 pl-8 pr-3 text-xs focus:outline-none focus:border-primary transition-all"
            />
          </div>
        </div>

        <div className="rounded-2xl border border-outline-variant/40 bg-surface-container-lowest p-8 text-center space-y-2">
          {checkingServer ? (
            <>
              <Loader2 size={28} className="mx-auto animate-spin text-primary" />
              <p className="text-xs text-on-surface-variant">Mencari daftar layanan...</p>
            </>
          ) : (
            <>
              <XCircle size={36} className="mx-auto text-error/80" />
              <p className="text-sm font-bold text-on-surface">
                Tidak bisa mencari layanan
              </p>
              <p className="text-xs text-on-surface-variant max-w-md mx-auto">
                {searchService.trim()
                  ? `Pencarian layanan "${searchService.trim()}" gagal karena tidak dapat menemukan server katalog.`
                  : 'Daftar layanan tidak dapat dimuat saat ini karena server penyedia sedang tidak dapat ditemukan.'}
              </p>
            </>
          )}
        </div>
      </section>

      {/* ── COUNTRY & OPERATOR (UNAVAILABLE) ── */}
      <section className="space-y-3 opacity-80">
        <div className="flex items-center gap-3">
          <h2 className="text-xs font-bold text-on-surface-variant uppercase tracking-wider">
            Negara &amp; Server Operator
          </h2>
          <div className="relative flex-1 max-w-xs">
            <Search
              size={14}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant"
            />
            <input
              type="text"
              placeholder="Cari negara..."
              value={searchCountry}
              onChange={e => setSearchCountry(e.target.value)}
              className="w-full bg-surface-container-low border border-outline-variant rounded-full py-1.5 pl-8 pr-3 text-xs focus:outline-none focus:border-primary transition-all"
            />
          </div>
        </div>

        <div className="rounded-2xl border border-outline-variant/40 bg-surface-container-lowest p-6 text-center space-y-1.5">
          <p className="text-xs font-semibold text-on-surface">
            Tidak dapat memuat negara dan harga server
          </p>
          <p className="text-[11px] text-on-surface-variant">
            {searchCountry.trim()
              ? `Tidak bisa mencari negara "${searchCountry.trim()}" — server tidak merespons.`
              : 'Koneksi ke server Nokos tidak tersedia. Silakan coba lagi nanti.'}
          </p>
        </div>
      </section>
    </div>
  );
}
