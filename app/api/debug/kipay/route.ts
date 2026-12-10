import { getKiPay, getSettings } from '@/lib/server-config';
import { cancelKiPayTransaction, createKiPayTransaction } from '@/lib/kipay';
import { requireOwner } from '@/lib/auth-guard';
import { NextResponse } from 'next/server';

/**
 * GET /api/debug/kipay
 *
 * Endpoint diagnostik koneksi KiPay (khusus owner).
 * Membuat transaksi uji Rp 1.000 lalu langsung membatalkannya agar tidak menumpuk.
 */
export async function GET() {
  const auth = await requireOwner();
  if (auth.response) return auth.response;

  const result: Record<string, any> = {};

  const kipay = await getKiPay();
  result.apiKeyPresent = !!kipay.apiKey;
  result.webhookSecretPresent = !!kipay.webhookSecret;

  const settings = await getSettings(['test_mode']);
  result.testMode = settings.test_mode || 'not set';

  result.envKiPayApiKey = process.env.KIPAY_API_KEY ? 'SET' : 'NOT SET';
  result.envKiPayWebhookSecret = process.env.KIPAY_WEBHOOK_SECRET ? 'SET' : 'NOT SET';

  if (kipay.apiKey) {
    const r = await createKiPayTransaction(kipay, {
      amount: 1000,
      note: `TEST-${Date.now()}`,
    });
    result.testCreate = {
      ok: r.ok,
      trxId: r.trxId,
      mode: r.mode,
      requestedAmount: r.requestedAmount,
      uniqueCode: r.uniqueCode,
      totalAmount: r.amount,
      feeAmount: r.feeAmount,
      qrPayloadLength: r.qrPayload?.length ?? 0,
      error: r.error ?? null,
    };

    if (r.ok && r.trxId && r.cancelToken) {
      const canceled = await cancelKiPayTransaction(kipay, r.trxId, r.cancelToken);
      result.testCreate.canceledAfterTest = canceled.ok;
    }
  } else {
    result.skippedTest = true;
    result.hint = 'Project API Key KiPay belum diisi. Set di Panel Owner -> Koneksi & API.';
  }

  return NextResponse.json(result);
}
