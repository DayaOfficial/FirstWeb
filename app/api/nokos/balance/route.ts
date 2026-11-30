import { NextResponse } from 'next/server';
import { getBalance, SmsCodeError } from '@/lib/smscode';

/**
 * GET /api/nokos/balance
 * Cek saldo akun SMSCode.gg owner.
 */
export async function GET() {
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
