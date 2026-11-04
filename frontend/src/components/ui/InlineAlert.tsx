'use client';

import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type AlertTone = 'error' | 'success' | 'info';

interface InlineAlertProps {
  message: string | null | undefined;
  tone?: AlertTone;
  onDismiss?: () => void;
  className?: string;
}

const TONE_STYLES: Record<AlertTone, string> = {
  error: 'border-red-200 bg-red-50 text-red-700',
  success: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  info: 'border-amber-200 bg-amber-50 text-amber-800',
};

const TONE_ICONS = {
  error: AlertCircle,
  success: CheckCircle2,
  info: Info,
};

/** Banner thông báo nội bộ, thay cho alert() của trình duyệt. */
export default function InlineAlert({
  message,
  tone = 'error',
  onDismiss,
  className = '',
}: InlineAlertProps) {
  if (!message) return null;

  const Icon = TONE_ICONS[tone];

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`flex items-start gap-2 rounded-xl border p-3 text-sm ${TONE_STYLES[tone]} ${className}`}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <p className="flex-1 leading-relaxed">{message}</p>
      {onDismiss && (
        <button
          type="button"
          aria-label="Đóng thông báo"
          onClick={onDismiss}
          className="shrink-0 opacity-60 transition hover:opacity-100"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
