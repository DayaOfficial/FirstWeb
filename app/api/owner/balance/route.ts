import { createServiceClient } from '@/lib/supabase/server';
import { requireOwner } from '@/lib/auth-guard';
import { getDigiflazzBalance, getSprintPediaBalance } from '@/lib/providers/balance';
import { getBalance as getSmsCodeBalance } from '@/lib/smscode';
import { NextResponse } from 'next/server';

export const maxDuration = 30;
export const dynamic = 'force-dynamic';

type BalanceRow = {
  provider: 'digiflazz' | 'sprintpedia' | 'smscode';
  balance: number;
  currency: string;
  raw?: unknown;
  error?: string;
};

async function saveBalanceHistory(
  serviceSupabase: ReturnType<typeof createServiceClient>,
  row: BalanceRow,
) {
  try {
    await serviceSupabase.from('provider_balances').insert({
      provider: row.provider,
      balance: row.balance,
      currency: row.currency,
      raw_response: row.raw ?? null,
      error: row.error ?? null,
    });
  } catch (err) {
    console.warn('[api/owner/balance] Gagal simpan riwayat saldo:', err);
  }
}

export async function GET(req: Request) {
  const auth = await requireOwner();
  if (auth.response) return auth.response;

  try {
    const provider = new URL(req.url).searchParams.get('provider');
    const serviceSupabase = createServiceClient();
    const tasks: Promise<BalanceRow>[] = [];

    if (!provider || provider === 'digiflazz') {
      tasks.push(
        getDigiflazzBalance().catch((err: unknown): BalanceRow => ({
          provider: 'digiflazz',
          balance: 0,
          currency: 'IDR',
          error: err instanceof Error ? err.message : 'Gagal cek saldo Digiflazz',
        })),
      );
    }

    if (!provider || provider === 'sprintpedia') {
      tasks.push(
        getSprintPediaBalance().catch((err: unknown): BalanceRow => ({
          provider: 'sprintpedia',
          balance: 0,
          currency: 'IDR',
          error: err instanceof Error ? err.message : 'Gagal cek saldo SprintPedia',
        })),
      );
    }

    if (!provider || provider === 'smscode') {
      tasks.push(
        getSmsCodeBalance()
          .then((sms): BalanceRow => ({
            provider: 'smscode',
            balance: sms.balance,
            currency: sms.currency,
          }))
          .catch((err: unknown): BalanceRow => ({
            provider: 'smscode',
            balance: 0,
            currency: 'IDR',
            error: err instanceof Error ? err.message : 'Gagal koneksi',
          })),
      );
    }

    const results = await Promise.all(tasks);
    await Promise.all(results.map(r => saveBalanceHistory(serviceSupabase, r)));

    return NextResponse.json({ balances: results });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        balances: [],
        error: err instanceof Error ? err.message : 'Gagal mengambil saldo provider',
      },
      { status: 500 },
    );
  }
}
