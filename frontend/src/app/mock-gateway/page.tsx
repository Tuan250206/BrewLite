'use client';

import { CheckCircle2, CircleAlert, LoaderCircle, ShieldCheck } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useCartStore } from '@/stores/cartStore';

interface ConfirmationResult {
  success: boolean;
  status: string;
  orderId: string;
  message: string;
}

function MockGatewayConfirmation() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token');
  const orderId = searchParams.get('orderId');
  const transactionId = searchParams.get('transactionId');
  const amount = Number(searchParams.get('amount'));
  const method = searchParams.get('method');
  const clearCart = useCartStore((state) => state.clearCart);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ConfirmationResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const returnToHome = () => {
    window.close();
    window.setTimeout(() => {
      if (!window.closed) {
        window.location.replace('/');
      }
    }, 100);
  };

  const confirmPayment = async () => {
    if (!token || loading || result) return;
    setLoading(true);
    setError(null);

    try {
      const response = await fetch(
        `http://localhost:3001/payments/gateway-confirm/${encodeURIComponent(token)}`,
        { method: 'POST' },
      );
      const data = await response.json();
      if (!response.ok) {
        throw new Error(
          Array.isArray(data.message)
            ? data.message.join(', ')
            : data.message || 'Không thể xác nhận thanh toán.',
        );
      }
      setResult(data);
      if (data.status === 'PAID') clearCart();
    } catch (confirmationError) {
      setError(
        confirmationError instanceof Error
          ? confirmationError.message
          : 'Không thể xác nhận thanh toán.',
      );
    } finally {
      setLoading(false);
    }
  };

  const validPaymentDetails =
    Boolean(orderId && transactionId) && Number.isFinite(amount) && amount > 0;
  const paymentFailed = result?.status === 'PAYMENT_FAILED';
  const paymentSucceeded = result?.status === 'PAID';

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f7f2eb] p-4 text-stone-900">
      <section className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-xl">
        <p className="text-xs font-semibold uppercase tracking-widest text-amber-700">
          Bên B · Cổng thanh toán thử nghiệm
        </p>
        {paymentSucceeded ? (
          <div className="py-4 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
            <h1 className="mt-4 text-2xl font-bold">Thanh toán thành công</h1>
            <p className="mt-2 text-sm text-stone-600">{result.message}</p>
            <p className="mt-3 text-xs text-stone-500">
              Mã đơn: <span className="font-mono">{result.orderId}</span>
            </p>
            <button
              type="button"
              className="mt-6 inline-flex rounded-full bg-[#1b120d] px-5 py-2.5 text-sm font-semibold text-white"
              onClick={returnToHome}
            >
              Quay về trang chủ
            </button>
          </div>
        ) : (
          <>
            <h1 className="mt-2 text-2xl font-bold">
              {paymentFailed ? 'Thanh toán thất bại' : 'Xác nhận thanh toán'}
            </h1>
            {validPaymentDetails ? (
              <dl className="mt-6 space-y-3 text-sm">
                <div className="flex justify-between gap-4">
                  <dt className="text-stone-500">Mã giao dịch</dt>
                  <dd className="break-all text-right font-mono">
                    {transactionId}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-stone-500">Mã đơn hàng</dt>
                  <dd className="break-all text-right font-mono">{orderId}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-stone-500">Số tiền</dt>
                  <dd className="font-semibold">
                    {amount.toLocaleString('vi-VN')} ₫
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-stone-500">Phương thức</dt>
                  <dd>{method ?? 'N/A'}</dd>
                </div>
              </dl>
            ) : (
              <p className="mt-4 text-sm text-red-700">
                Liên kết thanh toán không hợp lệ hoặc thiếu thông tin giao dịch.
              </p>
            )}

            <div className="mt-6 rounded-xl bg-amber-50 p-4 text-sm leading-relaxed text-amber-900">
              <div className="flex items-center gap-2 font-semibold">
                <ShieldCheck className="h-4 w-4" />
                Môi trường thanh toán giả lập
              </div>
              <p className="mt-1">
                Không trừ tiền thật. Nhấn xác nhận để mô phỏng OTP/xác thực ngân hàng.
              </p>
            </div>

            {error && (
              <p className="mt-4 flex items-start gap-2 text-sm text-red-700">
                <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                {error}
              </p>
            )}
            {paymentFailed && (
              <>
                <p className="mt-4 text-sm text-red-700">{result.message}</p>
                <button
                  type="button"
                  className="mt-6 inline-flex w-full justify-center rounded-full bg-[#1b120d] px-5 py-3 text-sm font-semibold text-white"
                  onClick={returnToHome}
                >
                  Quay về trang chủ
                </button>
              </>
            )}

            {token && !result && (
              <div className="mt-6 grid gap-3">
                <button
                  type="button"
                  onClick={() => confirmPayment()}
                  disabled={loading || Boolean(result)}
                  className="flex w-full items-center justify-center gap-2 rounded-full bg-[#1b120d] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#2a1b12] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {loading ? (
                    <>
                      <LoaderCircle className="h-4 w-4 animate-spin" />
                      Đang xử lý...
                    </>
                  ) : (
                    'Xác nhận thanh toán'
                  )}
                </button>
              </div>
            )}
            {!token && validPaymentDetails && (
              <p className="mt-5 text-center text-sm text-stone-600">
                Mở link xác nhận trong email demo để xác thực giao dịch.
              </p>
            )}
            {token && !validPaymentDetails && (
              <p className="mt-4 text-sm text-stone-600">
                Chi tiết đơn không có trong link; cổng sẽ kiểm tra giao dịch
                bằng mã xác nhận an toàn.
              </p>
            )}
          </>
        )}
      </section>
    </main>
  );
}

export default function MockGatewayPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-[#f7f2eb]">
          <LoaderCircle className="h-10 w-10 animate-spin text-amber-700" />
        </main>
      }
    >
      <MockGatewayConfirmation />
    </Suspense>
  );
}
