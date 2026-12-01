'use client';

import { MessageCircle, Info, AlertCircle } from 'lucide-react';
import { buildWhatsAppUrl, formatRupiah } from '@/lib/utils';

interface NokosSupportNoticeProps {
  variant: 'info' | 'failed' | 'canceled' | 'expired';
  ownerWa: string;
  orderCode?: string;
  orderId?: string;
  productName?: string;
  amount?: number;
  phoneNumber?: string;
  errorDetail?: string;
}

export default function NokosSupportNotice({
  variant,
  ownerWa,
  orderCode,
  orderId,
  productName,
  amount,
  phoneNumber,
  errorDetail,
}: NokosSupportNoticeProps) {
  const displayWa = ownerWa || '087800001232';

  if (variant === 'info') {
    const quickHelpMsg = 'Halo Admin/Owner, saya butuh bantuan terkait pembelian Nokos di DAYA MART.';
    return (
      <div className="bg-amber-50/80 border border-amber-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-900">
        <div className="flex items-start gap-2.5">
          <Info size={16} className="text-amber-600 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <strong>Info Pembayaran Nokos:</strong> Pembelian menggunakan sistem{' '}
            <strong>transfer / QRIS langsung (tidak pakai saldo akun)</strong>. Jika nomor{' '}
            <strong>gagal didapatkan (stok kosong)</strong> atau Anda{' '}
            <strong>membatalkan pesanan</strong>, silakan hubungi{' '}
            <strong>WhatsApp Owner ({displayWa})</strong> untuk proses{' '}
            <strong>refund</strong> atau <strong>dibantu pembeliannya</strong>.
          </p>
        </div>
        <a
          href={buildWhatsAppUrl(displayWa, quickHelpMsg)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-full bg-green-600 hover:bg-green-700 text-white font-semibold whitespace-nowrap shrink-0 transition-colors"
        >
          <MessageCircle size={13} />
          Chat Owner
        </a>
      </div>
    );
  }

  const reasonLabel =
    variant === 'failed'
      ? 'Gagal mendapatkan nomor (stok kosong / tidak tersedia)'
      : variant === 'expired'
      ? 'Pesanan Nokos kedaluwarsa sebelum OTP diterima'
      : 'Pesanan Nokos dibatalkan';

  const orderRef = orderCode || orderId || '-';
  const waMessage = [
    'Halo Kak, saya ingin mengajukan refund / bantuan pembelian Nokos:',
    `📦 Produk: ${productName || 'Nokos'}`,
    `🆔 Kode Order: ${orderRef}`,
    amount && amount > 0 ? `💰 Nominal: ${formatRupiah(amount)}` : null,
    phoneNumber ? `📱 Nomor Sebelumnya: ${phoneNumber}` : null,
    `❗ Keterangan: ${reasonLabel}${errorDetail ? ` (${errorDetail})` : ''}`,
    '',
    'Karena pembayaran langsung tanpa saldo web, mohon bantuannya untuk refund atau dibantu pembelian nomornya. Terima kasih 🙏',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  const isErrorTone = variant === 'failed';

  return (
    <div
      className={`rounded-xl border p-4 text-left space-y-3 ${
        isErrorTone
          ? 'bg-error/5 border-error/30'
          : 'bg-amber-50/80 border-amber-200'
      }`}
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle
          size={18}
          className={`shrink-0 mt-0.5 ${isErrorTone ? 'text-error' : 'text-amber-600'}`}
        />
        <div className="space-y-1.5 text-xs">
          <p className={`font-bold ${isErrorTone ? 'text-error' : 'text-amber-900'}`}>
            {variant === 'failed'
              ? 'Nomor Gagal Didapatkan — Hubungi Owner untuk Refund / Bantuan'
              : variant === 'expired'
              ? 'Pesanan Kedaluwarsa — Hubungi Owner untuk Refund / Bantuan'
              : 'Pesanan Dibatalkan — Hubungi Owner untuk Refund / Bantuan'}
          </p>
          {errorDetail && (
            <p className="text-on-surface-variant bg-surface-container-lowest/80 border border-outline-variant/20 rounded-lg px-2.5 py-1.5">
              Detail: {errorDetail}
            </p>
          )}
          <p className="text-on-surface-variant leading-relaxed">
            Pembelian Nokos menggunakan sistem{' '}
            <strong className="text-on-surface">transfer / bayar langsung (tidak pakai saldo akun)</strong>,
            sehingga dana tidak masuk ke saldo web secara otomatis. Silakan hubungi{' '}
            <strong className="text-on-surface">WhatsApp Owner ({displayWa})</strong> untuk{' '}
            <strong className="text-on-surface">proses refund dana</strong> atau{' '}
            <strong className="text-on-surface">dibantu pembelian ulang / carikan nomor</strong>.
          </p>
          {orderRef !== '-' && (
            <p className="text-[11px] text-on-surface-variant">
              Kode Order: <span className="font-mono font-semibold text-on-surface">{orderRef}</span>
            </p>
          )}
        </div>
      </div>

      <a
        href={buildWhatsAppUrl(displayWa, waMessage)}
        target="_blank"
        rel="noopener noreferrer"
        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-green-600 hover:bg-green-700 text-white text-xs font-semibold shadow-sm transition-colors"
      >
        <MessageCircle size={15} />
        Hubungi WhatsApp Owner ({displayWa})
      </a>
    </div>
  );
}
