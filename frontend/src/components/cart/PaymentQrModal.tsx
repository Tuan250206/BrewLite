'use client';

import { useEffect, useRef } from 'react';
import { ExternalLink, X } from 'lucide-react';
import Image from 'next/image';
import { getAccessToken } from '@/lib/authToken';

interface PaymentQrModalProps {
  session: {
    orderId: string;
    name: string;
    transactionId: string;
    paymentUrl: string;
    qrCodeDataUrl: string | null;
  } | null;
  onClose: () => void;
  onConfirmed: (orderId: string) => void;
  onFailed: (orderId: string) => void;
}

export default function PaymentQrModal({
  session,
  onClose,
  onConfirmed,
  onFailed,
}: PaymentQrModalProps) {
  const onConfirmedRef = useRef(onConfirmed);
  const onFailedRef = useRef(onFailed);

  useEffect(() => {
    onConfirmedRef.current = onConfirmed;
    onFailedRef.current = onFailed;
  }, [onConfirmed, onFailed]);

  useEffect(() => {
    if (!session) return;

    let active = true;
    let timeoutId: ReturnType<typeof setTimeout>;
    const checkPaymentStatus = async () => {
      const token = getAccessToken();
      if (!token) return;

      try {
        const response = await fetch(
          `http://localhost:3001/payments/orders/${encodeURIComponent(session.orderId)}/status`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (!response.ok) {
          throw new Error('Không thể kiểm tra trạng thái thanh toán.');
        }
        const status = await response.json();
        if (!active) return;

        if (status.paymentStatus === 'PAID') {
          onConfirmedRef.current(session.orderId);
          return;
        }
        if (status.paymentStatus === 'PAYMENT_FAILED') {
          onFailedRef.current(session.orderId);
          return;
        }
      } catch (error) {
        console.error('Lỗi kiểm tra trạng thái thanh toán:', error);
      }

      if (active) {
        timeoutId = setTimeout(checkPaymentStatus, 2000);
      }
    };

    timeoutId = setTimeout(checkPaymentStatus, 1500);
    return () => {
      active = false;
      clearTimeout(timeoutId);
    };
  }, [session]);

  if (!session) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <section
        aria-labelledby="payment-qr-title"
        aria-modal="true"
        className="relative w-full max-w-sm rounded-2xl border border-stone-200 bg-white p-6 text-center shadow-2xl"
        role="dialog"
      >
        {session.name !== 'VNPAY' && (
          <button
            type="button"
            aria-label="Đóng"
            onClick={onClose}
            className="absolute right-4 top-4 text-stone-400 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        )}
        <h2 id="payment-qr-title" className="text-lg font-bold text-stone-900">
          Thanh toán {session.name}
        </h2>
        <p className="mt-1 text-sm text-stone-600">
          {session.qrCodeDataUrl
            ? 'Quét mã QR hoặc mở cổng thanh toán để tiếp tục.'
            : 'Mở cổng thanh toán để tiếp tục.'}
        </p>
        <p className="mt-1 text-xs text-stone-500">
          Ứng dụng sẽ tự cập nhật khi nhận được kết quả giao dịch.
        </p>
        {session.qrCodeDataUrl && (
          <Image
            alt="Mã QR thanh toán"
            className="mx-auto my-4 h-56 w-56"
            height={224}
            src={session.qrCodeDataUrl}
            unoptimized
            width={224}
          />
        )}
        <a
          className="my-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-700 px-4 py-3 text-sm font-semibold text-white hover:bg-amber-800"
          href={session.paymentUrl}
          rel="noreferrer"
          target={session.name === 'VNPAY' ? '_self' : '_blank'}
        >
          Mở cổng thanh toán {session.name}
          <ExternalLink className="h-4 w-4" />
        </a>
        <p className="mt-3 break-all text-xs text-stone-500">
          Mã giao dịch {session.transactionId}
        </p>
        <p className="mt-2 text-xs text-stone-500">
          {session.name === 'VNPAY'
            ? 'Sau khi thanh toán, bạn sẽ được chuyển về BrewLite để xem kết quả.'
            : 'Đóng cửa sổ này sẽ hủy đơn hàng đang chờ.'}
        </p>
      </section>
    </div>
  );
}
