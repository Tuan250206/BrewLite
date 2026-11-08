'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { getAccessToken } from '@/lib/authToken';
import { RETRY_ORDER_STORAGE_KEY } from '@/lib/retryOrderHandoff';
import type { CartItem } from '@/stores/cartStore';
import { formatCountdown, getRemainingMs, useNow } from '@/hooks/useCountdown';
import InlineAlert, { type AlertTone } from '@/components/ui/InlineAlert';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import NoticeDialog from '@/components/ui/NoticeDialog';

interface OrderItem {
  id: string;
  productId: string;
  product?: { name: string } | null;
  size: string;
  topping?: string;
  qty: number;
  lineTotal: number;
}

interface Order {
  id: string;
  status:
    | 'PENDING'
    | 'PAID'
    | 'PREPARING'
    | 'READY'
    | 'COMPLETED'
    | 'PAYMENT_FAILED'
    | 'CANCELLED';
  total: number;
  createdAt: string;
  paymentDeadlineAt: string;
  items: OrderItem[];
  // Chứa giao dịch PAID hoặc REFUNDED: đơn đã hủy mà còn giao dịch là do
  // nhân viên hủy. FE chỉ cần mảng khác rỗng nên không phải sửa code.
  payments?: Array<{ id: string }>;
}

type OrderStatus = Order['status'];

type OrderNotice = { kind: 'expired' | 'cancelled'; orderId: string };

/** Khoá localStorage ghi các đơn đã báo "bị nhân viên hủy" để không lặp lại. */
const CANCELLED_NOTICE_STORAGE_KEY = 'brew:cancelled-notice-seen';

const readCancelledNoticeSeenIds = (): string[] => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(CANCELLED_NOTICE_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  } catch {
    return [];
  }
};

const markCancelledNoticeSeen = (orderId: string, seen: Set<string>) => {
  seen.add(orderId);
  try {
    // Giữ tối đa 100 mã gần nhất để localStorage không phình ra.
    localStorage.setItem(
      CANCELLED_NOTICE_STORAGE_KEY,
      JSON.stringify(Array.from(seen).slice(-100)),
    );
  } catch {
    // Bỏ qua khi trình duyệt chặn localStorage.
  }
};

/** Nhãn tiếng Việt cho trang Lịch sử đơn hàng của khách. */
const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING: 'Chờ thanh toán',
  PAID: 'Đã thanh toán',
  PREPARING: 'Đang pha chế',
  READY: 'Sẵn sàng nhận',
  COMPLETED: 'Hoàn thành',
  PAYMENT_FAILED: 'Thanh toán thất bại',
  CANCELLED: 'Đã hủy',
};

// Hàm hỗ trợ lấy token linh hoạt từ localStorage (hỗ trợ cả lưu trực tiếp lẫn qua store)
const getToken = () => {
  if (typeof window === 'undefined') return '';

  // sessionStorage (khách hàng) hoặc localStorage (nhân viên)
  const scopedToken = getAccessToken();
  if (scopedToken) return scopedToken;
  
  // Kiểm tra các key trực tiếp phổ biến
  const directToken = 
    localStorage.getItem('token') || 
    localStorage.getItem('access_token') || 
    localStorage.getItem('accessToken');
  if (directToken) return directToken;

  // Kiểm tra các kho lưu trữ dạng JSON (ví dụ: Zustand persist)
  const storageKeys = ['auth-storage', 'auth', 'user-store', 'persist:auth'];
  for (const key of storageKeys) {
    try {
      const item = localStorage.getItem(key);
      if (item) {
        const parsed = JSON.parse(item);
        const token = parsed?.state?.token || parsed?.state?.accessToken || parsed?.state?.access_token || parsed?.token;
        if (token) return token;
      }
    } catch (e) {
      // Bỏ qua lỗi parse JSON
    }
  }
  return '';
};

interface PendingOrderActionsProps {
  deadlineAt: string;
  now: number;
  resuming: boolean;
  cancelling: boolean;
  onResume: () => void;
  onCancel: () => void;
}

/** Đơn PENDING: tiếp tục thanh toán hoặc hủy hẳn. */
function PendingOrderActions({
  deadlineAt,
  now,
  resuming,
  cancelling,
  onResume,
  onCancel,
}: PendingOrderActionsProps) {
  const remainingMs = getRemainingMs(deadlineAt, now);
  if (remainingMs <= 0) {
    return (
      <p className="max-w-[10rem] text-xs text-stone-400">
        Đơn đã quá hạn thanh toán và sẽ sớm được hủy
      </p>
    );
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <p className="text-xs text-amber-700">
        Còn {formatCountdown(remainingMs)} để thanh toán
      </p>
      <button
        type="button"
        onClick={onResume}
        disabled={resuming}
        className="rounded bg-amber-700 px-4 py-2 text-white transition hover:bg-amber-800 disabled:bg-amber-300"
      >
        {resuming ? 'Đang tạo liên kết...' : 'Tiếp tục thanh toán'}
      </button>
      <button
        type="button"
        onClick={onCancel}
        disabled={cancelling}
        className="rounded bg-red-600 px-4 py-2 text-white transition hover:bg-red-700 disabled:bg-red-300"
      >
        {cancelling ? 'Đang hủy...' : 'Hủy đơn'}
      </button>
    </div>
  );
}

interface FailedOrderActionsProps {
  retrying: boolean;
  cancelling: boolean;
  onRetry: () => void;
  onCancel: () => void;
}

/** Đơn PAYMENT_FAILED: thử lại thanh toán hoặc đóng đơn. */
function FailedOrderActions({
  retrying,
  cancelling,
  onRetry,
  onCancel,
}: FailedOrderActionsProps) {
  return (
    <div className="flex flex-col items-end gap-2">
      <button
        type="button"
        onClick={onRetry}
        disabled={retrying}
        className="rounded bg-amber-700 px-4 py-2 text-white transition hover:bg-amber-800 disabled:bg-amber-300"
      >
        {retrying ? 'Đang chuyển...' : 'Thử lại'}
      </button>
      <button
        type="button"
        onClick={onCancel}
        disabled={cancelling}
        className="rounded bg-red-600 px-4 py-2 text-white transition hover:bg-red-700 disabled:bg-red-300"
      >
        {cancelling ? 'Đang hủy...' : 'Hủy đơn'}
      </button>
    </div>
  );
}

export default function OrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loyaltyPoints, setLoyaltyPoints] = useState<number | null>(null);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(
    null,
  );

  const [resumingOrderId, setResumingOrderId] = useState<string | null>(null);
  const [retryingOrderId, setRetryingOrderId] = useState<string | null>(null);
  // Một đồng hồ duy nhất cho cả danh sách.
  const now = useNow();
  // Modal thông báo trên trang Lịch sử: đơn quá hạn thanh toán, hoặc đơn bị
  // nhân viên hủy. Mỗi đơn chỉ báo một lần.
  const [notice, setNotice] = useState<OrderNotice | null>(null);
  // Kết quả của thao tác hủy / tiếp tục thanh toán / thử lại, thay cho alert().
  const [feedback, setFeedback] = useState<{
    tone: AlertTone;
    message: string;
  } | null>(null);
  // Hộp thoại xác nhận nội bộ, thay cho window.confirm().
  const [cancelConfirm, setCancelConfirm] = useState<{
    orderId: string;
    description: string;
  } | null>(null);
  const notifiedExpiredIds = useRef<Set<string>>(new Set());
  // Đơn bị nhân viên hủy phải nhớ qua các lần F5, nếu không sẽ báo mãi.
  const notifiedCancelledIds = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (now === null || notice !== null) return;
    const seenCancelled =
      notifiedCancelledIds.current ?? new Set(readCancelledNoticeSeenIds());
    notifiedCancelledIds.current = seenCancelled;

    const expired = orders.find(
      (order) =>
        order.status === 'PENDING' &&
        getRemainingMs(order.paymentDeadlineAt, now) <= 0 &&
        !notifiedExpiredIds.current.has(order.id),
    );
    const staffCancelled = orders.find(
      (order) =>
        order.status === 'CANCELLED' &&
        (order.payments?.length ?? 0) > 0 &&
        !seenCancelled.has(order.id),
    );

    // Quá hạn thanh toán được ưu tiên vì đơn vẫn đang chờ khách xử lý.
    if (expired) {
      notifiedExpiredIds.current.add(expired.id);
      // Defer như idiom của main để không setState đồng bộ trong effect.
      void Promise.resolve().then(() =>
        setNotice({ kind: 'expired', orderId: expired.id }),
      );
      return;
    }

    if (staffCancelled) {
      markCancelledNoticeSeen(staffCancelled.id, seenCancelled);
      void Promise.resolve().then(() =>
        setNotice({ kind: 'cancelled', orderId: staffCancelled.id }),
      );
    }
  }, [now, orders, notice]);

  /** Mở hộp thoại xác nhận trước khi hủy đơn. */
  const handleCancelOrder = (orderId: string) => {
    const order = orders.find((item) => item.id === orderId);
    // Khách chỉ hủy được đơn chưa thanh toán hoặc thanh toán thất bại.
    if (!order || !['PENDING', 'PAYMENT_FAILED'].includes(order.status)) return;

    setCancelConfirm({
      orderId,
      description:
        order.status === 'PENDING'
          ? 'Điểm đang giữ sẽ được giải phóng và giao dịch VNPay đang chờ sẽ bị đóng. Nếu bạn đã chuyển tiền thành công, vui lòng liên hệ nhân viên.'
          : 'Điểm đã giữ đã được hoàn trước đó, thao tác này chỉ đóng đơn hàng.',
    });
  };

  const cancelOrder = async (orderId: string) => {
    setCancellingOrderId(orderId);
    setFeedback(null);
    try {
      const token = getToken();
      const res = await fetch(`http://localhost:3001/orders/${orderId}/cancel`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        // Message của backend chỉ để debug, khách không cần đọc quy tắc nội bộ.
        console.error('Không hủy được đơn hàng:', errData);
        await fetchOrders();
        setFeedback({
          tone: 'error',
          message:
            'Không thể hủy đơn hàng này. Có thể đơn vừa được cập nhật ở một tab khác — vui lòng kiểm tra lại trạng thái bên dưới.',
        });
        return;
      }

      await Promise.all([fetchOrders(), fetchLoyaltyPoints()]);
      setFeedback({ tone: 'success', message: 'Đơn hàng đã được hủy.' });
    } catch (error) {
      console.error('Lỗi hủy đơn hàng:', error);
      setFeedback({
        tone: 'error',
        message: 'Không thể kết nối tới hệ thống. Vui lòng kiểm tra mạng và thử lại.',
      });
    } finally {
      setCancellingOrderId(null);
      setCancelConfirm(null);
    }
  };

  const handleResumePayment = async (orderId: string) => {
    setResumingOrderId(orderId);
    setFeedback(null);
    try {
      const token = getToken();
      const res = await fetch(
        `http://localhost:3001/payments/orders/${orderId}/resume`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
        },
      );

      const data = (await res.json().catch(() => ({}))) as {
        message?: string | string[];
        gateway?: { paymentUrl?: string } | null;
      };
      if (!res.ok) {
        console.error('Không tiếp tục được thanh toán:', data);
        // Đơn có thể vừa hết hạn hoặc bị hủy ở tab khác: đồng bộ lại danh sách.
        await fetchOrders();
        setFeedback({
          tone: 'error',
          message:
            'Không thể tiếp tục thanh toán đơn này. Vui lòng kiểm tra lại trạng thái đơn hàng hoặc đặt đơn mới.',
        });
        return;
      }

      const paymentUrl = data.gateway?.paymentUrl;
      if (!paymentUrl) {
        setFeedback({
          tone: 'error',
          message: 'Cổng thanh toán chưa trả về liên kết thanh toán. Vui lòng thử lại sau.',
        });
        return;
      }

      window.location.assign(paymentUrl);
    } catch (error) {
      console.error('Lỗi tạo lại liên kết thanh toán:', error);
      setFeedback({
        tone: 'error',
        message: 'Không thể tạo lại liên kết thanh toán. Vui lòng kiểm tra mạng và thử lại.',
      });
    } finally {
      setResumingOrderId(null);
    }
  };

  const handleRetryPayment = async (orderId: string) => {
    setRetryingOrderId(orderId);
    setFeedback(null);
    // Đọc đơn từ state trước khi await để còn món của đơn cũ.
    const order = orders.find((item) => item.id === orderId);
    try {
      const token = getToken();
      const res = await fetch(
        `http://localhost:3001/orders/${orderId}/retry-payment`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        console.error('Không thử lại được thanh toán:', data);
        // Đơn có thể đã bị hủy/thanh toán ở tab khác: đồng bộ lại danh sách.
        await fetchOrders();
        setFeedback({
          tone: 'error',
          message:
            'Không thể thử lại đơn này. Có thể đơn vừa được cập nhật ở một tab khác — vui lòng kiểm tra lại trạng thái bên dưới.',
        });
        return;
      }

      // Bàn giao tóm tắt đơn sang trang chủ để mở lại modal xác nhận.
      sessionStorage.setItem(
        RETRY_ORDER_STORAGE_KEY,
        JSON.stringify({
          orderId: data.id,
          promotionCode: data.promotionCode ?? null,
          promoDiscount: data.promoDiscount ?? 0,
          pointsRedeemed: data.pointsRedeemed ?? 0,
          total: data.total,
          // Món của đơn cũ: modal xác nhận ở trang chủ đọc từ đây để hiển thị
          // lại danh sách sản phẩm (giỏ hàng thật của khách không bị đụng vào).
          items: (order?.items ?? []).map((item): CartItem => {
            const quantity = item.qty > 0 ? item.qty : 1;
            return {
              id: `${item.productId}-${item.size}`,
              productId: item.productId,
              name: item.product?.name ?? 'Sản phẩm',
              size: item.size as CartItem['size'],
              topping: item.topping ? item.topping.split(', ') : null,
              quantity,
              unitPrice: Math.round(item.lineTotal / quantity),
            };
          }),
        }),
      );
      window.location.assign('/');
    } catch (error) {
      console.error('Lỗi thử lại thanh toán:', error);
      setFeedback({
        tone: 'error',
        message: 'Không thể thử lại thanh toán lúc này. Vui lòng kiểm tra mạng và thử lại.',
      });
    } finally {
      setRetryingOrderId(null);
    }
  };

  const fetchOrders = async () => {
    try {
      const token = getToken();

      const res = await fetch('http://localhost:3001/orders/me', {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });

      if (!res.ok) {
        throw new Error('Failed to fetch orders');
      }

      const data = await res.json();
      setOrders(data);
    } catch (err) {
      setError('Không thể tải lịch sử đơn hàng. Vui lòng thử lại.');
    } finally {
      setLoading(false);
    }
  };

  const fetchLoyaltyPoints = async () => {
    try {
      const token = getToken();
      const response = await fetch('http://localhost:3001/auth/loyalty-points', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
        throw new Error('Không thể tải số dư điểm thưởng.');
      }

      const data: unknown = await response.json();
      if (
        typeof data !== 'object' ||
        data === null ||
        !('loyaltyPoints' in data) ||
        typeof data.loyaltyPoints !== 'number' ||
        !Number.isInteger(data.loyaltyPoints) ||
        data.loyaltyPoints < 0
      ) {
        throw new Error('Dữ liệu điểm thưởng không hợp lệ.');
      }

      setLoyaltyPoints(data.loyaltyPoints);
    } catch {
      setLoyaltyPoints(null);
    }
  };

  useEffect(() => {
    // Giữ idiom defer của main để không gọi setState đồng bộ trong effect.
    void Promise.resolve().then(() => {
      void fetchOrders();
      void fetchLoyaltyPoints();
    });
  }, []);

  if (loading) return <div className="p-8 text-center">Đang tải đơn hàng...</div>;
  if (error) return <div className="p-8 text-center text-red-500">{error}</div>;

  return (
    <div className="max-w-4xl mx-auto p-6">
      {/* Nút quay lại trang chủ / Menu */}
      <div className="mb-6">
        <Link
          href="/"
          className="inline-flex items-center text-sm font-medium text-amber-700 hover:underline"
        >
          ← Quay lại trang chủ / Menu
        </Link>
      </div>

      <h1 className="text-2xl font-bold mb-6">Lịch sử đơn hàng</h1>
      <p className="mb-4 text-sm text-gray-600">
        Điểm Loyalty:{' '}
        {loyaltyPoints === null
          ? 'Không tải được số dư'
          : `${loyaltyPoints.toLocaleString('vi-VN')} điểm`}
      </p>
      {feedback && (
        <InlineAlert
          className="mb-4"
          message={feedback.message}
          tone={feedback.tone}
          onDismiss={() => setFeedback(null)}
        />
      )}
      {orders.length === 0 ? (
        <p>Bạn chưa có đơn hàng nào.</p>
      ) : (
        <div className="space-y-4">
          {orders.map((order) => (
            <div key={order.id} className="border p-4 rounded-lg shadow-sm flex justify-between items-center bg-white">
              <div>
                <p className="font-semibold">Mã đơn: #{order.id.slice(0, 8)}</p>
                <p className="text-xs text-gray-500 mt-0.5">
                  Thời gian: {new Date(order.createdAt).toLocaleString('vi-VN')}
                </p>
                <p className="text-sm text-gray-600 mt-1">Tổng tiền: {order.total.toLocaleString()} đ</p>
                <p className="text-sm mt-0.5">Trạng thái: <span className="font-medium text-blue-600">{ORDER_STATUS_LABELS[order.status]}</span></p>
                {order.status === 'PAYMENT_FAILED' && (
                  <p className="text-xs text-stone-500 mt-0.5">
                    Đơn được giữ 24 giờ để thử lại thanh toán.
                  </p>
                )}
              </div>
              {/* PENDING: còn hạn thì hiện 2 nút, quá hạn thì chờ cron hủy. */}
              {order.status === 'PENDING' && now !== null && (
                <PendingOrderActions
                  deadlineAt={order.paymentDeadlineAt}
                  now={now}
                  resuming={resumingOrderId === order.id}
                  cancelling={cancellingOrderId === order.id}
                  onResume={() => handleResumePayment(order.id)}
                  onCancel={() => handleCancelOrder(order.id)}
                />
              )}
              {/* PAYMENT_FAILED: thử lại (về menu + modal) hoặc đóng đơn. */}
              {order.status === 'PAYMENT_FAILED' && (
                <FailedOrderActions
                  retrying={retryingOrderId === order.id}
                  cancelling={cancellingOrderId === order.id}
                  onRetry={() => handleRetryPayment(order.id)}
                  onCancel={() => handleCancelOrder(order.id)}
                />
              )}
            </div>
          ))}
        </div>
      )}

      {/* Nhắc đơn quá hạn thanh toán, hoặc báo đơn vừa bị nhân viên hủy. */}
      <NoticeDialog
        isOpen={notice !== null}
        title={notice?.kind === 'expired' ? 'Đơn hàng đã quá hạn thanh toán' : 'Đơn hàng đã bị hủy'}
        description={
          notice?.kind === 'expired'
            ? 'Đơn đã quá 15 phút kể từ khi đặt nên không thể tiếp tục thanh toán. Hệ thống sẽ tự động hủy đơn. Vui lòng đặt lại đơn hàng mới.'
            : 'Đơn hàng này đã được nhân viên hủy. Vui lòng đặt lại đơn hàng khác.'
        }
        detail={notice ? `Mã đơn: ${notice.orderId.slice(0, 8)}` : undefined}
        tone={notice?.kind === 'expired' ? 'error' : 'info'}
        actions={[
          { label: 'Đóng', variant: 'secondary', onClick: () => setNotice(null) },
          { label: 'Về trang menu', href: '/', variant: 'primary' },
        ]}
        onClose={() => setNotice(null)}
      />

      <ConfirmDialog
        isOpen={cancelConfirm !== null}
        title={`Hủy đơn #${cancelConfirm?.orderId.slice(0, 8) ?? ''}?`}
        description={cancelConfirm?.description}
        confirmLabel="Hủy đơn"
        loading={cancellingOrderId !== null}
        onConfirm={() => {
          if (cancelConfirm) void cancelOrder(cancelConfirm.orderId);
        }}
        onClose={() => setCancelConfirm(null)}
      />
    </div>
  );
}
