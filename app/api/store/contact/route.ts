import { NextResponse } from 'next/server';
import { getSettings } from '@/lib/server-config';

/**
 * GET /api/store/contact
 * Public endpoint — returns owner WA number, store name, and maintenance flag.
 */
export async function GET() {
  const m = await getSettings(['owner_wa', 'store_name', 'maintenance_mode']);
  return NextResponse.json({
    owner_wa: m.owner_wa || '',
    store_name: m.store_name || 'DAYA MART',
    maintenance_mode: process.env.MAINTENANCE_MODE === 'true' || m.maintenance_mode === 'true',
  });
}
