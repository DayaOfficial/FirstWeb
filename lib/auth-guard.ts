import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import type { User } from '@supabase/supabase-js';

export interface VerifiedProfile {
  role: string;
  status: string;
  username?: string | null;
}

const rateLimitStore = new Map<string, { count: number; resetAt: number }>();

export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
): boolean {
  const now = Date.now();
  const entry = rateLimitStore.get(key);
  if (!entry || entry.resetAt <= now) {
    rateLimitStore.set(key, { count: 1, resetAt: now + windowMs });
    if (rateLimitStore.size > 5000) {
      for (const [k, v] of rateLimitStore.entries()) {
        if (v.resetAt <= now) rateLimitStore.delete(k);
      }
    }
    return true;
  }
  if (entry.count >= maxRequests) return false;
  entry.count += 1;
  return true;
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim() || 'unknown';
  return req.headers.get('x-real-ip')?.trim() || 'unknown';
}

export async function getVerifiedProfile(userId: string): Promise<VerifiedProfile | null> {
  const service = createServiceClient();
  const { data } = await service
    .from('profiles')
    .select('role, status, username')
    .eq('id', userId)
    .maybeSingle();
  return data;
}

export function isApprovedStatus(status: string | null | undefined): boolean {
  return status === 'active' || status === 'approved';
}

export async function requireUser(): Promise<
  { user: User; profile: VerifiedProfile | null; response?: never } |
  { user?: never; profile?: never; response: NextResponse }
> {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) {
    return { response: NextResponse.json({ error: 'Silakan login terlebih dahulu' }, { status: 401 }) };
  }

  const profile = await getVerifiedProfile(user.id);
  if (profile && profile.role !== 'owner' && !isApprovedStatus(profile.status)) {
    return { response: NextResponse.json({ error: 'Akun Anda belum aktif atau sedang dibekukan' }, { status: 403 }) };
  }

  return { user, profile };
}

export async function requireOwner(): Promise<
  { user: User; profile: VerifiedProfile; response?: never } |
  { user?: never; profile?: never; response: NextResponse }
> {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) {
    return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }

  const profile = await getVerifiedProfile(user.id);
  if (!profile || profile.role !== 'owner') {
    return { response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  }

  return { user, profile };
}

export async function isOwnerUser(userId: string): Promise<boolean> {
  const profile = await getVerifiedProfile(userId);
  return profile?.role === 'owner';
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isCronAuthorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const auth = req.headers.get('authorization') || '';
  return timingSafeStringEqual(auth, `Bearer ${secret}`);
}

const SAFE_IMAGE_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const SAFE_IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);

export function getSafeImageExtension(file: File): string | null {
  const mime = (file.type || '').toLowerCase().trim();
  if (!SAFE_IMAGE_MIME.has(mime)) return null;
  const rawExt = (file.name.split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!rawExt || !SAFE_IMAGE_EXT.has(rawExt)) {
    if (mime === 'image/jpeg') return 'jpg';
    if (mime === 'image/png') return 'png';
    if (mime === 'image/webp') return 'webp';
    if (mime === 'image/gif') return 'gif';
    return null;
  }
  return rawExt;
}

export function sanitizeLink(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}
