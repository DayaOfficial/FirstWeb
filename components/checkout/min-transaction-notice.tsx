'use client';

import { AlertCircle, Info } from 'lucide-react';
import { MIN_TRANSACTION_ERROR, MIN_TRANSACTION_TEXT } from '@/lib/utils';

interface MinTransactionNoticeProps {
  belowMinimum?: boolean;
  className?: string;
}

export default function MinTransactionNotice({
  belowMinimum = false,
  className = '',
}: MinTransactionNoticeProps) {
  return (
    <div
      className={`flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs ${
        belowMinimum
          ? 'bg-error/10 border border-error/30 text-error font-medium'
          : 'bg-primary/5 border border-primary/15 text-on-surface-variant'
      } ${className}`}
    >
      {belowMinimum ? (
        <AlertCircle size={14} className="text-error shrink-0" />
      ) : (
        <Info size={14} className="text-primary shrink-0" />
      )}
      <span>{belowMinimum ? MIN_TRANSACTION_ERROR : MIN_TRANSACTION_TEXT}</span>
    </div>
  );
}
