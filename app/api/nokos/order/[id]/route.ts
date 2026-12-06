import { NextResponse } from 'next/server';

/**
 * GET /api/nokos/order/[id]
 * API Nokos sementara dinonaktifkan.
 */
export async function GET() {
  return NextResponse.json(
    {
      ok: false,
      code: 'SERVER_NOT_FOUND',
      error: 'Tidak dapat terhubung ke server Nokos. Layanan sedang dinonaktifkan sementara.',
    },
    { status: 503 },
  );
}
