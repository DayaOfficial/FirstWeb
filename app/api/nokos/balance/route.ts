import { NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth-guard';

/**
 * GET /api/nokos/balance
 * API Nokos sementara dinonaktifkan.
 */
export async function GET() {
  const auth = await requireOwner();
  if (auth.response) return auth.response;

  return NextResponse.json(
    {
      ok: false,
      code: 'SERVER_NOT_FOUND',
      error: 'Tidak dapat menemukan server SMSCode. API Nokos sedang dinonaktifkan.',
    },
    { status: 503 },
  );
}
