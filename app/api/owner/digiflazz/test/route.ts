import { NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-guard';
import { fetchDigiflazzBalance } from '@/lib/providers/digiflazz';

export const maxDuration = 30;
export const dynamic = 'force-dynamic';

/**
 * POST /api/owner/digiflazz/test
 * Test Digiflazz connection by checking balance (khusus owner).
 */
export async function POST() {
  const auth = await requireOwner();
  if (auth.response) return auth.response;

  try {
    const res = await fetchDigiflazzBalance({ includeOutboundIp: true });

    if (!res.configured) {
      return NextResponse.json({
        ok: false,
        error: res.error,
        outboundIp: res.outboundIp,
      }, { status: 400 });
    }

    if (!res.ok) {
      return NextResponse.json({
        ok: false,
        error: res.error || 'Digiflazz menolak permintaan',
        rc: res.rc,
        username: res.username,
        usernameSource: res.usernameSource,
        triedKeys: res.triedKeys,
        outboundIp: res.outboundIp,
        transport: res.transport,
        hint: res.hint,
        raw: res.raw,
      });
    }

    return NextResponse.json({
      ok: true,
      balance: res.balance,
      username: res.username,
      keyUsed: res.keyLabel,
      outboundIp: res.outboundIp,
      transport: res.transport,
      raw: res.raw,
    });
  } catch (err: unknown) {
    return NextResponse.json({
      ok: false,
      error: err instanceof Error ? err.message : 'Gagal menghubungi API Digiflazz',
    }, { status: 500 });
  }
}
