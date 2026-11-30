"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Coffee, Plus, ShoppingBag, Loader2, Minus, Trash2 } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useCartStore } from "@/stores/cartStore";
import UserNav from "@/components/layout/UserNav";
import AuthModal from "@/components/auth/AuthModal";
import CheckoutConfirmModal, {
  type RetryOrderSummary,
} from '@/components/cart/CheckoutConfirmModal';
import OrderSuccessModal from '@/components/cart/OrderSuccessModal';
import OutOfStockModal from '@/components/cart/OutOfStockModal';
import PaymentFailedModal from '@/components/cart/PaymentFailedModal';
import PaymentQrModal from '@/components/cart/PaymentQrModal';
import InlineAlert from '@/components/ui/InlineAlert';
import NoticeDialog from '@/components/ui/NoticeDialog';
import {
  RETRY_ORDER_STORAGE_KEY,
  type RetryOrderHandoff,
} from '@/lib/retryOrderHandoff';

interface BackendProduct {
  id: string | number;
  name: string;
  price: number;
  imageUrl?: string;
  stock: number;
}

interface CurrentUser {
  id?: string;
  email: string;
  loyaltyPoints?: number;
  role?: "CUSTOMER" | "STAFF";
}

function isRetryOrderSummary(value: unknown): value is RetryOrderSummary {
  if (typeof value !== 'object' || value === null) return false;

  const order = value as Record<string, unknown>;
  return (
    (typeof order.promotionCode === 'string' ||
      order.promotionCode === null) &&
    typeof order.promoDiscount === 'number' &&
    Number.isFinite(order.promoDiscount) &&
    typeof order.pointsRedeemed === 'number' &&
    Number.isInteger(order.pointsRedeemed) &&
    order.pointsRedeemed >= 0 &&
    typeof order.total === 'number' &&
    Number.isFinite(order.total)
  );
}

interface PaymentGatewaySession {
  orderId: string;
  name: string;
  transactionId: string;
  paymentUrl: string;
  qrCodeDataUrl: string | null;
}

const formatPrice = (value: number) =>
  new Intl.NumberFormat("vi-VN", {
    style: "currency",
    currency: "VND",
    maximumFractionDigits: 0,
  }).format(value);

function CartItemQuantityInput({
  itemId,
  quantity,
  updateQuantity,
  removeItem,
}: {
  itemId: string;
  quantity: number;
  updateQuantity: (id: string, quantity: number) => void;
  removeItem: (id: string) => void;
}) {
  const [val, setVal] = useState(String(quantity));

  useEffect(() => {
    setVal(String(quantity));
  }, [quantity]);

  return (
    <input
      type="number"
      min={1}
      value={val}
      onChange={(e) => {
        const nextVal = e.target.value;
        setVal(nextVal);
        const parsed = parseInt(nextVal, 10);
        if (!isNaN(parsed) && parsed > 0) {
          updateQuantity(itemId, parsed);
        }
      }}
      onBlur={() => {
        const parsed = parseInt(val, 10);
        if (isNaN(parsed) || parsed <= 0) {
          removeItem(itemId);
        } else {
          updateQuantity(itemId, parsed);
          setVal(String(parsed));
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.currentTarget.blur();
        }
      }}
      className="w-10 rounded border border-white/20 bg-white/10 py-0.5 text-center text-sm font-semibold text-white outline-none focus:border-[#f6d49a] focus:ring-1 focus:ring-[#f6d49a] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
    />
  );
}

const subscribeToHydration = () => () => {};
const getHydrationSnapshot = () => true;
const getServerHydrationSnapshot = () => false;

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = error.message;
    return Array.isArray(message)
      ? message.join(", ")
      : String(message ?? "");
  }
  return "";
}

async function fetchProducts(): Promise<BackendProduct[]> {
  const response = await fetch("http://localhost:3001/products", {
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new Error("Lỗi khi tải danh sách sản phẩm");
  }

  return response.json();
}

export default function Home() {
  const [products, setProducts] = useState<BackendProduct[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [productsError, setProductsError] = useState<string | null>(null);
  const hydrated = useSyncExternalStore(
    subscribeToHydration,
    getHydrationSnapshot,
    getServerHydrationSnapshot,
  );

  const items = useCartStore((state) => state.items);
  const removeItem = useCartStore((state) => state.removeItem);
  const updateQuantity = useCartStore((state) => state.updateQuantity);
  const totalItems = useCartStore((state) => state.totalItems);
  const totalPrice = useCartStore((state) => state.totalPrice);
  const addItem = useCartStore((state) => state.addItem);
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [outOfStockMessage, setOutOfStockMessage] = useState<string | null>(null);
  const [paymentFailedOrderId, setPaymentFailedOrderId] = useState<string | null>(null);
  // Nút nào đang được bấm (chỉ nút đó hiện "Đang xử lý...").
  const [failedOrderAction, setFailedOrderAction] = useState<
    'retry' | 'cancel' | null
  >(null);
  const [failedOrderError, setFailedOrderError] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  // Hộp thoại thông báo nội bộ, thay cho alert() của trình duyệt.
  const [dialog, setDialog] = useState<{
    title: string;
    description?: string;
    detail?: string;
    tone?: 'error' | 'success' | 'info';
    /** Hiện thêm nút sang trang Lịch sử đơn hàng. */
    historyLink?: boolean;
  } | null>(null);
  const [checkoutModalKey, setCheckoutModalKey] = useState(0);
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const clearCart = useCartStore((state) => state.clearCart);
  const [successOrderId, setSuccessOrderId] = useState<string | null>(null);
  const [pendingOrderId, setPendingOrderId] = useState<string | null>(null);
  const [retryOrder, setRetryOrder] = useState<RetryOrderSummary | null>(null);
  const [paymentGatewaySession, setPaymentGatewaySession] = useState<PaymentGatewaySession | null>(null);
  const [paymentReturnNotice, setPaymentReturnNotice] = useState<string | null>(null);
  
  const loadProducts = async () => {
    const data = await fetchProducts();
    setProducts(data);
    setProductsError(null);
  };

  /** Số ly còn lại của một món; undefined khi chưa tải xong danh sách. */
  const cartStockFor = (productId: string) =>
    products.find((product) => String(product.id) === productId)?.stock;

  /** Không cho bấm "+" vượt quá số ly còn làm được. */
  const capCartQuantity = (productId: string, next: number) => {
    const stock = cartStockFor(productId);
    return stock === undefined ? next : Math.min(next, Math.max(stock, 1));
  };

  /** Cảnh báo (không chặn) khi số lượng trong giỏ đã vượt tồn. */
  const cartStockWarning = (productId: string, quantity: number) => {
    const stock = cartStockFor(productId);
    if (stock === undefined || quantity <= stock) return null;
    return (
      <p className="mt-1 text-xs font-semibold text-[#f6d49a]">
        Món này chỉ còn số lượng giới hạn — hãy giảm số lượng trước khi đặt.
      </p>
    );
  };

  useEffect(() => {
    fetchProducts()
      .then((data) => {
        setProducts(data);
        setProductsError(null);
      })
      .catch((err) => {
        console.error("Lỗi fetch products:", err);
        setProductsError("Không thể tải thực đơn. Vui lòng thử tải lại trang.");
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    // Giữ idiom defer của dự án để không setState đồng bộ trong effect.
    void Promise.resolve().then(() => {
      const raw = sessionStorage.getItem(RETRY_ORDER_STORAGE_KEY);
      if (!raw) return;
      sessionStorage.removeItem(RETRY_ORDER_STORAGE_KEY);

      try {
        const parsed = JSON.parse(raw) as RetryOrderHandoff;
        if (typeof parsed.orderId !== 'string' || !isRetryOrderSummary(parsed)) {
          return;
        }
        setRetryOrder(parsed);
        setPendingOrderId(parsed.orderId);
        setCheckoutModalKey((key) => key + 1);
        setShowConfirmModal(true);
      } catch {
        // Dữ liệu bàn giao hỏng thì bỏ qua, khách về trang chủ bình thường.
      }
    });
  }, []);

  useEffect(() => {
    let active = true;
    const refreshProducts = () => {
      if (document.visibilityState !== 'visible') return;

      void fetchProducts()
        .then((data) => {
          if (!active) return;
          setProducts(data);
          setProductsError(null);
        })
        .catch((err) => {
          console.error('Không thể làm mới số lượng sản phẩm:', err);
          if (active) {
            setProductsError(
              'Không thể cập nhật số lượng sản phẩm mới. Vui lòng tải lại trang.',
            );
          }
        });
    };

    window.addEventListener('focus', refreshProducts);
    window.addEventListener('pageshow', refreshProducts);
    document.addEventListener('visibilitychange', refreshProducts);
    const intervalId = window.setInterval(refreshProducts, 5_000);
    return () => {
      active = false;
      window.removeEventListener('focus', refreshProducts);
      window.removeEventListener('pageshow', refreshProducts);
      document.removeEventListener('visibilitychange', refreshProducts);
      window.clearInterval(intervalId);
    };
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      const token = sessionStorage.getItem('accessToken');
      const userStr = sessionStorage.getItem('currentUser');
      if (!active || !token || !userStr) return;

      try {
        setCurrentUser(JSON.parse(userStr) as CurrentUser);
      } catch {
        sessionStorage.removeItem('currentUser');
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const returnUrl = new URL(window.location.href);
    const returnStatus = returnUrl.searchParams.get('vnpayReturn');
    if (!returnStatus) return;

    const orderId = returnUrl.searchParams.get('orderId');
    returnUrl.searchParams.delete('vnpayReturn');
    returnUrl.searchParams.delete('orderId');
    window.history.replaceState(
      {},
      '',
      `${returnUrl.pathname}${returnUrl.search}${returnUrl.hash}`,
    );

    if (!['pending', 'paid', 'failed'].includes(returnStatus) || !orderId) {
      // Hoãn setState sang microtask: effect chỉ đọc query string, tránh render
      // dây chuyền ngay trong thân effect (rule react-hooks/set-state-in-effect).
      void Promise.resolve().then(() =>
        setPaymentReturnNotice(
          'Không xác minh được giao dịch VNPAY. Vui lòng kiểm tra lịch sử đơn hàng.',
        ),
      );
      return;
    }

    if (returnStatus === 'paid') {
      void Promise.resolve().then(() => {
        clearCart();
        setPendingOrderId(null);
        setPaymentReturnNotice(null);
        setSuccessOrderId(orderId);
      });
      // loadProducts() cũng gọi setState nên phải gọi trong microtask, không
      // gọi trực tiếp trong thân effect.
      void Promise.resolve()
        .then(() => loadProducts())
        .catch((error) => {
          console.error('Không thể tải lại tồn kho sau thanh toán:', error);
          setProductsError(
            'Thanh toán thành công nhưng chưa cập nhật được tồn kho. Vui lòng tải lại trang.',
          );
        });
      return;
    }

    if (returnStatus === 'failed') {
      void Promise.resolve().then(() => {
        setPendingOrderId(null);
        setPaymentReturnNotice(null);
        setPaymentFailedOrderId(orderId);
      });
      return;
    }

    let active = true;
    let timeoutId: ReturnType<typeof setTimeout>;
    let attempts = 0;
    void Promise.resolve().then(() => {
      if (active) {
        setPaymentReturnNotice('Đang xác nhận kết quả thanh toán từ VNPAY...');
      }
    });

    const checkPaymentStatus = async () => {
      if (!active) return;
      const token = sessionStorage.getItem('accessToken');
      if (!token) {
        setPaymentReturnNotice(
          'Không tìm thấy phiên đăng nhập để kiểm tra giao dịch. Vui lòng đăng nhập lại.',
        );
        return;
      }

      try {
        const response = await fetch(
          `http://localhost:3001/payments/orders/${encodeURIComponent(orderId)}/status`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        const status = await response.json();
        if (!response.ok) {
          throw new Error(
            Array.isArray(status.message)
              ? status.message.join(', ')
              : status.message || 'Không thể kiểm tra trạng thái thanh toán.',
          );
        }
        if (!active) return;

        if (status.paymentStatus === 'PAID' || status.orderStatus === 'PAID') {
          clearCart();
          setPendingOrderId(null);
          setPaymentReturnNotice(null);
          setSuccessOrderId(orderId);
          void loadProducts().catch((error) => {
            console.error('Không thể tải lại tồn kho sau thanh toán:', error);
            setProductsError(
              'Thanh toán thành công nhưng chưa cập nhật được tồn kho. Vui lòng tải lại trang.',
            );
          });
          return;
        }

        if (
          status.paymentStatus === 'PAYMENT_FAILED' ||
          status.orderStatus === 'PAYMENT_FAILED'
        ) {
          setPendingOrderId(null);
          setPaymentReturnNotice(null);
          setPaymentFailedOrderId(orderId);
          return;
        }
      } catch (error) {
        console.error('Lỗi kiểm tra kết quả thanh toán VNPAY:', error);
      }

      attempts += 1;
      if (attempts >= 60) {
        setPaymentReturnNotice(
          'VNPAY chưa gửi kết quả về kịp. Đơn hàng vẫn đang chờ xác nhận; vui lòng tải lại trang sau ít phút.',
        );
        return;
      }
      timeoutId = setTimeout(checkPaymentStatus, 2000);
    };

    void checkPaymentStatus();
    return () => {
      active = false;
      clearTimeout(timeoutId);
    };
  }, [clearCart]);

  const handleLogout = () => {
    sessionStorage.removeItem('accessToken');
    sessionStorage.removeItem('currentUser');
    clearCart();
    setCurrentUser(null);
  };

  const handleCheckoutClick = () => {
    if (cartList.length === 0) {
      setDialog({
        title: 'Giỏ hàng đang trống',
        description: 'Vui lòng chọn món trước khi tiến hành đặt hàng.',
        tone: 'info',
      });
      return;
    }

    const token = sessionStorage.getItem('accessToken');
    if (!token) {
      setShowAuthModal(true);
      return;
    }

    setPendingOrderId(null);
    setRetryOrder(null);
    setCheckoutError(null);
    setCheckoutModalKey((key) => key + 1);
    setShowConfirmModal(true);
  };
  
  const handleConfirmOrder = async (
    method: 'CARD',
    promotionCode?: string,
    pointsRedeemed = 0,
  ) => {
    const token = sessionStorage.getItem('accessToken');
    if (!token) {
      setShowConfirmModal(false);
      setShowAuthModal(true);
      return;
    }

    setIsCheckingOut(true);
    setCheckoutError(null);
    try {
      let orderId = pendingOrderId;
      if (!orderId) {
        const orderPayload = {
          items: items.map((item) => ({
            productId: item.productId,
            size: item.size,
            topping: Array.isArray(item.topping) && item.topping.length > 0 ? item.topping : undefined,
            qty: item.quantity,
          })),
          promotionCode: promotionCode || undefined,
          pointsRedeemed,
        };

        const orderRes = await fetch('http://localhost:3001/orders', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(orderPayload),
        });

        const orderData = await orderRes.json();
        if (!orderRes.ok) {
          throw new Error(orderData.message || 'Tạo đơn hàng thất bại');
        }

        orderId = String(orderData.id);
        setPendingOrderId(orderId);
      }

      // 2. Gửi yêu cầu khởi tạo thanh toán sang cổng thanh toán thử nghiệm.
      const paymentRes = await fetch('http://localhost:3001/payments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify({
          orderId,
          method: method,
        }),
      });

      const paymentData = await paymentRes.json();

      if (!paymentRes.ok || !paymentData.success) {
        const paymentMessage = Array.isArray(paymentData.message)
          ? paymentData.message.join(', ')
          : String(paymentData.message || 'Không thể khởi tạo thanh toán');
        throw new Error(paymentMessage);
      }

      setShowConfirmModal(false);
      if (paymentData.status === 'PAYMENT_FAILED') {
        setPendingOrderId(null);
        setRetryOrder(null);
        setPaymentFailedOrderId(orderId);
        return;
      }
      if (!paymentData.gateway) {
        throw new Error('Cổng thanh toán chưa trả về thông tin giao dịch');
      }

      setPaymentGatewaySession({
        ...paymentData.gateway,
        orderId,
      });
    } catch (err: unknown) {
      const message = getErrorMessage(err);
      if (/stock|tồn kho|hết hàng|hết sản phẩm/i.test(message)) {
        setShowConfirmModal(false);
        setPendingOrderId(null);
        setOutOfStockMessage(message);
        try {
          await loadProducts();
        } catch (refreshError) {
          console.error("Không thể cập nhật tồn kho mới:", refreshError);
          setProductsError(
            "Không thể cập nhật tồn kho mới. Vui lòng tải lại trang.",
          );
        }
      } else {
        console.error('Không thể khởi tạo thanh toán:', message);
        setCheckoutError(
          'Không thể khởi tạo thanh toán cho đơn này. Vui lòng thử lại.',
        );
      }
    } finally {
      setIsCheckingOut(false);
    }
  };

  /** Hỏi lại trạng thái thật của đơn: tab khác có thể đã hủy/thanh toán đơn này. */
  const fetchOrderStatus = async (
    orderId: string,
    token: string,
  ): Promise<string | null> => {
    try {
      const response = await fetch('http://localhost:3001/orders/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) return null;
      const orders = (await response.json()) as Array<{
        id: string;
        status: string;
      }>;
      return orders.find((order) => order.id === orderId)?.status ?? null;
    } catch (error) {
      console.error('Không kiểm tra được trạng thái đơn hàng:', error);
      return null;
    }
  };

  const updateFailedOrder = async (action: 'retry-payment' | 'cancel') => {
    if (!paymentFailedOrderId) return;

    const token = sessionStorage.getItem('accessToken');
    if (!token) {
      setPaymentFailedOrderId(null);
      setShowAuthModal(true);
      return;
    }

    const orderId = paymentFailedOrderId;
    const closeFailedModal = () => {
      setPaymentFailedOrderId(null);
      setPendingOrderId(null);
      setRetryOrder(null);
    };

    setFailedOrderAction(action === 'retry-payment' ? 'retry' : 'cancel');
    setFailedOrderError(null);
    try {
      const response = await fetch(
        `http://localhost:3001/orders/${orderId}/${action}`,
        {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        // Message của backend là quy tắc nội bộ, không hiển thị cho khách.
        // 4xx = đơn đã đổi trạng thái ở nơi khác (bình thường) → chỉ cảnh báo gọn.
        // 5xx = máy chủ lỗi thật → log lỗi để còn truy vết.
        const logDetail = {
          status: response.status,
          action,
          orderId,
          message: (data as { message?: string | string[] }).message,
        };
        if (response.status >= 500) {
          console.error('[failed-order] Máy chủ lỗi khi cập nhật đơn:', logDetail);
        } else {
          console.warn('[failed-order] Yêu cầu bị từ chối:', logDetail);
        }
        const status = await fetchOrderStatus(orderId, token);

        if (status === 'CANCELLED') {
          closeFailedModal();
          setDialog({
            title: 'Đơn hàng đã được hủy',
            description:
              'Đơn này đã được hủy trước đó, có thể ở một tab khác. Vui lòng kiểm tra Lịch sử đơn hàng.',
            detail: `Mã đơn: ${orderId}`,
            tone: 'info',
            historyLink: true,
          });
          return;
        }

        if (status === 'PAID') {
          closeFailedModal();
          setDialog({
            title: 'Đơn hàng đã được thanh toán',
            description:
              'Giao dịch của đơn này đã hoàn tất trước đó. Vui lòng kiểm tra Lịch sử đơn hàng.',
            detail: `Mã đơn: ${orderId}`,
            tone: 'success',
            historyLink: true,
          });
          return;
        }

        setFailedOrderError(
          action === 'retry-payment'
            ? 'Không thể thử lại đơn này ngay bây giờ. Vui lòng kiểm tra Lịch sử đơn hàng hoặc thử lại sau.'
            : 'Không thể hủy đơn này ngay bây giờ. Vui lòng kiểm tra Lịch sử đơn hàng hoặc thử lại sau.',
        );
        return;
      }

      if (action === 'retry-payment') {
        if (!isRetryOrderSummary(data)) {
          setFailedOrderError(
            'Không nhận được thông tin đơn hàng để thử thanh toán lại. Vui lòng kiểm tra Lịch sử đơn hàng.',
          );
          return;
        }
        setRetryOrder(data);
        setPendingOrderId(orderId);
        setCheckoutModalKey((key) => key + 1);
        setPaymentFailedOrderId(null);
        setShowConfirmModal(true);
      } else {
        closeFailedModal();
        setDialog({
          title: 'Đã hủy đơn hàng',
          description:
            'Đơn hàng đã được hủy. Bạn có thể đặt lại đơn mới bất cứ lúc nào.',
          detail: `Mã đơn: ${orderId}`,
          tone: 'success',
          historyLink: true,
        });
      }
    } catch (error) {
      console.error('Lỗi cập nhật đơn thanh toán thất bại:', error);
      setFailedOrderError(
        'Không thể kết nối tới hệ thống. Vui lòng kiểm tra kết nối mạng và thử lại.',
      );
    } finally {
      setFailedOrderAction(null);
    }
  };

  const itemCount = hydrated ? totalItems() : 0;
  const subtotal = hydrated ? totalPrice() : 0;
  const cartList = hydrated ? items : [];
  const scrollToCart = () => {
  const el = document.getElementById("cart-sidebar");
    if (el) {
      el.scrollIntoView({ behavior: "smooth" });
    }
  };
  const handleCancelPendingOrder = async () => {
    if (pendingOrderId) {
      try {
        const token = sessionStorage.getItem('accessToken');
        if (token) {
          await fetch(`http://localhost:3001/orders/${pendingOrderId}/cancel`, {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${token}`,
            },
          });
        }
      } catch (err) {
        console.error('Lỗi khi hủy đơn hàng chờ:', err);
      } finally {
        // Đặt lại state sau khi hủy
        setPendingOrderId(null);
      }
    }
    setRetryOrder(null);
    setShowConfirmModal(false);
  };

  const handleClosePaymentQr = () => {
    setPaymentGatewaySession(null);
    void handleCancelPendingOrder();
  };


  return (
    <div className="min-h-screen bg-[#f7f2eb] text-stone-900">
      <header className="sticky top-0 z-20 border-b border-stone-200/80 bg-[#f7f2eb]/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#1b120d] text-[#f6d49a] shadow-sm">
              <Coffee size={22} />
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-stone-500">
                BrewLite
              </p>
              <h1 className="text-lg font-semibold text-stone-900">Coffee House</h1>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={scrollToCart}
              className="flex items-center gap-2 rounded-full bg-[#1b120d] px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-[#2a1b12]"
            >
              <ShoppingBag size={18} />
              <span>Giỏ hàng</span>
              {itemCount > 0 && (
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[#f6d49a] px-1 text-xs font-bold text-stone-900 animate-in fade-in zoom-in-75">
                  {itemCount}
                </span>
              )}
            </button>
            <UserNav
              currentUser={currentUser}
              onOpenAuthModal={() => setShowAuthModal(true)}
              onLogout={handleLogout}
            />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <section>
          <div className="bg-[#1d1917] p-6 text-white shadow-[0_20px_60px_rgba(26,22,17,0.18)] sm:p-8">
            <h2 className="max-w-2xl text-4xl font-bold tracking-tight sm:text-5xl">
              Đặt đồ uống
              <span className="block text-[#f6d49a]">theo phong cách của bạn</span>
            </h2>

            <p className="mt-4 max-w-2xl text-sm leading-7 text-stone-300 sm:text-base">
              Khám phá các món cà phê, trà và thức uống đá xay được pha theo phong cách hiện đại,
              chuẩn vị và tiết kiệm thời gian ở mọi lúc trong ngày.
            </p>
          </div>
        </section>

        <section className="mt-8 grid gap-6 xl:grid-cols-[2.2fr_0.8fr]">
          {/* Lưới sản phẩm */}
          <div className="min-h-[400px]">
            {/* 1. LOADING STATE */}
            {loading && (
              <div className="flex h-72 flex-col items-center justify-center gap-3 rounded-2xl border border-stone-200 bg-white text-stone-500">
                <Loader2 className="h-8 w-8 animate-spin text-[#1d1917]" />
                <p className="text-sm font-medium">Đang tải thực đơn đồ uống...</p>
              </div>
            )}
            {productsError && (
              <InlineAlert className="mb-4" message={productsError} />
            )}
            {paymentReturnNotice && (
              <InlineAlert
                className="mb-4"
                message={paymentReturnNotice}
                tone="info"
              />
            )}

            {/* 2. EMPTY STATE */}
            {!loading && products.length === 0 && (
              <div className="flex h-72 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-stone-300 bg-white p-6 text-center">
                <Coffee className="h-10 w-10 text-stone-400" />
                <p className="text-base font-semibold text-stone-700">Chưa có món nào trong thực đơn</p>
                <p className="text-xs text-stone-500">Vui lòng kiểm tra lại kết nối backend hoặc nạp dữ liệu seed.</p>
              </div>
            )}

            {/* 3. DỮ LIỆU THỰC TẾ TỪ API */}
            {!loading && products.length > 0 && (
              <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
                {products.map((product) => (
                  <article
                    key={product.id}
                    className="group flex flex-col border border-stone-200 bg-white shadow-[0_16px_30px_rgba(17,12,12,0.04)]"
                  >
                    <Link href={`/products/${product.id}`} className="block overflow-hidden">
                      <div className="relative h-40 overflow-hidden bg-[#f7f2eb]">
                        <Image
                          src={product.imageUrl || "/images/brew-latte.png"}
                          alt={`Minh họa ${product.name}`}
                          fill
                          sizes="(max-width: 640px) 100vw, (max-width: 1280px) 50vw, 33vw"
                          className="object-cover object-center drop-shadow-lg transition duration-300 group-hover:scale-105"
                        />
                      </div>
                    </Link>

                    <div className="flex flex-1 flex-col p-4">
                      <Link href={`/products/${product.id}`}>
                        <h3 className="mt-3 text-xl font-semibold text-stone-900 transition hover:text-amber-800">{product.name}</h3>
                      </Link>
                      <p className="mt-2 text-sm leading-6 text-stone-600">
                        Hương vị nguyên bản, chuẩn phong cách BrewLite.
                      </p>

                      <div className="mt-auto flex items-end justify-between pt-4">
                        <div>
                          <p className="text-[11px] tracking-[0.08em] text-stone-500">Giá</p>
                          <p className="text-2xl font-bold text-stone-900">{formatPrice(product.price)}</p>
                          <p className={`mt-1 text-xs ${product.stock <= 0 ? "font-semibold text-red-600" : product.stock <= 10 ? "font-semibold text-amber-700" : "text-emerald-700"}`}>
                            {product.stock <= 0
                              ? "Hết hàng"
                              : product.stock <= 10
                                ? "Sắp hết hàng"
                                : "Còn hàng"}
                          </p>
                        </div>

                        <button
                          type="button"
                          disabled={product.stock <= 0}
                          aria-label={product.stock <= 0 ? `${product.name} hết hàng` : `Thêm ${product.name} vào giỏ`}
                          onClick={() =>
                            addItem({
                              productId: String(product.id),
                              name: product.name,
                              size: "M",
                              unitPrice: product.price,
                              quantity: 1,
                            })
                          }
                          className="flex h-11 w-11 items-center justify-center rounded-full bg-[#1d1917] text-white shadow-sm transition hover:bg-[#332d29] disabled:cursor-not-allowed disabled:bg-stone-300"
                        >
                          <Plus size={18} />
                        </button>

                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>

          {/* Sidebar Giỏ hàng — dùng Zustand store thật */}
          <aside id="cart-sidebar" className="bg-[#1d1917] p-5 text-white shadow-[0_18px_50px_rgba(17,12,12,0.18)]">
            <div className="flex items-center justify-between">
              <h3 className="text-xl font-semibold">Giỏ hàng</h3>
              <span className="rounded-full bg-white/8 px-2.5 py-1 text-xs font-medium text-[#f6d49a]">
                {itemCount} món
              </span>
            </div>

            <div className="mt-5 space-y-4">
              {cartList.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/15 bg-white/5 p-4 text-sm text-stone-300">
                  Giỏ hàng trống
                </div>
              ) : (
                cartList.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/5 p-3"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-white">{item.name}</p>
                      <p className="mt-1 text-sm text-stone-300">
                        Size {item.size}
                        {item.topping?.length ? ` • ${item.topping.join(", ")}` : ""}
                      </p>
                      {cartStockWarning(item.productId, item.quantity)}
                      <div className="mt-2 flex items-center gap-2">
                      {/* Nút Giảm (-) */}
                      <button
                        type="button"
                        aria-label={`Giảm số lượng ${item.name}`}
                        onClick={() => updateQuantity(item.id, Math.max(1, item.quantity - 1))}
                        className="flex h-6 w-6 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20 select-none active:scale-95"
                      >
                        <Minus size={12} />
                      </button>

                      {/* Ô số ở giữa: vừa hiển thị, vừa click vào nhập số được ngay */}
                      <CartItemQuantityInput
                        itemId={item.id}
                        quantity={item.quantity}
                        updateQuantity={updateQuantity}
                        removeItem={removeItem}
                      />

                      {/* Nút Tăng (+) */}
                      <button
                        type="button"
                        aria-label={`Tăng số lượng ${item.name}`}
                        onClick={() =>
                          updateQuantity(
                            item.id,
                            capCartQuantity(item.productId, item.quantity + 1),
                          )
                        }
                        className="flex h-6 w-6 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20 select-none active:scale-95"
                      >
                        <Plus size={12} />
                      </button>

                      {/* Nút Xóa */}
                      <button
                        type="button"
                        aria-label={`Xóa ${item.name}`}
                        onClick={() => removeItem(item.id)}
                        className="ml-1 flex h-6 w-6 items-center justify-center rounded-full text-stone-400 transition hover:bg-white/10 hover:text-red-300"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                    </div>
                    <p className="shrink-0 font-semibold text-[#f6d49a]">
                      {formatPrice(item.quantity * item.unitPrice)}
                    </p>
                  </div>
                ))
              )}
            </div>

            <div className="mt-6 space-y-3 border-t border-white/10 pt-4 text-sm text-stone-300">
              <div className="flex items-center justify-between text-base font-semibold text-white">
                <span>Tổng cộng</span>
                <span>{formatPrice(subtotal)}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleCheckoutClick}
              disabled={cartList.length === 0}
              className="mt-6 w-full rounded-full bg-[#f6d49a] px-4 py-3 text-sm font-semibold text-stone-900 transition hover:bg-[#f3c56d] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
            >
              Tiến hành thanh toán
            </button>
          </aside>
        </section>
      </main>
      <AuthModal
        isOpen={showAuthModal}
        onClose={() => setShowAuthModal(false)}
        onSuccess={(token, user) => {
          clearCart();
          setCurrentUser(user);
        }}
      />
      <OrderSuccessModal
        orderId={successOrderId}
        onClose={() => setSuccessOrderId(null)}
      />
      <CheckoutConfirmModal
        key={checkoutModalKey}
        isOpen={showConfirmModal}
        onClose={handleCancelPendingOrder}
        onConfirm={handleConfirmOrder}
        items={retryOrder?.items ?? cartList}
        totalPrice={subtotal}
        loyaltyPoints={currentUser?.loyaltyPoints}
        retryOrder={retryOrder}
        loading={isCheckingOut}
        lockPromotion={Boolean(pendingOrderId)}
        error={checkoutError}
      />
      <OutOfStockModal
        isOpen={outOfStockMessage !== null}
        message={outOfStockMessage ?? ''}
        onClose={() => setOutOfStockMessage(null)}
      />
      <PaymentFailedModal
        orderId={paymentFailedOrderId}
        pendingAction={failedOrderAction}
        error={failedOrderError}
        onRetry={() => updateFailedOrder('retry-payment')}
        onCancel={() => updateFailedOrder('cancel')}
      />
      <NoticeDialog
        isOpen={dialog !== null}
        title={dialog?.title ?? ''}
        description={dialog?.description}
        detail={dialog?.detail}
        tone={dialog?.tone}
        actions={[
          {
            label: 'Đóng',
            variant: 'secondary',
            onClick: () => setDialog(null),
          },
          ...(dialog?.historyLink
            ? [
                {
                  label: 'Xem lịch sử đơn hàng',
                  href: '/orders',
                  variant: 'primary' as const,
                },
              ]
            : []),
        ]}
        onClose={() => setDialog(null)}
      />
      <PaymentQrModal
        key={paymentGatewaySession?.transactionId ?? 'no-payment-session'}
        session={paymentGatewaySession}
        onClose={handleClosePaymentQr}
        onConfirmed={(orderId) => {
          clearCart();
          setPendingOrderId(null);
          setRetryOrder(null);
          setPaymentGatewaySession(null);
          setSuccessOrderId(orderId);
          void loadProducts().catch((refreshError) => {
            console.error(
              'Thanh toán thành công nhưng không tải lại được tồn kho:',
              refreshError,
            );
            setProductsError(
              'Thanh toán thành công nhưng chưa cập nhật được tồn kho. Vui lòng tải lại trang.',
            );
          });
        }}
        onFailed={(orderId) => {
          setPendingOrderId(null);
          setRetryOrder(null);
          setPaymentGatewaySession(null);
          setPaymentFailedOrderId(orderId);
          void loadProducts().catch((refreshError) => {
            console.error(
              'Không thể cập nhật tồn kho sau khi thanh toán thất bại:',
              refreshError,
            );
            setProductsError(
              'Không thể cập nhật tồn kho. Vui lòng tải lại trang.',
            );
          });
        }}
      />
    </div>
  );
}
