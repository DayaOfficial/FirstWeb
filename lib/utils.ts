export function cn(...classes: (string | undefined | null | false)[]): string {
  return classes.filter(Boolean).join(' ');
}

export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatDate(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function formatShortDate(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function generateOrderCode(): string {
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
  const bytes = new Uint8Array(4);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 4; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const randomHex = Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  return `DM-${dateStr}-${randomHex}`;
}

export function formatWhatsAppDigits(wa: string): string {
  const digits = (wa || '087800001232').replace(/[^0-9]/g, '');
  if (!digits) return '6287800001232';
  return digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
}

export function buildWhatsAppUrl(wa: string, message?: string): string {
  const phone = formatWhatsAppDigits(wa);
  return message ? `https://wa.me/${phone}?text=${encodeURIComponent(message)}` : `https://wa.me/${phone}`;
}

export const MIN_TRANSACTION_AMOUNT = 1000;
export const MAX_TRANSACTION_AMOUNT = 100000000;
export const MIN_TRANSACTION_TEXT = 'Minimal transaksi pembayaran QRIS adalah Rp 1.000.';
export const MIN_TRANSACTION_ERROR = 'Transaksi di bawah Rp 1.000 tidak dapat diproses (minimal Rp 1.000).';
