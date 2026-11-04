'use client';

import Link from 'next/link';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type DialogTone = 'error' | 'success' | 'info';

export interface NoticeDialogAction {
  label: string;
  onClick?: () => void;
  /** Dùng khi hành động là điều hướng (VD: sang trang Lịch sử đơn hàng). */
  href?: string;
  variant?: 'primary' | 'secondary';
}

interface NoticeDialogProps {
  isOpen: boolean;
  title: string;
  description?: string;
  /** Dòng phụ nhỏ, VD: "Mã đơn: ..." */
  detail?: string;
  tone?: DialogTone;
  actions?: NoticeDialogAction[];
  onClose: () => void;
}

const TONE_STYLES: Record<DialogTone, string> = {
  error: 'bg-red-100 text-red-600',
  success: 'bg-emerald-100 text-emerald-700',
  info: 'bg-amber-100 text-amber-700',
};

const TONE_ICONS = {
  error: AlertCircle,
  success: CheckCircle2,
  info: Info,
};

const ACTION_STYLES = {
  primary:
    'bg-[#1b120d] text-white font-semibold hover:bg-[#2e1f17]',
  secondary:
    'border border-stone-300 bg-white text-stone-700 font-semibold hover:bg-stone-100',
};

/** Hộp thoại thông báo nội bộ, thay cho alert() của trình duyệt. */
export default function NoticeDialog({
  isOpen,
  title,
  description,
  detail,
  tone = 'info',
  actions,
  onClose,
}: NoticeDialogProps) {
  if (!isOpen) return null;

  const Icon = TONE_ICONS[tone];
  const buttons =
    actions && actions.length > 0
      ? actions
      : [{ label: 'Đã hiểu', variant: 'primary' as const }];

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <section
        aria-labelledby="notice-dialog-title"
        aria-modal="true"
        className="relative w-full max-w-sm rounded-2xl border border-stone-200 bg-[#fdfbf7] p-6 text-center shadow-2xl"
        role="dialog"
      >
        <button
          type="button"
          aria-label="Đóng thông báo"
          onClick={onClose}
          className="absolute right-4 top-4 rounded-full p-1 text-stone-400 transition hover:bg-stone-100 hover:text-stone-700"
        >
          <X className="h-5 w-5" />
        </button>

        <div
          className={`mx-auto flex h-14 w-14 items-center justify-center rounded-full ${TONE_STYLES[tone]}`}
        >
          <Icon className="h-7 w-7" />
        </div>
        <h2
          id="notice-dialog-title"
          className="mt-4 text-xl font-bold text-stone-900"
        >
          {title}
        </h2>
        {description && (
          <p className="mt-2 text-sm leading-relaxed text-stone-600">
            {description}
          </p>
        )}
        {detail && <p className="mt-3 text-xs text-stone-500">{detail}</p>}

        <div className="mt-6 flex gap-3">
          {buttons.map((action) => {
            const className = `flex-1 rounded-xl py-3 text-sm transition ${ACTION_STYLES[action.variant ?? 'secondary']}`;

            if (action.href) {
              return (
                <Link key={action.label} href={action.href} className={`${className} text-center`}>
                  {action.label}
                </Link>
              );
            }

            return (
              <button
                key={action.label}
                type="button"
                onClick={action.onClick ?? onClose}
                className={className}
              >
                {action.label}
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
