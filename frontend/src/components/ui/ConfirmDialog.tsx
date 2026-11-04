'use client';

import { AlertTriangle } from 'lucide-react';

interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  loading?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

const CONFIRM_STYLES = {
  danger: 'bg-red-600 text-white hover:bg-red-700',
  primary: 'bg-[#1b120d] text-white hover:bg-[#2e1f17]',
};

/** Hộp thoại xác nhận nội bộ, thay cho window.confirm(). */
export default function ConfirmDialog({
  isOpen,
  title,
  description,
  confirmLabel = 'Xác nhận',
  cancelLabel = 'Quay lại',
  tone = 'danger',
  loading = false,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <section
        aria-labelledby="confirm-dialog-title"
        aria-modal="true"
        className="w-full max-w-sm rounded-2xl border border-stone-200 bg-[#fdfbf7] p-6 text-center shadow-2xl"
        role="dialog"
      >
        <div
          className={`mx-auto flex h-14 w-14 items-center justify-center rounded-full ${
            tone === 'danger'
              ? 'bg-red-100 text-red-600'
              : 'bg-amber-100 text-amber-700'
          }`}
        >
          <AlertTriangle className="h-7 w-7" />
        </div>
        <h2
          id="confirm-dialog-title"
          className="mt-4 text-xl font-bold text-stone-900"
        >
          {title}
        </h2>
        {description && (
          <p className="mt-2 text-sm leading-relaxed text-stone-600">
            {description}
          </p>
        )}
        <div className="mt-6 flex gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="flex-1 rounded-xl border border-stone-300 bg-white py-3 text-sm font-semibold text-stone-700 transition hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className={`flex-1 rounded-xl py-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${CONFIRM_STYLES[tone]}`}
          >
            {loading ? 'Đang xử lý...' : confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
