import { createServiceClient } from '@/lib/supabase/server';
import { checkRateLimit, getClientIp } from '@/lib/auth-guard';
import { NextResponse } from 'next/server';

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    if (!checkRateLimit(`register:${ip}`, 10, 15 * 60 * 1000)) {
      return NextResponse.json({ error: 'Terlalu banyak percobaan daftar. Coba lagi nanti.' }, { status: 429 });
    }

    const { username, email, password } = await req.json();

    // Validasi server-side
    if (!username || !email || !password) {
      return NextResponse.json({ error: 'Semua field wajib diisi.' }, { status: 400 });
    }

    const cleanUsername = String(username).trim();
    const cleanEmail = String(email).trim().toLowerCase();

    if (cleanUsername.length < 3 || cleanUsername.length > 32 || !/^[a-zA-Z0-9_]+$/.test(cleanUsername)) {
      return NextResponse.json({ error: 'Username 3-32 karakter (huruf, angka, underscore).' }, { status: 400 });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return NextResponse.json({ error: 'Format email tidak valid.' }, { status: 400 });
    }

    if (typeof password !== 'string' || password.length < 8) {
      return NextResponse.json({ error: 'Password minimal 8 karakter.' }, { status: 400 });
    }

    // Cek env
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      console.error('[register] SUPABASE_SERVICE_ROLE_KEY is not set!');
      return NextResponse.json({ error: 'Konfigurasi server belum lengkap.' }, { status: 500 });
    }

    const supabase = createServiceClient();

    // Cegah duplikat username (case-insensitive, escape _ wildcard PostgreSQL)
    const escapedPattern = cleanUsername.replace(/[%_\\]/g, '\\$&');
    const { data: existingUsers } = await supabase
      .from('profiles')
      .select('id, username')
      .ilike('username', escapedPattern)
      .limit(10);

    if (existingUsers?.some((u: any) => String(u.username || '').toLowerCase() === cleanUsername.toLowerCase())) {
      return NextResponse.json({ error: 'Username sudah digunakan. Pilih username lain.' }, { status: 409 });
    }

    // Buat user via admin API — simpan role/status di app_metadata (server-only)
    const { data: newUser, error: createError } = await supabase.auth.admin.createUser({
      email: cleanEmail,
      password,
      email_confirm: true,
      app_metadata: {
        role: 'user',
        status: 'pending',
      },
      user_metadata: {
        username: cleanUsername,
      },
    });

    if (createError) {
      console.error('[register] createUser error:', createError.message);
      if (createError.message.includes('already') || createError.message.includes('exists') || createError.message.includes('duplicate')) {
        return NextResponse.json({ error: 'Email sudah terdaftar. Silakan login.' }, { status: 409 });
      }
      return NextResponse.json({ error: 'Gagal mendaftar. Coba lagi nanti.' }, { status: 500 });
    }

    // Insert profil ke tabel profiles
    if (newUser?.user) {
      const { error: profileError } = await supabase.from('profiles').upsert({
        id: newUser.user.id,
        username: cleanUsername,
        email: cleanEmail,
        role: 'user',
        status: 'pending',
      }, { onConflict: 'id' });

      if (profileError) {
        console.error('[register] profile upsert error:', profileError.message);
      }

      // Kirim notifikasi ke owner — gunakan kolom yang ada di tabel
      const { error: notifError } = await supabase.from('notifications').insert({
        type: 'registration',
        title: `Registrasi Baru: ${cleanUsername}`,
        message: `User ${cleanUsername} (${cleanEmail}) mendaftar dan menunggu persetujuan.`,
        user_id: newUser.user.id,
        is_read: false,
        metadata: {
          username: cleanUsername,
          email: cleanEmail,
          action: 'registration',
        },
      });

      if (notifError) {
        console.error('[register] notification insert error:', notifError.message);
        // Coba insert tanpa kolom metadata (jika kolom tidak ada)
        const { error: notifError2 } = await supabase.from('notifications').insert({
          type: 'registration',
          title: `Registrasi Baru: ${username.trim()}`,
          message: `User ${username.trim()} (${email.trim().toLowerCase()}) mendaftar dan menunggu persetujuan.`,
          user_id: newUser.user.id,
          is_read: false,
        });
        if (notifError2) {
          console.error('[register] notification insert retry error:', notifError2.message);
        }
      }
    }

    return NextResponse.json({ success: true, message: 'Registrasi berhasil!' });
  } catch (err) {
    console.error('[register] unexpected error:', err);
    return NextResponse.json({ error: 'Terjadi kesalahan server.' }, { status: 500 });
  }
}
