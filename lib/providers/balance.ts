import { getSprint } from '@/lib/server-config';
import { fetchDigiflazzBalance } from '@/lib/providers/digiflazz';
import { sprintBalance } from '@/lib/sprintpedia';

/**
 * Cek saldo deposit Digiflazz
 * Reads credentials from Supabase settings (fallback: process.env)
 */
export async function getDigiflazzBalance() {
  const res = await fetchDigiflazzBalance();

  if (!res.ok) {
    return {
      provider: 'digiflazz' as const,
      balance: 0,
      currency: 'IDR',
      error: res.hint ? `${res.error} — ${res.hint}` : (res.error || 'Gagal cek saldo Digiflazz'),
      raw: res.raw,
    };
  }

  return {
    provider: 'digiflazz' as const,
    balance: res.balance,
    currency: 'IDR',
    raw: res.raw,
  };
}

/**
 * Cek saldo SprintPedia via POST /api/profile
 * Returns balance in IDR.
 */
export async function getSprintPediaBalance() {
  const cfg = await getSprint();

  if (!cfg.apiKey || !cfg.secretKey) {
    return {
      provider: 'sprintpedia' as const,
      balance: 0,
      currency: 'IDR',
      error: 'API Key / Secret Key SprintPedia belum diisi. Simpan di halaman Koneksi & API.',
    };
  }

  try {
    const json = await sprintBalance(cfg);
    return {
      provider: 'sprintpedia' as const,
      balance: Number(json.data?.balance ?? json.balance ?? 0),
      currency: 'IDR',
      raw: json,
    };
  } catch (err: any) {
    return {
      provider: 'sprintpedia' as const,
      balance: 0,
      currency: 'IDR',
      error: err.message || 'Gagal menghubungi API SprintPedia',
    };
  }
}

