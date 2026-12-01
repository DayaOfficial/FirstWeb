import { createServiceClient } from '@/lib/supabase/server';
import { checkRateLimit, getClientIp } from '@/lib/auth-guard';
import { NextResponse } from 'next/server';

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    if (!checkRateLimit(`auth-lookup:${ip}`, 15, 5 * 60 * 1000)) {
      return NextResponse.json({ error: 'Terlalu banyak percobaan. Coba lagi nanti.' }, { status: 429 });
    }

    const { username } = await req.json();
    const clean = typeof username === 'string' ? username.trim() : '';
    if (!clean || !/^[a-zA-Z0-9_.-]{1,64}$/.test(clean)) {
      return NextResponse.json({ error: 'Username tidak valid' }, { status: 400 });
    }

    const supabase = createServiceClient();
    const { data: profile } = await supabase
      .from('profiles')
      .select('email')
      .eq('username', clean)
      .maybeSingle();

    if (!profile) {
      return NextResponse.json({ error: 'Username tidak ditemukan' }, { status: 404 });
    }

    return NextResponse.json({ email: profile.email });
  } catch {
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
