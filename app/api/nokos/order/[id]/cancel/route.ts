import { NextResponse } from 'next/server';

/**
 * POST /api/nokos/order/[id]/cancel
 * API Nokos sementara dinonaktifkan.
 */
export async function POST() {
  return NextResponse.json(
    {
      ok: false,
      code: 'SERVER_NOT_FOUND',
      error: 'Tidak dapat menemukan server Nokos.',
    },
    { status: 503 },
  );
}
