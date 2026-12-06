import { NextResponse } from 'next/server';

/**
 * GET /api/nokos/catalog
 * API Nokos sementara dinonaktifkan.
 */
export async function GET() {
  return NextResponse.json(
    {
      ok: false,
      code: 'SERVER_NOT_FOUND',
      error: 'Tidak dapat menemukan server layanan Nokos. Tidak bisa mencari atau memuat layanan saat ini.',
    },
    { status: 503 },
  );
}
