/**
 * Service logo helper — maps SMSCode service codes/names to logo URLs.
 * Uses Google Favicon service with known domain mappings.
 */

const SERVICE_DOMAINS: Record<string, string> = {
  wa: 'whatsapp.com',
  whatsapp: 'whatsapp.com',
  tg: 'telegram.org',
  telegram: 'telegram.org',
  ig: 'instagram.com',
  instagram: 'instagram.com',
  fb: 'facebook.com',
  facebook: 'facebook.com',
  tw: 'twitter.com',
  twitter: 'twitter.com',
  x: 'x.com',
  go: 'google.com',
  google: 'google.com',
  ds: 'discord.com',
  discord: 'discord.com',
  tk: 'tiktok.com',
  tiktok: 'tiktok.com',
  sp: 'spotify.com',
  spotify: 'spotify.com',
  yt: 'youtube.com',
  youtube: 'youtube.com',
  sn: 'snapchat.com',
  snapchat: 'snapchat.com',
  ln: 'linkedin.com',
  linkedin: 'linkedin.com',
  ms: 'microsoft.com',
  microsoft: 'microsoft.com',
  ap: 'apple.com',
  apple: 'apple.com',
  am: 'amazon.com',
  amazon: 'amazon.com',
  nf: 'netflix.com',
  netflix: 'netflix.com',
  uber: 'uber.com',
  grab: 'grab.com',
  gojek: 'gojek.com',
  shopee: 'shopee.com',
  lazada: 'lazada.com',
  tokopedia: 'tokopedia.com',
  bukalapak: 'bukalapak.com',
  dana: 'dana.id',
  ovo: 'ovo.id',
  gopay: 'gopay.co.id',
  linkaja: 'linkaja.id',
  line: 'line.me',
  wechat: 'wechat.com',
  viber: 'viber.com',
  signal: 'signal.org',
  zoom: 'zoom.us',
  skype: 'skype.com',
  teams: 'teams.microsoft.com',
  slack: 'slack.com',
  pinterest: 'pinterest.com',
  reddit: 'reddit.com',
  tumblr: 'tumblr.com',
  twitch: 'twitch.tv',
  steam: 'store.steampowered.com',
  epic: 'epicgames.com',
  roblox: 'roblox.com',
  paypal: 'paypal.com',
  wise: 'wise.com',
  revolut: 'revolut.com',
  binance: 'binance.com',
  coinbase: 'coinbase.com',
  bybit: 'bybit.com',
  okx: 'okx.com',
  tinder: 'tinder.com',
  bumble: 'bumble.com',
  badoo: 'badoo.com',
  airbnb: 'airbnb.com',
  booking: 'booking.com',
  'booking.com': 'booking.com',
  agoda: 'agoda.com',
  trivago: 'trivago.com',
  ebay: 'ebay.com',
  aliexpress: 'aliexpress.com',
  wish: 'wish.com',
  flipkart: 'flipkart.com',
  mercari: 'mercari.com',
  olx: 'olx.com',
  deliveroo: 'deliveroo.com',
  doordash: 'doordash.com',
  grubhub: 'grubhub.com',
  bolt: 'bolt.eu',
  lyft: 'lyft.com',
  didi: 'didiglobal.com',
  yandex: 'yandex.com',
  kakao: 'kakaocorp.com',
  kakaotalk: 'kakaocorp.com',
  naver: 'naver.com',
  baidu: 'baidu.com',
  alipay: 'alipay.com',
  weibo: 'weibo.com',
  douyin: 'douyin.com',
  kuaishou: 'kuaishou.com',
  clubhouse: 'clubhouse.com',
  threads: 'threads.net',
  bluesky: 'bsky.app',
  mastodon: 'mastodon.social',
  notion: 'notion.so',
  figma: 'figma.com',
  canva: 'canva.com',
  dropbox: 'dropbox.com',
  icloud: 'icloud.com',
  outlook: 'outlook.com',
  yahoo: 'yahoo.com',
  mail: 'mail.com',
  proton: 'proton.me',
  protonmail: 'proton.me',
  github: 'github.com',
  gitlab: 'gitlab.com',
  chatgpt: 'chat.openai.com',
  openai: 'openai.com',
  claude: 'claude.ai',
  gemini: 'gemini.google.com',
  copilot: 'copilot.microsoft.com',
  nike: 'nike.com',
  adidas: 'adidas.com',
  zara: 'zara.com',
  ikea: 'ikea.com',
  walmart: 'walmart.com',
  target: 'target.com',
  costco: 'costco.com',
  '888casino': '888casino.com',
  betway: 'betway.com',
  bet365: 'bet365.com',
  azino: 'azino777.com',
  cupid: 'cupid.com',
  chamet: 'chamet.com',
  gameflip: 'gameflip.com',
  adda52: 'adda52.com',
  cloudbet: 'cloudbet.com',
  'dazn bet': 'daznbet.com',
  dunzo: 'dunzo.com',
  electroneum: 'electroneum.com',
  fiqsy: 'fiqsy.com',
  gabi: 'gabi.com',
  galaxywin: 'galaxywin.com',
  glowroad: 'glowroad.com',
  hopper: 'hopper.com',
};

/**
 * Get logo URL for a service. Returns Google Favicon URL or null for fallback.
 */
export function getServiceLogoUrl(code: string, name: string): string | null {
  const lowerCode = code.toLowerCase();
  const lowerName = name.toLowerCase().replace(/[^a-z0-9]/g, '');

  // Check direct code match
  if (SERVICE_DOMAINS[lowerCode]) {
    return `https://www.google.com/s2/favicons?domain=${SERVICE_DOMAINS[lowerCode]}&sz=32`;
  }

  // Check name match
  if (SERVICE_DOMAINS[lowerName]) {
    return `https://www.google.com/s2/favicons?domain=${SERVICE_DOMAINS[lowerName]}&sz=32`;
  }

  // Try partial name match (first word)
  const firstName = lowerName.split(/\s+/)[0];
  if (firstName && SERVICE_DOMAINS[firstName]) {
    return `https://www.google.com/s2/favicons?domain=${SERVICE_DOMAINS[firstName]}&sz=32`;
  }

  // Guess domain from name: "WhatsApp" → "whatsapp.com"
  const guessedDomain = `${lowerName}.com`;
  return `https://www.google.com/s2/favicons?domain=${guessedDomain}&sz=32`;
}

/**
 * Generate a deterministic color from a string (for fallback avatars).
 */
export function stringToColor(str: string): string {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  const hue = Math.abs(hash) % 360;
  return `hsl(${hue}, 60%, 45%)`;
}
