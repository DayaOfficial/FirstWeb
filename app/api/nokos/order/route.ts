import { NextResponse } from 'next/server';

/**
 * POST /api/nokos/order
 * API Nokos sementara dinonaktifkan.
 */
export async function POST() {
  return NextResponse.json(
    {
      ok: false,
      code: 'SERVER_NOT_FOUND',
      error: 'Tidak dapat menemukan server Nokos. Pemesanan nomor virtual sedang dinonaktifkan sementara.',
    },
    { status: 503 },
  );
}
