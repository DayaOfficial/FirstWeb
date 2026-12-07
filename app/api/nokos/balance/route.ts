import { NextResponse } from 'next/server';
import { getBalance, SmsCodeError } from '@/lib/smscode';
import { requireOwner } from '@/lib/auth-guard';

/**
 * GET /api/nokos/balance
 * Cek saldo akun SMSCode.gg owner (khusus owner).
 */
export async function GET() {
  const auth = await requireOwner();
  if (auth.response) return auth.response;

  try {
    const data = await getBalance();
    return NextResponse.json({ ok: true, data });
  } catch (err) {
    if (err instanceof SmsCodeError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
