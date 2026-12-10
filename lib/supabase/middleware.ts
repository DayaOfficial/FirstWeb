import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

/**
 * Routes that never require user auth during normal operation.
 */
function isSkipRoute(pathname: string) {
  if (pathname.startsWith('/api/')) return true;
  if (pathname.startsWith('/bantuan')) return true;
  if (pathname.startsWith('/pending')) return true;
  return false;
}

/**
 * Endpoints that MUST stay reachable even when maintenance mode is active
 * (owner login/auth + payment/provider webhook callbacks).
 */
function isMaintenanceBypassApi(pathname: string) {
  return (
    pathname.startsWith('/api/auth/') ||
    pathname === '/api/payment/webhook' ||
    pathname === '/api/digiflazz/webhook' ||
    pathname === '/api/nokos/webhook'
  );
}

function isAuthPage(pathname: string) {
  return pathname.startsWith('/login') || pathname.startsWith('/register');
}

/**
 * Check whether maintenance_mode is currently enabled (ENV override or Supabase settings table).
 */
async function checkMaintenanceEnabled(
  supabaseUrl: string,
  serviceKey: string | undefined,
): Promise<boolean> {
  if (process.env.MAINTENANCE_MODE === 'true') return true;
  if (!serviceKey || !supabaseUrl) return false;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/settings?select=value&key=eq.maintenance_mode&limit=1`,
      {
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          Accept: 'application/json',
        },
        cache: 'no-store',
        signal: controller.signal,
      },
    );
    clearTimeout(timeoutId);
    if (!res.ok) return false;
    const rows = await res.json();
    return rows?.[0]?.value === 'true';
  } catch {
    clearTimeout(timeoutId);
    return false;
  }
}

/**
 * Resolve verified user role + status from Supabase profiles DB (never user_metadata).
 */
async function resolveUserProfile(
  userId: string,
  appRole: string | undefined,
  appStatus: string | undefined,
  supabaseUrl: string,
  serviceKey: string | undefined,
): Promise<{ role: string | undefined; status: string | undefined }> {
  let resolvedRole: string | undefined;
  let resolvedStatus: string | undefined;

  if (serviceKey && supabaseUrl) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2500);
    try {
      const res = await fetch(
        `${supabaseUrl}/rest/v1/profiles?select=status,role&id=eq.${userId}&limit=1`,
        {
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            Accept: 'application/json',
          },
          cache: 'no-store',
          signal: controller.signal,
        },
      );
      clearTimeout(timeoutId);
      if (res.ok) {
        const profiles = await res.json();
        const profile = profiles?.[0];
        if (profile) {
          resolvedRole = profile.role;
          resolvedStatus = profile.status;
        }
      }
    } catch {
      clearTimeout(timeoutId);
    }
  }

  return {
    role: resolvedRole || appRole,
    status: resolvedStatus || appStatus,
  };
}

/**
 * The actual session/auth + maintenance gate logic.
 */
async function doUpdateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const pathname = request.nextUrl.pathname;

  if (!supabaseUrl || !supabaseAnonKey) {
    return supabaseResponse;
  }

  // Always let auth & external webhook endpoints run cleanly
  if (isMaintenanceBypassApi(pathname)) {
    return supabaseResponse;
  }

  const maintenanceOn = await checkMaintenanceEnabled(supabaseUrl, serviceKey);

  // Normal mode fast-path for non-auth public/API routes
  if (!maintenanceOn && isSkipRoute(pathname)) {
    return supabaseResponse;
  }

  // Redirect /maintenance -> / when maintenance is off
  if (!maintenanceOn && pathname.startsWith('/maintenance')) {
    const url = request.nextUrl.clone();
    url.pathname = '/';
    return NextResponse.redirect(url);
  }

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options),
        );
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  let resolvedRole: string | undefined;
  let resolvedStatus: string | undefined;

  if (user) {
    const resolved = await resolveUserProfile(
      user.id,
      user.app_metadata?.role as string | undefined,
      user.app_metadata?.status as string | undefined,
      supabaseUrl,
      serviceKey,
    );
    resolvedRole = resolved.role;
    resolvedStatus = resolved.status;
  }

  // ═══ MAINTENANCE GATE: Blokir SEMUA halaman & API non-owner tanpa pengecualian ═══
  if (maintenanceOn && resolvedRole !== 'owner') {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json(
        { error: 'Website sedang dalam pemeliharaan (maintenance).' },
        { status: 503 },
      );
    }

    // Pengunjung belum login boleh melihat /maintenance atau /login (untuk login owner)
    if (!user && (pathname === '/maintenance' || pathname === '/login')) {
      return supabaseResponse;
    }

    // User login non-owner yang membuka /login (atau page mana pun) dikirim ke /maintenance
    if (pathname !== '/maintenance') {
      const url = request.nextUrl.clone();
      url.pathname = '/maintenance';
      url.search = '';
      return NextResponse.redirect(url);
    }

    return supabaseResponse;
  }

  // Jika maintenance ON dan sudah login sebagai owner yang mengunjungi /api/*: lanjutkan
  if (pathname.startsWith('/api/')) {
    return supabaseResponse;
  }

  // 1. Belum login + akses halaman proteksi → redirect ke login
  if (!user && !isAuthPage(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('redirect', pathname);
    return NextResponse.redirect(url);
  }

  // 2. Sudah login + masih di halaman login/register → ke beranda
  if (user && isAuthPage(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = '/';
    return NextResponse.redirect(url);
  }

  // 3. Cek status user & akses owner panel
  if (user && !pathname.startsWith('/pending') && !pathname.startsWith('/maintenance')) {
    if (pathname.startsWith('/panel')) {
      if (resolvedRole !== 'owner') {
        const url = request.nextUrl.clone();
        url.pathname = '/';
        return NextResponse.redirect(url);
      }
    }

    if (resolvedRole !== 'owner') {
      if (resolvedStatus !== 'active' && resolvedStatus !== 'approved') {
        const url = request.nextUrl.clone();
        url.pathname = resolvedStatus ? '/pending' : '/login';
        return NextResponse.redirect(url);
      }
    }
  }

  return supabaseResponse;
}

/**
 * Main entry — wraps doUpdateSession with a hard timeout.
 * Fail-closed on timeout for protected routes.
 */
export async function updateSession(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  try {
    const result = await Promise.race([
      doUpdateSession(request),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('middleware_timeout')), 4500),
      ),
    ]);
    return result;
  } catch (e) {
    console.error('[middleware] Global timeout — fail-closed:', e);
    if (isAuthPage(pathname) || pathname === '/maintenance' || isMaintenanceBypassApi(pathname)) {
      return NextResponse.next({ request });
    }
    if (pathname.startsWith('/api/')) {
      return NextResponse.json({ error: 'Layanan sibuk, coba lagi.' }, { status: 503 });
    }
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('redirect', pathname);
    return NextResponse.redirect(url);
  }
}
