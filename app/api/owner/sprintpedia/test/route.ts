import { NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-guard';
import { getSprint } from '@/lib/server-config';
import { sprintBalance } from '@/lib/sprintpedia';

/**
 * POST /api/owner/sprintpedia/test
 * Test SprintPedia connection — fetch balance to verify credentials (khusus owner).
 */
export async function POST() {
  const auth = await requireOwner();
  if (auth.response) return auth.response;

  const cfg = await getSprint();
  if (!cfg.apiKey || !cfg.secretKey) {
    return NextResponse.json(
      { error: 'API Key / Secret Key SprintPedia belum diisi. Simpan dulu di Koneksi & API.' },
      { status: 400 }
    );
  }

  try {
    const json = await sprintBalance(cfg);
    const balance = Number(json.data?.balance ?? json.balance ?? 0);
    return NextResponse.json({
      ok: true,
      balance,
      currency: 'IDR',
      message: `Terhubung! Saldo: Rp ${balance.toLocaleString('id-ID')}`,
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err.message || 'Gagal menghubungi SprintPedia' },
      { status: 400 }
    );
  }
}
