import { NextResponse } from 'next/server';

/**
 * POST /api/nokos/webhook
 * API Nokos sementara dinonaktifkan.
 */
export async function POST() {
  return NextResponse.json(
    {
      ok: false,
      code: 'SERVER_NOT_FOUND',
      error: 'Server webhook Nokos sementara tidak aktif.',
    },
    { status: 503 },
  );
}
