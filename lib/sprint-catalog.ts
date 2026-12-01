import { getSprint, getSettings } from '@/lib/server-config';
import { sprintServices } from '@/lib/sprintpedia';
import { createServiceClient } from '@/lib/supabase/server';

const PLATFORM_KEYWORDS = [
  'instagram', 'tiktok', 'youtube', 'facebook', 'twitter',
  'telegram', 'spotify', 'threads', 'shopee', 'snackvideo',
  'linkedin', 'twitch', 'discord', 'pinterest', 'google',
  'whatsapp', 'website', 'roblox', 'soundcloud', 'twitterx',
  'snapchat', 'reddit', 'quora', 'wechat', 'line',
  'tumblr', 'vimeo', 'dailymotion', 'likee', 'kwai',
  'clubhouse', 'reverbnation', 'mixcloud', 'audiomack',
  'deezer', 'apple music', 'shazam', 'napster',
  'tokopedia', 'lazada', 'bukalapak', 'gmail',
];

function platformOf(name: string, category: string): string {
  const lower = `${name} ${category}`.toLowerCase();
  const found = PLATFORM_KEYWORDS.find(k => lower.includes(k));
  return found ? found.charAt(0).toUpperCase() + found.slice(1) : 'Lainnya';
}

export interface LiveSmmService {
  id: string;
  provider_code: string;
  name: string;
  brand: string;
  smm_category: string | null;
  service_type: string | null;
  description: string | null;
  min_qty: number;
  max_qty: number;
  price_sell: number;
  price_modal: number;
  is_refillable: boolean;
  refill_days: number;
  is_cancelable: boolean;
  avg_time: string | null;
  platform_icon_url: string | null;
  is_active: boolean;
}

let cachedServices: LiveSmmService[] = [];
let lastFetch = 0;
const CACHE_TTL = 2 * 60 * 1000;

export async function getLiveSmmServices(): Promise<{
  services: LiveSmmService[];
  fromCache: boolean;
  stale?: boolean;
  error?: string;
}> {
  const cfg = await getSprint();
  if (!cfg.apiKey || !cfg.secretKey) {
    return { services: [], fromCache: false, error: 'SprintPedia API belum dikonfigurasi.' };
  }

  const now = Date.now();
  if (cachedServices.length > 0 && now - lastFetch < CACHE_TTL) {
    return { services: cachedServices, fromCache: true };
  }

  let rawServices: any[] = [];
  try {
    const json = await sprintServices(cfg);
    rawServices = Array.isArray(json) ? json : Array.isArray(json.data) ? json.data : [];
  } catch (fetchErr) {
    console.error('[sprint-catalog] SprintPedia fetch error:', fetchErr);
    if (cachedServices.length > 0) {
      return { services: cachedServices, fromCache: true, stale: true };
    }
    return { services: [], fromCache: false, error: 'SprintPedia sedang maintenance.' };
  }

  if (rawServices.length === 0 && cachedServices.length > 0) {
    return { services: cachedServices, fromCache: true };
  }

  const settings = await getSettings(['sprint_markup_percent', 'sprint_markup_flat']);
  const markupPercentRaw = settings.sprint_markup_percent;
  const markupPercent =
    markupPercentRaw !== undefined && markupPercentRaw !== null && markupPercentRaw !== ''
      ? Number(markupPercentRaw)
      : 30;
  const markupFlat =
    settings.sprint_markup_flat !== undefined && settings.sprint_markup_flat !== null && settings.sprint_markup_flat !== ''
      ? Number(settings.sprint_markup_flat)
      : 0;

  const sb = createServiceClient();
  const { data: iconData } = await sb
    .from('products')
    .select('brand, platform_icon_url')
    .eq('module', 'sprintpedia')
    .not('platform_icon_url', 'is', null);

  const iconMap: Record<string, string> = {};
  if (iconData) {
    for (const row of iconData) {
      if (row.platform_icon_url && !iconMap[row.brand]) {
        iconMap[row.brand] = row.platform_icon_url;
      }
    }
  }

  const services: LiveSmmService[] = rawServices.map((s: any) => {
    const serviceId = String(s.service || s.id);
    const platform = platformOf(s.name ?? '', s.category ?? '');
    const basePrice = Number(s.rate || s.price);
    const sellPrice = Math.round(basePrice * (1 + markupPercent / 100)) + markupFlat;

    return {
      id: serviceId,
      provider_code: serviceId,
      name: s.name,
      brand: platform,
      smm_category: s.category || null,
      service_type: s.type || null,
      description: s.description || null,
      min_qty: Number(s.min) || 10,
      max_qty: Number(s.max) || 100000,
      price_sell: sellPrice,
      price_modal: basePrice,
      is_refillable: !!s.refill,
      refill_days: Number(s.refill_days || 0),
      is_cancelable: !!s.cancel,
      avg_time: s.avg_time || null,
      platform_icon_url: iconMap[platform] || null,
      is_active: true,
    };
  });

  cachedServices = services;
  lastFetch = now;

  return { services, fromCache: false };
}
