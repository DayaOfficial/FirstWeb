'use client';

import { useState } from 'react';
import { MIN_TRANSACTION_AMOUNT, MIN_TRANSACTION_ERROR } from '@/lib/utils';

export type CheckoutStep = 'input' | 'nominal' | 'confirm' | 'payment' | 'result';

export interface CheckoutProduct {
  id?: string;
  name: string;
  needs_target?: boolean;
  category?: string;
}

export interface NominalOption {
  id?: string;
  name: string;
  label?: string;
  price: number;
  price_sell?: number;
  provider_code?: string;
  buyer_sku_code?: string;
}

export interface CheckoutState {
  step: CheckoutStep;
  product: CheckoutProduct | null;
  targetInput: string;
  duration: { value: number; unit: 'hari' | 'bulan'; label: string } | null;
  nominal: NominalOption | null;
  quantity: number;
  buyerName: string;
  buyerPhone: string;
  orderId: string | null;
  qrisUrl: string | null;
  qrString: string | null;
  qrImage: string | null;
  totalPayment?: number | null;
  expiresAt?: string | null;
  testMode: boolean;
  error: string | null;
}

const PENDING_KEY = 'daya_pending_checkout';

/**
 * Try restore pending payment from sessionStorage.
 * Returns restored state or null.
 */
function restorePending(productName: string | undefined): Partial<CheckoutState> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (p.key === productName && p.orderId) {
      return {
        step: 'payment' as CheckoutStep,
        orderId: p.orderId,
        qrisUrl: p.qrisUrl || null,
        qrString: p.qrString || null,
        qrImage: p.qrImage || null,
        totalPayment: p.totalPayment ?? null,
        expiresAt: p.expiresAt ?? null,
        testMode: p.testMode || false,
        nominal: p.nominal || null,
        targetInput: p.targetInput || '',
      };
    }
  } catch { /* ignore */ }
  return null;
}

export function clearPendingCheckout() {
  try { sessionStorage.removeItem(PENDING_KEY); } catch {}
}

export function useCheckout(product: CheckoutProduct | null) {
  const [state, setState] = useState<CheckoutState>(() => {
    const base: CheckoutState = {
      step: product?.needs_target ? 'input' : 'nominal',
      product,
      targetInput: '',
      duration: null,
      nominal: null,
      quantity: 1,
      buyerName: '',
      buyerPhone: '',
      orderId: null,
      qrisUrl: null,
      qrString: null,
      qrImage: null,
      totalPayment: null,
      expiresAt: null,
      testMode: false,
      error: null,
    };

    // Restore pending payment if exists
    const restored = restorePending(product?.name);
    if (restored) {
      return { ...base, ...restored };
    }

    return base;
  });

  const go = (patch: Partial<CheckoutState>) =>
    setState(s => ({ ...s, ...patch }));

  const actions = {
    submitInput(target: string, duration?: CheckoutState['duration']) {
      if (product?.needs_target && !target.trim()) {
        go({ error: 'Isi nomor tujuan dulu' });
        return;
      }
      go({ targetInput: target, duration: duration ?? null, step: 'nominal', error: null });
    },

    selectNominal(nominal: NominalOption) {
      // PENTING: pilih nominal → ke CONFIRM, BUKAN ke payment
      go({ nominal, step: 'confirm', error: null });
    },

    async confirmAndPay() {
      const expectedAmount = Math.round(state.nominal?.price_sell || state.nominal?.price || 0);
      if (!Number.isFinite(expectedAmount) || expectedAmount < MIN_TRANSACTION_AMOUNT) {
        go({ error: MIN_TRANSACTION_ERROR, step: 'confirm' });
        return;
      }

      go({ step: 'payment', error: null });

      try {
        const res = await fetch('/api/orders/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            product_id: state.nominal?.id || state.product?.id,
            product_name: state.nominal?.name || state.product?.name,
            product_category: state.product?.category,
            module_hint: state.product?.category === 'SMM' ? 'sprintpedia' : undefined,
            target_input: state.targetInput,
            duration: state.duration,
            nominal_code: state.nominal?.buyer_sku_code || state.nominal?.provider_code,
            nominal_name: state.nominal?.name,
            amount: state.nominal?.price_sell || state.nominal?.price,
            quantity: state.quantity,
            buyer_name: state.buyerName,
            buyer_phone: state.buyerPhone,
          }),
        });

        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: 'Gagal membuat pesanan' }));
          go({ error: err.error || 'Gagal membuat pesanan', step: 'confirm' });
          return;
        }

        const data = await res.json();

        // Persist to sessionStorage — survives page reload
        try {
          sessionStorage.setItem(PENDING_KEY, JSON.stringify({
            key: product?.name,
            orderId: data.orderId,
            qrisUrl: data.qrisUrl,
            qrString: data.qrString || null,
            qrImage: data.qrImage || null,
            totalPayment: data.totalPayment ?? null,
            expiresAt: data.expiresAt ?? null,
            testMode: data.testMode || false,
            nominal: state.nominal,
            targetInput: state.targetInput,
          }));
        } catch { /* ignore */ }

        go({
          orderId: data.orderId,
          qrisUrl: data.qrisUrl,
          qrString: data.qrString || null,
          qrImage: data.qrImage || null,
          totalPayment: data.totalPayment ?? null,
          expiresAt: data.expiresAt ?? null,
          testMode: data.testMode || false,
          step: 'payment',
        });
      } catch {
        go({ error: 'Koneksi gagal. Coba lagi.', step: 'confirm' });
      }
    },

    back() {
      const order: CheckoutStep[] = ['input', 'nominal', 'confirm', 'payment', 'result'];
      const idx = order.indexOf(state.step);
      if (idx > 0) {
        // Jika product tidak perlu input, skip step 'input'
        const prevStep = order[idx - 1];
        if (prevStep === 'input' && !product?.needs_target) {
          // Tidak bisa mundur lebih jauh
          return;
        }
        go({ step: prevStep, error: null });
      }
    },

    setField(field: 'buyerName' | 'buyerPhone', value: string) {
      go({ [field]: value } as Partial<CheckoutState>);
    },

    reset() {
      clearPendingCheckout();
      setState({
        step: product?.needs_target ? 'input' : 'nominal',
        product,
        targetInput: '',
        duration: null,
        nominal: null,
        quantity: 1,
        buyerName: '',
        buyerPhone: '',
        orderId: null,
        qrisUrl: null,
        qrString: null,
        qrImage: null,
        totalPayment: null,
        expiresAt: null,
        testMode: false,
        error: null,
      });
    },
  };

  return { state, go, actions };
}
