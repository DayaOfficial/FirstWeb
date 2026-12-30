'use client';

import { useState, useEffect } from 'react';
import { Link2, CheckCircle2, AlertCircle, Settings, X, Save, Eye, EyeOff, Loader2, Upload, Zap, Search } from 'lucide-react';

interface ProviderConfig {
  [key: string]: string;
}

interface ProviderDef {
  id: string;
  name: string;
  desc: string;
  badge: string;
  bgColor: string;
  textColor: string;
  // Map from field key to settings table key
  settingsMap: Record<string, string>;
  fields: { key: string; label: string; type: 'text' | 'password'; placeholder: string; helper?: string }[];
}

const PROVIDERS: ProviderDef[] = [
  {
    id: 'digiflazz',
    name: 'Digiflazz',
    desc: 'Pulsa, Data, Token, Voucher',
    badge: 'DF',
    bgColor: 'bg-blue-100',
    textColor: 'text-blue-600',
    settingsMap: {
      username: 'digiflazz_username',
      apiKey: 'digiflazz_api_key',
      prodKey: 'digiflazz_prod_key',
      proxyUrl: 'digiflazz_proxy_url',
      proxySecret: 'digiflazz_proxy_secret',
      nomorTujuan: 'digiflazz_nomor_tujuan',
      kodeProduk: 'digiflazz_kode_produk',
    },
    fields: [
      { key: 'username', label: 'Username API', type: 'text', placeholder: 'Masukkan username API Digiflazz', helper: 'Username API dari Dashboard Digiflazz → Atur Koneksi → API (bukan email / nama toko)' },
      { key: 'apiKey', label: 'API Key (Development)', type: 'password', placeholder: 'dev-xxxxxxxx-xxxx-xxxx-xxxx', helper: 'Opsional: untuk mode testing / cadangan' },
      { key: 'prodKey', label: 'API Key (Production)', type: 'password', placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx', helper: 'Kunci utama Digiflazz untuk cek saldo, sync produk & transaksi live' },
      { key: 'proxyUrl', label: 'Proxy URL (Opsional)', type: 'text', placeholder: 'https://domainanda.com/proxy.php', helper: 'Isi URL proxy (mis. PHP cPanel / Node VPS), kosongkan untuk ENV server, atau "off" untuk bypass' },
      { key: 'proxySecret', label: 'Proxy Secret (Opsional)', type: 'password', placeholder: 'Bearer secret proxy', helper: 'Kosongkan untuk pakai ENV DIGIFLAZZ_PROXY_SECRET' },
      { key: 'nomorTujuan', label: 'Nomor Tujuan (Testing)', type: 'text', placeholder: '08xxxxxxxxxx', helper: 'Nomor HP untuk testing transaksi' },
      { key: 'kodeProduk', label: 'Kode Produk (Testing)', type: 'text', placeholder: 'xld10', helper: 'Kode SKU produk untuk testing' },
    ],
  },
  {
    id: 'sprintpedia',
    name: 'SprintPedia',
    desc: 'SMM Panel Services',
    badge: 'SP',
    bgColor: 'bg-emerald-100',
    textColor: 'text-emerald-600',
    settingsMap: {
      apiKey: 'sprintpedia_api_key',
      secretKey: 'sprintpedia_secret_key',
    },
    fields: [
      { key: 'apiKey', label: 'API Key', type: 'password', placeholder: 'Masukkan API Key SprintPedia' },
      { key: 'secretKey', label: 'Secret Key', type: 'password', placeholder: 'Masukkan Secret Key SprintPedia' },
    ],
  },
  {
    id: 'kipay',
    name: 'KiPay (QRIS)',
    desc: 'Payment Gateway',
    badge: 'KP',
    bgColor: 'bg-amber-100',
    textColor: 'text-amber-600',
    settingsMap: {
      apiKey: 'kipay_api_key',
      webhookSecret: 'kipay_webhook_secret',
    },
    fields: [
      { key: 'apiKey', label: 'Project API Key', type: 'password', placeholder: 'apg_xxxxxxxxxxxx', helper: 'API Key project dari dashboard KiPay (Production / Sandbox)' },
      { key: 'webhookSecret', label: 'Webhook Secret', type: 'password', placeholder: 'whsec_xxxxxxxxxxxxxxxx', helper: 'Secret webhook project dari dashboard KiPay untuk verifikasi X-Webhook-Signature' },
    ],
  },
  {
    id: 'smscode',
    name: 'SMSCode.gg',
    desc: 'Nomor Virtual (Nokos)',
    badge: 'SC',
    bgColor: 'bg-purple-100',
    textColor: 'text-purple-600',
    settingsMap: {
      token: 'smscode_token',
      webhookSecret: 'smscode_webhook_secret',
    },
    fields: [
      { key: 'token', label: 'API Token', type: 'password', placeholder: 'Bearer token dari dashboard SMSCode.gg', helper: 'Dapatkan di smscode.gg → Account Settings' },
      { key: 'webhookSecret', label: 'Webhook Secret', type: 'password', placeholder: 'Secret dari SMSCode dashboard → Webhook' },
    ],
  },
];

export default function OwnerApiPage() {
  const [editing, setEditing] = useState<string | null>(null);
  const [showKeys, setShowKeys] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [migrating, setMigrating] = useState(false);
  const [migrateMsg, setMigrateMsg] = useState('');
  const [testResult, setTestResult] = useState<{ provider: string; msg: string; ok: boolean } | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [rawLoading, setRawLoading] = useState(false);
  const [rawDiag, setRawDiag] = useState<{
    ok: boolean;
    error?: string;
    username?: string;
    prepaid_count?: number;
    prepaid_active_count?: number;
    pasca_count?: number;
    pasca_active_count?: number;
    db_digiflazz_count?: number;
    db_error?: string | null;
    prepaid_error?: string | null;
    pasca_error?: string | null;
    mapped_categories?: Record<string, number>;
    prepaid_categories?: Record<string, number>;
    transport?: { via: string; proxyHost?: string; proxyError?: string } | null;
  } | null>(null);
  const [configs, setConfigs] = useState<Record<string, ProviderConfig>>({
    digiflazz: { username: '', apiKey: '', prodKey: '', proxyUrl: '', proxySecret: '', nomorTujuan: '', kodeProduk: '' },
    sprintpedia: { apiKey: '', secretKey: '' },
    kipay: { apiKey: '', webhookSecret: '' },
    smscode: { token: '', webhookSecret: '' },
  });

  const parseTestResponse = async (res: Response): Promise<{ ok: boolean; data: any; errMsg?: string }> => {
    const text = await res.text();
    try {
      const data = text ? JSON.parse(text) : {};
      return { ok: true, data };
    } catch {
      const preview = text.trim().slice(0, 140);
      return {
        ok: false,
        data: null,
        errMsg: `HTTP ${res.status}${preview ? `: ${preview}` : ' (respons bukan JSON / kemungkinan timeout server)'}`,
      };
    }
  };

  // Test Digiflazz connection
  const handleTestDigiflazz = async () => {
    setTesting('digiflazz');
    setTestResult(null);
    try {
      const res = await fetch('/api/owner/digiflazz/test', { method: 'POST' });
      const parsed = await parseTestResponse(res);
      if (!parsed.ok) {
        setTestResult({ provider: 'digiflazz', msg: `❌ ${parsed.errMsg}`, ok: false });
      } else if (parsed.data.ok) {
        const keyInfo = parsed.data.keyUsed ? `${parsed.data.keyUsed}` : '';
        const t = parsed.data.transport;
        const viaInfo = t ? (t.via === 'proxy' ? `via Proxy: ${t.proxyHost}` : 'via Direct') : '';
        const ipInfo = parsed.data.outboundIp ? `IP keluar: ${parsed.data.outboundIp}` : '';
        const metaStr = [keyInfo, viaInfo, ipInfo].filter(Boolean).join(', ');
        setTestResult({
          provider: 'digiflazz',
          msg: `✅ Terhubung${metaStr ? ` (${metaStr})` : ''}! Saldo: Rp ${Number(parsed.data.balance).toLocaleString('id-ID')}`,
          ok: true,
        });
      } else {
        const extra = parsed.data.hint ? `\n${parsed.data.hint}` : '';
        setTestResult({ provider: 'digiflazz', msg: `❌ ${parsed.data.error || `HTTP ${res.status}`}${extra}`, ok: false });
      }
    } catch (err: unknown) {
      setTestResult({ provider: 'digiflazz', msg: `❌ Kesalahan jaringan${err instanceof Error ? `: ${err.message}` : ''}`, ok: false });
    }
    setTesting(null);
  };

  // Raw catalog diagnostic for Digiflazz
  const handleCheckDigiflazzRaw = async () => {
    setRawLoading(true);
    setRawDiag(null);
    try {
      const res = await fetch('/api/owner/digiflazz/raw');
      const parsed = await parseTestResponse(res);
      if (!parsed.ok) {
        setRawDiag({ ok: false, error: parsed.errMsg });
      } else if (!res.ok) {
        setRawDiag({ ok: false, error: parsed.data?.error || `HTTP ${res.status}` });
      } else {
        setRawDiag({ ok: true, ...parsed.data });
      }
    } catch (err: unknown) {
      setRawDiag({ ok: false, error: err instanceof Error ? err.message : 'Kesalahan jaringan' });
    }
    setRawLoading(false);
  };

  // Test SprintPedia connection
  const handleTestSprintPedia = async () => {
    setTesting('sprintpedia');
    setTestResult(null);
    try {
      const res = await fetch('/api/owner/sprintpedia/test', { method: 'POST' });
      const parsed = await parseTestResponse(res);
      if (!parsed.ok) {
        setTestResult({ provider: 'sprintpedia', msg: `❌ ${parsed.errMsg}`, ok: false });
      } else if (parsed.data.ok) {
        setTestResult({ provider: 'sprintpedia', msg: `✅ Terhubung! Saldo: Rp ${Number(parsed.data.balance).toLocaleString('id-ID')}`, ok: true });
      } else {
        setTestResult({ provider: 'sprintpedia', msg: `❌ ${parsed.data.error || `HTTP ${res.status}`}`, ok: false });
      }
    } catch (err: unknown) {
      setTestResult({ provider: 'sprintpedia', msg: `❌ Kesalahan jaringan${err instanceof Error ? `: ${err.message}` : ''}`, ok: false });
    }
    setTesting(null);
  };

  // Test KiPay connection
  const handleTestKiPay = async () => {
    setTesting('kipay');
    setTestResult(null);
    try {
      const res = await fetch('/api/debug/kipay');
      const parsed = await parseTestResponse(res);
      if (!parsed.ok) {
        setTestResult({ provider: 'kipay', msg: `❌ ${parsed.errMsg}`, ok: false });
      } else if (parsed.data.testCreate?.ok) {
        setTestResult({
          provider: 'kipay',
          msg: `✅ Terhubung (${parsed.data.testCreate.mode || 'ok'})! Test QRIS berhasil (trx: ${parsed.data.testCreate.trxId})`,
          ok: true,
        });
      } else {
        setTestResult({ provider: 'kipay', msg: `❌ ${parsed.data.testCreate?.error || parsed.data.error || `HTTP ${res.status}`}`, ok: false });
      }
    } catch (err: unknown) {
      setTestResult({ provider: 'kipay', msg: `❌ Kesalahan jaringan${err instanceof Error ? `: ${err.message}` : ''}`, ok: false });
    }
    setTesting(null);
  };

  // Test SMSCode connection
  const handleTestSmscode = async () => {
    setTesting('smscode');
    setTestResult(null);
    try {
      const res = await fetch('/api/nokos/balance');
      const parsed = await parseTestResponse(res);
      if (!parsed.ok) {
        setTestResult({ provider: 'smscode', msg: `❌ ${parsed.errMsg}`, ok: false });
      } else if (parsed.data.ok) {
        setTestResult({ provider: 'smscode', msg: `✅ Terhubung! Saldo: Rp ${Number(parsed.data.data.balance).toLocaleString('id-ID')}`, ok: true });
      } else {
        setTestResult({ provider: 'smscode', msg: `❌ ${parsed.data.error || `HTTP ${res.status}`}`, ok: false });
      }
    } catch (err: unknown) {
      setTestResult({ provider: 'smscode', msg: `❌ Kesalahan jaringan${err instanceof Error ? `: ${err.message}` : ''}`, ok: false });
    }
    setTesting(null);
  };

  // Load saved configs from Supabase settings table
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/owner/settings');
        if (!res.ok) {
          const errData = await res.json().catch(() => null);
          console.error('[API Config] load error:', errData?.error || res.status);
        }
        if (res.ok) {
          const settings: Record<string, string> = await res.json();

          // Map settings keys back to provider fields
          const newConfigs: Record<string, ProviderConfig> = { ...configs };
          PROVIDERS.forEach(p => {
            const providerConfig: ProviderConfig = { ...newConfigs[p.id] };
            Object.entries(p.settingsMap).forEach(([fieldKey, settingsKey]) => {
              if (settings[settingsKey]) {
                providerConfig[fieldKey] = settings[settingsKey];
              }
            });
            newConfigs[p.id] = providerConfig;
          });

          setConfigs(newConfigs);
        }
      } catch (err) {
        console.error('[API Config] load settings error:', err);
      } finally {
        setLoadingSettings(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Check if there's old localStorage data to migrate
  const hasLocalStorageData = () => {
    if (typeof window === 'undefined') return false;
    return PROVIDERS.some(p => localStorage.getItem(`daya_api_${p.id}`));
  };

  // Migrate localStorage → Supabase
  const handleMigrate = async () => {
    setMigrating(true);
    setMigrateMsg('');
    try {
      const settingsToMigrate: Record<string, string> = {};

      PROVIDERS.forEach(p => {
        const stored = localStorage.getItem(`daya_api_${p.id}`);
        if (stored) {
          try {
            const parsed = JSON.parse(stored);
            Object.entries(p.settingsMap).forEach(([fieldKey, settingsKey]) => {
              if (parsed[fieldKey]) {
                settingsToMigrate[settingsKey] = parsed[fieldKey];
              }
            });
          } catch { /* ignore */ }
        }
      });

      if (Object.keys(settingsToMigrate).length === 0) {
        setMigrateMsg('Tidak ada data lokal untuk dimigrasikan.');
        setMigrating(false);
        return;
      }

      const res = await fetch('/api/owner/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settingsToMigrate),
      });

      if (res.ok) {
        // Hapus localStorage setelah berhasil
        PROVIDERS.forEach(p => localStorage.removeItem(`daya_api_${p.id}`));
        setMigrateMsg(`✅ Migrasi berhasil! ${Object.keys(settingsToMigrate).length} pengaturan dipindahkan ke Supabase.`);
        // Reload configs
        window.location.reload();
      } else {
        setMigrateMsg('❌ Gagal migrasi. Coba lagi.');
      }
    } catch {
      setMigrateMsg('❌ Terjadi kesalahan jaringan.');
    }
    setMigrating(false);
  };

  const maskKey = (key: string) => {
    if (!key) return '-';
    if (key.length <= 8) return '••••••••';
    return key.substring(0, 6) + '••••••';
  };

  const isConnected = (providerId: string) => {
    const c = configs[providerId];
    if (!c) return false;
    if (providerId === 'smscode') return !!(c.token && c.token.trim().length > 0);
    if (providerId === 'digiflazz') return !!((c.apiKey?.trim()) || (c.prodKey?.trim()));
    return !!(c.apiKey && c.apiKey.trim().length > 0);
  };

  const updateField = (providerId: string, fieldKey: string, value: string) => {
    setConfigs(prev => ({
      ...prev,
      [providerId]: { ...prev[providerId], [fieldKey]: value },
    }));
  };

  // Save to Supabase (not localStorage)
  const handleSave = async (providerId: string) => {
    setSaving(true);
    try {
      const provider = PROVIDERS.find(p => p.id === providerId)!;
      const settingsToSave: Record<string, string> = {};
      const trimmedConfig: ProviderConfig = { ...configs[providerId] };

      Object.entries(provider.settingsMap).forEach(([fieldKey, settingsKey]) => {
        const cleanVal = (configs[providerId][fieldKey] || '').trim();
        settingsToSave[settingsKey] = cleanVal;
        trimmedConfig[fieldKey] = cleanVal;
      });

      const res = await fetch('/api/owner/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settingsToSave),
      });

      if (res.ok) {
        setConfigs(prev => ({ ...prev, [providerId]: trimmedConfig }));
        setSaved(providerId);
        setEditing(null);
        setTimeout(() => setSaved(null), 2000);
      } else {
        const errData = await res.json().catch(() => null);
        const msg = errData?.error || `HTTP ${res.status}`;
        alert('Gagal menyimpan: ' + msg);
        console.error('[API Config] save error:', msg);
      }
    } catch (err: any) {
      alert('Gagal menyimpan: Kesalahan jaringan');
      console.error('[API Config] save error:', err);
    }
    setSaving(false);
  };

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl lg:text-3xl font-bold text-on-surface tracking-tight font-[family-name:var(--font-heading)] flex items-center gap-3">
          <Link2 size={28} className="text-primary" />
          Koneksi API
        </h2>
        <p className="text-sm text-on-surface-variant mt-1">Kelola koneksi ke provider layanan digital. Semua konfigurasi tersimpan di cloud (Supabase) — sinkron di semua perangkat.</p>
      </div>

      {/* Migrasi Banner */}
      {!loadingSettings && hasLocalStorageData() && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-3 animate-fade-in">
          <div className="flex items-start gap-3">
            <Upload size={20} className="text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-amber-800">Data Lokal Terdeteksi</p>
              <p className="text-xs text-amber-700 mt-0.5">
                Anda memiliki konfigurasi API yang tersimpan secara lokal di perangkat ini. Migrasi ke Supabase agar sinkron di semua perangkat.
              </p>
            </div>
          </div>
          <button onClick={handleMigrate} disabled={migrating}
            className="w-full py-2.5 rounded-lg bg-amber-600 text-white text-sm font-semibold hover:bg-amber-700 transition-colors flex items-center justify-center gap-2 disabled:opacity-50">
            {migrating ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
            {migrating ? 'Memproses...' : 'Migrasi Data Lokal ke Supabase'}
          </button>
          {migrateMsg && (
            <p className={`text-xs ${migrateMsg.startsWith('✅') ? 'text-green-700' : 'text-red-700'}`}>{migrateMsg}</p>
          )}
        </div>
      )}

      {loadingSettings ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 size={32} className="animate-spin text-primary" />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {PROVIDERS.map((p) => {
            const config = configs[p.id] || {};
            const connected = isConnected(p.id);

            return (
              <div key={p.id} className="bg-surface-container-lowest rounded-xl p-6 shadow-soft border border-outline-variant/20">
                {/* Header */}
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-3">
                    <div className={`w-10 h-10 rounded-lg ${p.bgColor} ${p.textColor} flex items-center justify-center font-bold text-sm`}>
                      {p.badge}
                    </div>
                    <div>
                      <h3 className="font-bold text-sm text-on-surface">{p.name}</h3>
                      <p className="text-xs text-on-surface-variant">{p.desc}</p>
                    </div>
                  </div>
                  {saved === p.id ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-green-50 text-green-700 rounded-full text-[11px] font-semibold border border-green-200 animate-fade-in">
                      <CheckCircle2 size={12} /> Tersimpan!
                    </span>
                  ) : connected ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-green-50 text-green-700 rounded-full text-[11px] font-semibold border border-green-200">
                      <CheckCircle2 size={12} /> Terhubung
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-50 text-amber-700 rounded-full text-[11px] font-semibold border border-amber-200">
                      <AlertCircle size={12} /> Belum Dikonfigurasi
                    </span>
                  )}
                </div>

                {/* View Mode */}
                {editing !== p.id && (
                  <>
                    <div className="space-y-2 text-sm">
                      {p.fields.map((f) => (
                        <div key={f.key} className="flex justify-between items-center">
                          <span className="text-on-surface-variant">{f.label}</span>
                          <span className="font-mono text-xs text-on-surface">
                            {f.type === 'password' ? maskKey(config[f.key] || '') : (config[f.key] || '-')}
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="flex gap-2 mt-4">
                      <button
                        onClick={() => setEditing(p.id)}
                        className="flex-1 py-2.5 rounded-lg border border-outline-variant text-sm font-semibold text-on-surface-variant hover:border-primary hover:text-primary hover:bg-primary/5 transition-all flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Settings size={14} /> Konfigurasi
                      </button>
                      {p.id === 'digiflazz' && connected && (
                        <>
                          <button
                            onClick={handleTestDigiflazz}
                            disabled={testing === 'digiflazz'}
                            className="px-4 py-2.5 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 text-sm font-semibold hover:bg-blue-100 transition-all flex items-center gap-1.5 disabled:opacity-50"
                          >
                            {testing === 'digiflazz' ? <Loader2 size={14} className="animate-spin" /> : <Zap size={14} />}
                            Uji
                          </button>
                          <button
                            onClick={handleCheckDigiflazzRaw}
                            disabled={rawLoading}
                            title="Periksa katalog mentah langsung dari API Digiflazz"
                            className="px-3.5 py-2.5 rounded-lg border border-outline-variant bg-surface-container-low text-on-surface text-sm font-semibold hover:border-primary hover:text-primary transition-all flex items-center gap-1.5 disabled:opacity-50"
                          >
                            {rawLoading ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}
                            Raw
                          </button>
                        </>
                      )}
                      {p.id === 'sprintpedia' && connected && (
                        <button
                          onClick={handleTestSprintPedia}
                          disabled={testing === 'sprintpedia'}
                          className="px-4 py-2.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 text-sm font-semibold hover:bg-emerald-100 transition-all flex items-center gap-1.5 disabled:opacity-50"
                        >
                          {testing === 'sprintpedia' ? <Loader2 size={14} className="animate-spin" /> : <Zap size={14} />}
                          Uji
                        </button>
                      )}
                      {p.id === 'kipay' && connected && (
                        <button
                          onClick={handleTestKiPay}
                          disabled={testing === 'kipay'}
                          className="px-4 py-2.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-700 text-sm font-semibold hover:bg-amber-100 transition-all flex items-center gap-1.5 disabled:opacity-50"
                        >
                          {testing === 'kipay' ? <Loader2 size={14} className="animate-spin" /> : <Zap size={14} />}
                          Uji
                        </button>
                      )}
                      {p.id === 'smscode' && connected && (
                        <button
                          onClick={handleTestSmscode}
                          disabled={testing === 'smscode'}
                          className="px-4 py-2.5 rounded-lg border border-purple-200 bg-purple-50 text-purple-700 text-sm font-semibold hover:bg-purple-100 transition-all flex items-center gap-1.5 disabled:opacity-50"
                        >
                          {testing === 'smscode' ? <Loader2 size={14} className="animate-spin" /> : <Zap size={14} />}
                          Uji
                        </button>
                      )}
                    </div>
                    {testResult && testResult.provider === p.id && (
                      <div className={`mt-3 p-3 rounded-xl text-xs font-medium whitespace-pre-line animate-fade-in ${testResult.ok ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'}`}>
                        {testResult.msg}
                      </div>
                    )}
                    {p.id === 'digiflazz' && rawDiag && (
                      <div className={`mt-3 p-3.5 rounded-xl text-xs space-y-1.5 border animate-fade-in ${rawDiag.ok && !rawDiag.prepaid_error ? 'bg-surface-container-low border-outline-variant/40 text-on-surface' : 'bg-red-50 border-red-200 text-red-800'}`}>
                        {!rawDiag.ok ? (
                          <p className="font-semibold">❌ Diagnostik Raw gagal: {rawDiag.error}</p>
                        ) : (
                          <>
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold">Diagnostik Katalog Raw ({rawDiag.username})</span>
                              <button onClick={() => setRawDiag(null)} className="text-on-surface-variant hover:text-on-surface">
                                <X size={13} />
                              </button>
                            </div>
                            {rawDiag.transport && (
                              <p className="text-on-surface-variant">
                                Jalur: {rawDiag.transport.via === 'proxy' ? `Proxy (${rawDiag.transport.proxyHost})` : `Direct${rawDiag.transport.proxyError ? ` (proxy gagal: ${rawDiag.transport.proxyError})` : ''}`}
                              </p>
                            )}
                            {rawDiag.prepaid_error ? (
                              <p className="text-red-700 font-semibold">❌ Prepaid error: {rawDiag.prepaid_error}</p>
                            ) : (
                              <p>
                                Prepaid: <strong>{rawDiag.prepaid_count}</strong> total · <strong>{rawDiag.prepaid_active_count}</strong> aktif
                                {' | '}Pasca: <strong>{rawDiag.pasca_count}</strong> ({rawDiag.pasca_active_count} aktif)
                              </p>
                            )}
                            {rawDiag.pasca_error && (
                              <p className="text-amber-700">⚠️ Pasca: {rawDiag.pasca_error}</p>
                            )}
                            <p>
                              Tersimpan di Database website: <strong>{rawDiag.db_digiflazz_count ?? 0}</strong> produk
                              {rawDiag.db_error ? ` (DB error: ${rawDiag.db_error})` : ''}
                            </p>
                            {rawDiag.mapped_categories && Object.keys(rawDiag.mapped_categories).length > 0 && (
                              <p className="text-on-surface-variant">
                                Kategori aktif di website: {Object.entries(rawDiag.mapped_categories).map(([k, v]) => `${k}: ${v}`).join(' · ')}
                              </p>
                            )}
                            {(rawDiag.prepaid_count ?? 0) > 0 && !(rawDiag.mapped_categories?.Game) && (
                              <p className="text-amber-700 font-medium">
                                Info: Akun Digiflazz ini belum mengaktifkan produk kategori Games (Top Up Game = 0).
                              </p>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </>
                )}

                {/* Edit Mode */}
                {editing === p.id && (
                  <>
                    <div className="space-y-3">
                      {p.fields.map((f) => (
                        <div key={f.key}>
                          <label className="block text-xs font-semibold text-on-surface mb-1">{f.label}</label>
                          <div className="relative">
                            <input
                              type={f.type === 'password' && !showKeys[`${p.id}_${f.key}`] ? 'password' : 'text'}
                              value={config[f.key] || ''}
                              onChange={e => updateField(p.id, f.key, e.target.value)}
                              placeholder={f.placeholder}
                              className="w-full bg-surface-container-low border border-outline-variant rounded-lg py-2.5 px-3 pr-10 text-sm font-mono focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all"
                            />
                            {f.type === 'password' && (
                              <button
                                type="button"
                                onClick={() => setShowKeys(prev => ({ ...prev, [`${p.id}_${f.key}`]: !prev[`${p.id}_${f.key}`] }))}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-primary transition-colors"
                              >
                                {showKeys[`${p.id}_${f.key}`] ? <EyeOff size={14} /> : <Eye size={14} />}
                              </button>
                            )}
                          </div>
                          {f.helper && <p className="text-[11px] text-on-surface-variant mt-0.5">{f.helper}</p>}
                        </div>
                      ))}
                    </div>
                    <div className="flex gap-2 mt-4">
                      <button
                        onClick={() => handleSave(p.id)}
                        disabled={saving}
                        className="flex-1 py-2.5 rounded-lg gradient-primary text-white text-sm font-semibold flex items-center justify-center gap-2 hover:opacity-90 transition-opacity disabled:opacity-50"
                      >
                        {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                        {saving ? 'Menyimpan...' : 'Simpan'}
                      </button>
                      <button
                        onClick={() => setEditing(null)}
                        className="px-4 py-2.5 rounded-lg border border-outline-variant text-sm font-semibold text-on-surface-variant hover:text-error hover:border-error transition-colors flex items-center gap-1"
                      >
                        <X size={14} /> Batal
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
