'use client';

import React, { useEffect, useRef, useState } from 'react';
import { X, CheckCircle, CreditCard, Wallet, Tag } from 'lucide-react';
import type { CartItem } from '@/stores/cartStore';
import { getAccessToken } from '@/lib/authToken';

interface ActivePromotion {
  id: string;
  code: string;
  description: string;
  discountPercent: number;
  minimumOrderAmount: number;
  startsAt: string;
  expiresAt: string;
}

export interface RetryOrderSummary {
  promotionCode: string | null;
  promoDiscount: number;
  pointsRedeemed: number;
  total: number;
}

function isActivePromotion(value: unknown): value is ActivePromotion {
  if (typeof value !== 'object' || value === null) return false;

  const promotion = value as Record<string, unknown>;
  return (
    typeof promotion.id === 'string' &&
    typeof promotion.code === 'string' &&
    typeof promotion.description === 'string' &&
    typeof promotion.discountPercent === 'number' &&
    Number.isFinite(promotion.discountPercent) &&
    typeof promotion.minimumOrderAmount === 'number' &&
    Number.isInteger(promotion.minimumOrderAmount) &&
    promotion.minimumOrderAmount >= 0 &&
    typeof promotion.startsAt === 'string' &&
    typeof promotion.expiresAt === 'string'
  );
}

interface CheckoutConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (
    method: 'WALLET' | 'CARD',
    simulateFail: boolean,
    promotionCode?: string,
    pointsRedeemed?: number,
  ) => void;
  items: CartItem[];
  totalPrice: number;
  loyaltyPoints?: number;
  retryOrder?: RetryOrderSummary | null;
  loading: boolean;
  lockPromotion?: boolean;
}

export default function CheckoutConfirmModal({
  isOpen,
  onClose,
  onConfirm,
  items,
  totalPrice,
  retryOrder = null,
  loading,
  lockPromotion = false,
}: CheckoutConfirmModalProps) {
  const [selectedMethod, setSelectedMethod] = useState<'WALLET' | 'CARD' | null>(null);
  const [simulateFail, setSimulateFail] = useState(false);
  const [promotions, setPromotions] = useState<ActivePromotion[]>([]);
  const [selectedPromoId, setSelectedPromoId] = useState('');
  const [promotionsLoading, setPromotionsLoading] = useState(false);
  const [promotionsError, setPromotionsError] = useState<string | null>(null);
  const [loyaltyPointsStatus, setLoyaltyPointsStatus] = useState<
    'idle' | 'loading' | 'loaded' | 'error' | 'no-token'
  >('idle');
  const [currentLoyaltyPoints, setCurrentLoyaltyPoints] = useState<number | null>(
    null,
  );
  const [selectedPoints, setSelectedPoints] = useState(0);
  const loyaltyRequestId = useRef(0);

  useEffect(() => {
    if (!isOpen) return;
    if (retryOrder) {
      setPromotions([]);
      setSelectedPromoId('');
      setPromotionsError(null);
      setPromotionsLoading(false);
      return;
    }

    const token = getAccessToken();
    if (!token) {
      setPromotions([]);
      setSelectedPromoId('');
      setPromotionsError('Đăng nhập để xem mã giảm giá.');
      return;
    }

    let cancelled = false;
    setPromotionsLoading(true);
    setPromotionsError(null);

    fetch('http://localhost:3001/promotions/active', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (response) => {
        const data: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          const errorData =
            typeof data === 'object' && data !== null && 'message' in data
              ? data.message
              : undefined;
          const message = Array.isArray(errorData)
            ? errorData.join(', ')
            : typeof errorData === 'string'
              ? errorData
              : 'Không thể tải mã giảm giá.';
          throw new Error(message);
        }
        if (!Array.isArray(data) || !data.every(isActivePromotion)) {
          throw new Error(
            'Dữ liệu mức đơn tối thiểu của mã giảm giá không hợp lệ.',
          );
        }
        return data;
      })
      .then((codes) => {
        if (!cancelled) {
          setPromotions(Array.isArray(codes) ? codes : []);
          setSelectedPromoId('');
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setPromotions([]);
          setPromotionsError(
            error instanceof Error ? error.message : 'Không thể tải mã giảm giá.',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setPromotionsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, retryOrder]);

  useEffect(() => {
    const requestId = ++loyaltyRequestId.current;
    if (!isOpen) {
      void Promise.resolve().then(() => {
        if (loyaltyRequestId.current === requestId) {
          setCurrentLoyaltyPoints(null);
          setLoyaltyPointsStatus('idle');
        }
      });
      return;
    }
    if (retryOrder) {
      setCurrentLoyaltyPoints(null);
      setLoyaltyPointsStatus('idle');
      return;
    }

    let active = true;
    const controller = new AbortController();
    const token = getAccessToken();

    if (!token) {
      void Promise.resolve().then(() => {
        if (active && loyaltyRequestId.current === requestId) {
          setLoyaltyPointsStatus('no-token');
        }
      });
      return () => {
        active = false;
        controller.abort();
      };
    }

    void Promise.resolve().then(async () => {
      if (!active || loyaltyRequestId.current !== requestId) return;

      setCurrentLoyaltyPoints(null);
      setLoyaltyPointsStatus('loading');

      try {
        const response = await fetch(
          'http://localhost:3001/auth/loyalty-points',
          {
            headers: { Authorization: 'Bearer ' + token },
            signal: controller.signal,
          },
        );
        const data: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error('Không thể tải điểm thưởng.');
        }

        const points =
          typeof data === 'object' && data !== null && 'loyaltyPoints' in data
            ? data.loyaltyPoints
            : null;
        if (
          typeof points !== 'number' ||
          !Number.isInteger(points) ||
          points < 0
        ) {
          throw new Error('Phản hồi điểm thưởng không hợp lệ.');
        }

        if (active && loyaltyRequestId.current === requestId) {
          setCurrentLoyaltyPoints(points);
          setLoyaltyPointsStatus('loaded');
        }
      } catch {
        if (
          active &&
          !controller.signal.aborted &&
          loyaltyRequestId.current === requestId
        ) {
          setCurrentLoyaltyPoints(null);
          setLoyaltyPointsStatus('error');
        }
      }
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [isOpen, retryOrder]);

  const selectedPromo = promotions.find((promo) => promo.id === selectedPromoId);
  const selectedPromoEligible =
    selectedPromo !== undefined &&
    totalPrice >= selectedPromo.minimumOrderAmount;
  const appliedPromo = selectedPromoEligible ? selectedPromo : undefined;

  useEffect(() => {
    if (selectedPromoId && !selectedPromoEligible) {
      setSelectedPromoId('');
    }
  }, [selectedPromoEligible, selectedPromoId]);

  const discountAmount = retryOrder
    ? retryOrder.promoDiscount
    : appliedPromo
      ? Math.round((totalPrice * appliedPromo.discountPercent) / 100)
      : 0;
  const displayTotal = retryOrder
    ? retryOrder.total
    : Math.max(0, totalPrice - discountAmount);
  const maximumRedeemablePoints = retryOrder
    ? retryOrder.pointsRedeemed
    : Math.min(
        currentLoyaltyPoints ?? 0,
        Math.floor((displayTotal * 0.5) / 100),
      );
  const cartSignature = items
    .map((item) => `${item.productId}:${item.quantity}:${item.unitPrice}`)
    .join('|');

  useEffect(() => {
    if (retryOrder) return;
    setSelectedPoints((currentPoints) =>
      currentPoints > 0 &&
      (loyaltyPointsStatus !== 'loaded' ||
        currentPoints < 10 ||
        currentPoints > maximumRedeemablePoints)
        ? 0
        : currentPoints,
    );
  }, [
    cartSignature,
    displayTotal,
    loyaltyPointsStatus,
    maximumRedeemablePoints,
    retryOrder,
    selectedPromoId,
  ]);

  const pointsSelectionValid =
    selectedPoints === 0 ||
    (loyaltyPointsStatus === 'loaded' &&
      Number.isInteger(selectedPoints) &&
      selectedPoints >= 10 &&
      selectedPoints <= maximumRedeemablePoints);
  const appliedPoints = retryOrder
    ? retryOrder.pointsRedeemed
    : pointsSelectionValid
      ? selectedPoints
      : 0;
  const loyaltyDiscount = retryOrder ? 0 : appliedPoints * 100;
  const totalAfterLoyalty = retryOrder
    ? retryOrder.total
    : Math.max(0, displayTotal - loyaltyDiscount);
  const amountRemaining = selectedPromo
    ? Math.max(0, selectedPromo.minimumOrderAmount - totalPrice)
    : 0;

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-black/60 backdrop-blur-sm p-2 sm:p-4">
      <div className="relative flex max-h-[calc(100dvh-1rem)] min-h-0 w-full max-w-md flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xl animate-in fade-in zoom-in duration-200 sm:max-h-[calc(100dvh-2rem)]">
        <button
          onClick={onClose}
          disabled={loading}
          className="absolute right-4 top-4 z-10 text-stone-400 hover:text-stone-700 disabled:opacity-50"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-3 pt-6">
        <div className="text-center mb-4 pr-6">
          <div className="w-12 h-12 rounded-full bg-amber-50 text-amber-700 flex items-center justify-center mx-auto mb-2">
            <CreditCard className="w-6 h-6" />
          </div>
          <h3 className="text-lg font-bold text-stone-900">Xác nhận thanh toán</h3>
          <p className="text-xs text-stone-500">Kiểm tra thông tin món và chọn phương thức thanh toán</p>
        </div>

        {/* Danh sách món tóm tắt */}
        <div className="max-h-40 overflow-y-auto divide-y divide-stone-100 border-y border-stone-100 my-3 py-1">
          {items.map((item, idx) => (
            <div key={idx} className="py-2 flex justify-between items-start text-xs">
              <div>
                <p className="font-semibold text-stone-800">
                  {item.name} <span className="text-stone-400">x{item.quantity}</span>
                </p>
                <p className="text-[11px] text-stone-500">
                  {item.size ? `Size ${item.size}` : ''}
                  {item.topping && item.topping.length > 0 ? ` + ${item.topping.join(', ')}` : ''}
                </p>
              </div>
              <span className="font-medium text-stone-700">
                {(item.unitPrice * item.quantity).toLocaleString('vi-VN')}đ
              </span>
            </div>
          ))}
        </div>

        <div className="mb-4">
          <label
            htmlFor="promo-code"
            className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-stone-700"
          >
            <Tag className="h-3.5 w-3.5 text-amber-700" />
            Mã giảm giá
          </label>
          {retryOrder ? (
            <div className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 text-xs text-stone-800">
              {retryOrder.promotionCode ?? 'Không sử dụng Voucher'}
            </div>
          ) : (
            <select
              id="promo-code"
              value={selectedPromoId}
              onChange={(event) => setSelectedPromoId(event.target.value)}
              disabled={
                loading ||
                lockPromotion ||
                promotionsLoading ||
                promotions.length === 0
              }
              className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-xs text-stone-800 outline-none focus:border-amber-600 focus:ring-1 focus:ring-amber-600 disabled:bg-stone-50 disabled:text-stone-400"
            >
              <option value="">
                {promotionsLoading
                  ? 'Đang tải mã giảm giá...'
                  : promotions.length === 0
                    ? 'Không có mã giảm giá còn hạn'
                    : 'Không sử dụng mã giảm giá'}
              </option>
              {promotions.map((promo) => {
                const eligible = totalPrice >= promo.minimumOrderAmount;
                const amountNeeded = promo.minimumOrderAmount - totalPrice;

                return (
                  <option
                    key={promo.id}
                    value={promo.id}
                    disabled={!eligible}
                  >
                    {promo.code} — giảm {promo.discountPercent}% — đơn tối thiểu{' '}
                    {promo.minimumOrderAmount.toLocaleString('vi-VN')}đ
                    {!eligible
                      ? ` — cần thêm ${amountNeeded.toLocaleString('vi-VN')}đ`
                      : ''}
                  </option>
                );
              })}
            </select>
          )}
          {!retryOrder && promotionsError ? (
            <p className="mt-1.5 text-[11px] text-red-600">{promotionsError}</p>
          ) : !retryOrder && lockPromotion ? (
            <p className="mt-1.5 text-[11px] text-stone-500">
              Thanh toán lại dùng mã đã áp dụng trên đơn hàng.
            </p>
          ) : !retryOrder && selectedPromo ? (
            selectedPromoEligible ? (
              <p className="mt-1.5 text-[11px] text-stone-500">
                {selectedPromo.description}
              </p>
            ) : (
              <p className="mt-1.5 text-[11px] text-amber-800">
                Chưa đủ điều kiện: đơn tối thiểu{' '}
                {selectedPromo.minimumOrderAmount.toLocaleString('vi-VN')}đ.
                Cần thêm {amountRemaining.toLocaleString('vi-VN')}đ. Mã chưa được
                áp dụng.
              </p>
            )
          ) : null}
        </div>

        <div className="mb-4 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-stone-700">
              Điểm thưởng của bạn
            </span>
            <span className="text-sm font-bold text-amber-800">
              {retryOrder
                ? `${retryOrder.pointsRedeemed.toLocaleString('vi-VN')} điểm đã đổi`
                : loyaltyPointsStatus === 'loading'
                ? 'Đang tải điểm...'
                : loyaltyPointsStatus === 'error'
                  ? 'Không thể tải điểm thưởng'
                  : loyaltyPointsStatus === 'no-token'
                    ? 'Chưa có dữ liệu'
                    : loyaltyPointsStatus === 'loaded' &&
                          currentLoyaltyPoints !== null
                        ? `${currentLoyaltyPoints.toLocaleString('vi-VN')} điểm`
                        : 'Đang tải điểm...'}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-stone-500">
            {retryOrder
              ? 'Số điểm đã đổi của Order này không thể thay đổi.'
              : 'Số dư được tải mới khi mở Checkout.'}
          </p>
          <label
            htmlFor="loyalty-points"
            className="mt-3 flex items-center justify-between gap-3 text-xs font-semibold text-stone-700"
          >
            <span>Điểm muốn sử dụng</span>
            <input
              id="loyalty-points"
              type="number"
              min={0}
              max={maximumRedeemablePoints}
              step={1}
              value={retryOrder?.pointsRedeemed ?? selectedPoints}
              onChange={(event) =>
                setSelectedPoints(
                  event.target.value === '' ? 0 : Number(event.target.value),
                )
              }
              disabled={
                Boolean(retryOrder) ||
                loading ||
                lockPromotion ||
                loyaltyPointsStatus !== 'loaded' ||
                maximumRedeemablePoints < 10
              }
              className="w-28 rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-right text-xs font-medium outline-none focus:border-amber-600 focus:ring-1 focus:ring-amber-600 disabled:bg-stone-100 disabled:text-stone-400"
            />
          </label>
          {!retryOrder ? (
            <p className="mt-1 text-[11px] text-stone-500">
              1 điểm giảm 100đ. Có thể dùng từ 10 điểm; tối đa{' '}
              {maximumRedeemablePoints.toLocaleString('vi-VN')} điểm cho đơn này.
            </p>
          ) : null}
          {selectedPoints > 0 && !pointsSelectionValid ? (
            <p className="mt-1 text-[11px] text-amber-800">
              Số điểm không hợp lệ hoặc vượt số dư/giới hạn. Điểm sẽ không được áp dụng.
            </p>
          ) : null}
          {lockPromotion && !retryOrder ? (
            <p className="mt-1 text-[11px] text-stone-500">
              Không thể thay đổi điểm của đơn hàng đã tạo.
            </p>
          ) : null}
        </div>

        {/* Lựa chọn phương thức thanh toán */}
        <div className="space-y-2 mb-4">
          <label className="block text-xs font-semibold text-stone-700">Chọn phương thức thanh toán:</label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setSelectedMethod('WALLET')}
              className={`p-3 rounded-xl border text-left flex items-center gap-2.5 transition ${
                selectedMethod === 'WALLET'
                  ? 'border-amber-600 bg-amber-50/50 text-amber-900 ring-1 ring-amber-600'
                  : 'border-stone-200 hover:bg-stone-50 text-stone-700'
              }`}
            >
              <Wallet className="w-4 h-4 text-amber-600" />
              <div>
                <p className="text-xs font-bold leading-none">Ví điện tử</p>
                <p className="text-[10px] text-stone-500 mt-1">MoMo / ZaloPay</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setSelectedMethod('CARD')}
              className={`p-3 rounded-xl border text-left flex items-center gap-2.5 transition ${
                selectedMethod === 'CARD'
                  ? 'border-amber-600 bg-amber-50/50 text-amber-900 ring-1 ring-amber-600'
                  : 'border-stone-200 hover:bg-stone-50 text-stone-700'
              }`}
            >
              <CreditCard className="w-4 h-4 text-amber-600" />
              <div>
                <p className="text-xs font-bold leading-none">Thẻ ngân hàng</p>
                <p className="text-[10px] text-stone-500 mt-1">ATM / Thẻ quốc tế</p>
              </div>
            </button>
          </div>
        </div>

        <label className="mb-4 flex cursor-pointer items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 p-2.5">
          <input
            type="checkbox"
            checked={simulateFail}
            onChange={(event) => setSimulateFail(event.target.checked)}
            disabled={loading}
            className="h-4 w-4 rounded border-stone-300 text-amber-600 focus:ring-amber-500"
          />
          <span className="text-xs text-stone-600">
            Mô phỏng thanh toán thất bại (kiểm thử PAYMENT_FAILED)
          </span>
        </label>

        </div>

        <div className="shrink-0 border-t border-stone-100 bg-white px-6 pb-6 pt-3">
        <div className="mb-3 space-y-1.5 px-1">
          {!retryOrder ? (
            <div className="flex justify-between text-xs text-stone-500">
              <span>Tạm tính</span>
              <span>{totalPrice.toLocaleString('vi-VN')}đ</span>
            </div>
          ) : null}
          {retryOrder?.promotionCode ? (
            <div className="flex justify-between text-xs text-emerald-700">
              <span>Voucher ({retryOrder.promotionCode})</span>
              <span>-{retryOrder.promoDiscount.toLocaleString('vi-VN')}đ</span>
            </div>
          ) : null}
          {!retryOrder && appliedPromo ? (
            <div className="flex justify-between text-xs text-emerald-700">
              <span>
                Giảm {appliedPromo.discountPercent}% ({appliedPromo.code})
              </span>
              <span>-{discountAmount.toLocaleString('vi-VN')}đ</span>
            </div>
          ) : null}
          {retryOrder && appliedPoints > 0 ? (
            <div className="flex justify-between text-xs text-emerald-700">
              <span>Điểm đã đổi</span>
              <span>{appliedPoints.toLocaleString('vi-VN')} điểm</span>
            </div>
          ) : !retryOrder && appliedPoints > 0 ? (
            <div className="flex justify-between text-xs text-emerald-700">
              <span>Đổi {appliedPoints.toLocaleString('vi-VN')} điểm</span>
              <span>-{loyaltyDiscount.toLocaleString('vi-VN')}đ</span>
            </div>
          ) : null}
          <div className="flex justify-between items-center">
            <span className="text-sm font-medium text-stone-600">Tổng thanh toán:</span>
            <span className="text-lg font-black text-amber-800">
              {totalAfterLoyalty.toLocaleString('vi-VN')}đ
            </span>
          </div>
        </div>

        {/* Nút thao tác */}
        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="flex-1 py-2.5 rounded-xl border border-stone-300 text-stone-700 font-semibold text-xs hover:bg-stone-50 transition"
          >
            Quay lại
          </button>
          <button
            type="button"
            onClick={() =>
              selectedMethod &&
              onConfirm(
                selectedMethod,
                simulateFail,
                appliedPromo?.code,
                appliedPoints,
              )
            }
            disabled={loading || !selectedMethod}
            className="flex-1 py-2.5 rounded-xl bg-[#1b120d] text-white font-semibold text-xs hover:bg-[#2a1b12] shadow transition active:scale-[0.99] flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <CheckCircle className="w-4 h-4 text-emerald-400" />
            <span>{loading ? 'Đang xử lý...' : 'Thanh toán ngay'}</span>
          </button>
        </div>
        </div>
      </div>
    </div>
  );
}
