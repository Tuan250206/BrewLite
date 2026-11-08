'use client';

import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Boxes, Coffee, LayoutDashboard, LogOut, Package, Tag } from 'lucide-react';
import { useNow } from '@/hooks/useCountdown';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import InventoryManager from '@/components/staff/InventoryManager';
import RecipeManager from '@/components/staff/RecipeManager';

type Section = 'home' | 'orders' | 'promotions' | 'inventory' | 'recipes';
type OrderStatus =
  | 'PENDING'
  | 'PAID'
  | 'PREPARING'
  | 'READY'
  | 'COMPLETED'
  | 'PAYMENT_FAILED'
  | 'CANCELLED';

const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING: 'Chờ thanh toán',
  PAID: 'Đã thanh toán',
  PREPARING: 'Đang pha chế',
  READY: 'Sẵn sàng nhận',
  COMPLETED: 'Hoàn thành',
  PAYMENT_FAILED: 'Thanh toán thất bại',
  CANCELLED: 'Đã hủy',
};

const NEXT_ORDER_STATUSES: Partial<Record<OrderStatus, OrderStatus>> = {
  PAID: 'PREPARING',
  PREPARING: 'READY',
  READY: 'COMPLETED',
};

// Tab lọc ở trang nhân viên. Không có PENDING/PAYMENT_FAILED vì hai trạng thái
// đó luôn bị ẩn (cron tự dọn sau khi quá hạn thanh toán / quá hạn lưu trữ).
type OrderTab = 'ALL' | OrderStatus;

const STAFF_ORDER_TABS: OrderTab[] = [
  'ALL',
  'PAID',
  'PREPARING',
  'READY',
  'COMPLETED',
  'CANCELLED',
];

/** Khoá localStorage nhớ tab đang xem của nhân viên. */
const STAFF_ORDER_TAB_STORAGE_KEY = 'brew:staff-order-tab';

/** Nhân viên chỉ hủy được đơn PAID trong 15 phút đầu, khớp với backend. */
const STAFF_CANCEL_WINDOW_MS = 15 * 60 * 1000;

interface OrderItem {
  id: string;
  size: string;
  topping: string | null;
  qty: number;
  lineTotal: number;
  product: { name: string };
}

interface StaffOrder {
  id: string;
  status: OrderStatus;
  total: number;
  createdAt: string;
  user: { email: string } | null;
  items: OrderItem[];
}

interface Promotion {
  id: string;
  code: string;
  description: string;
  discountPercent: number;
  minimumOrderAmount: number;
  startsAt: string;
  expiresAt: string;
  isActive: boolean;
}

interface PromotionForm {
  code: string;
  description: string;
  discountPercent: string;
  minimumOrderAmount: string;
  startsAt: string;
  expiresAt: string;
  isActive: boolean;
}

const emptyPromotion: PromotionForm = {
  code: '',
  description: '',
  discountPercent: '10',
  minimumOrderAmount: '0',
  startsAt: '',
  expiresAt: '',
  isActive: true,
};

const formatMoney = (value: number) =>
  new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(value);

const formatDate = (value: string) =>
  new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));

const toDateTimeLocal = (value: string) => {
  const date = new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
};

async function getErrorMessage(response: Response) {
  const data = await response.json().catch(() => null);
  const message = data?.message;
  return Array.isArray(message)
    ? message.join(', ')
    : message || 'Có lỗi xảy ra. Vui lòng thử lại.';
}

export default function StaffDashboardPage() {
  const router = useRouter();
  const [section, setSection] = useState<Section>('home');
  const [staffEmail, setStaffEmail] = useState('');
  const [token, setToken] = useState('');
  const [authChecked, setAuthChecked] = useState(false);
  const [orders, setOrders] = useState<StaffOrder[]>([]);
  const [orderTab, setOrderTab] = useState<OrderTab>('PAID');
  const [selectedOrder, setSelectedOrder] = useState<StaffOrder | null>(null);
  // Tick 5 giây là đủ cho cửa sổ hủy 15 phút mà không re-render bảng liên tục.
  const now = useNow(5000);
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState<PromotionForm>(emptyPromotion);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Hộp thoại xác nhận nội bộ, thay cho window.confirm().
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    description?: string;
    confirmLabel?: string;
    onConfirm: () => void;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      const savedToken = localStorage.getItem('accessToken');
      const savedUser = localStorage.getItem('currentUser');
      if (!savedToken || !savedUser) {
        router.replace('/staff/login');
        setAuthChecked(true);
        return;
      }

      try {
        const user = JSON.parse(savedUser) as { email?: string; role?: string };
        if (user.role !== 'STAFF') {
          localStorage.removeItem('accessToken');
          localStorage.removeItem('currentUser');
          router.replace('/staff/login');
          setAuthChecked(true);
          return;
        }
        if (active) {
          setStaffEmail(user.email ?? '');
          setToken(savedToken);
          setAuthChecked(true);
        }
      } catch {
        localStorage.removeItem('accessToken');
        localStorage.removeItem('currentUser');
        router.replace('/staff/login');
        setAuthChecked(true);
      }
    });
    return () => {
      active = false;
    };
  }, [router]);

  // Nhớ tab đang xem qua các lần F5. Đọc trong effect + defer để không lệch
  // markup khi Next prerender (lúc đó chưa có localStorage).
  useEffect(() => {
    void Promise.resolve().then(() => {
      const saved = localStorage.getItem(STAFF_ORDER_TAB_STORAGE_KEY);
      if (saved && STAFF_ORDER_TABS.includes(saved as OrderTab)) {
        setOrderTab(saved as OrderTab);
      }
    });
  }, []);

  const requestHeaders = useCallback(
    () => ({
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    }),
    [token],
  );

  const loadOrders = useCallback(async () => {
    const response = await fetch('http://localhost:3001/orders/admin/all', {
      headers: requestHeaders(),
    });
    if (!response.ok) throw new Error(await getErrorMessage(response));
    setOrders(await response.json());
  }, [requestHeaders]);

  const selectOrderTab = (tab: OrderTab) => {
    setOrderTab(tab);
    localStorage.setItem(STAFF_ORDER_TAB_STORAGE_KEY, tab);
  };

  // Cửa sổ hủy đơn trôi theo thời gian thực; `now` null ở lần render đầu nên
  // nút tạm khoá cho tới khi đồng hồ chạy.
  const canCancelOrder = (order: StaffOrder) =>
    now !== null &&
    now - new Date(order.createdAt).getTime() <= STAFF_CANCEL_WINDOW_MS;

  const updateOrderStatus = async (order: StaffOrder, status: OrderStatus) => {
    setUpdatingOrderId(order.id);
    setError('');
    try {
      const response = await fetch(
        `http://localhost:3001/orders/admin/${order.id}/status`,
        {
          method: 'PATCH',
          headers: requestHeaders(),
          body: JSON.stringify({ status }),
        },
      );
      if (!response.ok) throw new Error(await getErrorMessage(response));

      setOrders((currentOrders) =>
        currentOrders.map((currentOrder) =>
          currentOrder.id === order.id
            ? { ...currentOrder, status }
            : currentOrder,
        ),
      );
      setSelectedOrder((currentOrder) =>
        currentOrder?.id === order.id
          ? { ...currentOrder, status }
          : currentOrder,
      );
    } catch (updateError) {
      setError(
        updateError instanceof Error
          ? updateError.message
          : 'Không thể cập nhật trạng thái đơn hàng.',
      );
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const loadPromotions = useCallback(async () => {
    const response = await fetch('http://localhost:3001/promotions', {
      headers: requestHeaders(),
    });
    if (!response.ok) throw new Error(await getErrorMessage(response));
    setPromotions(await response.json());
  }, [requestHeaders]);

  useEffect(() => {
    if (!authChecked || !token) return;
    if (section === 'home' || section === 'inventory' || section === 'recipes') return;
    let active = true;
    const load = section === 'orders' ? loadOrders : loadPromotions;
    void Promise.resolve().then(async () => {
      if (!active) return;
      setLoading(true);
      setError('');
      try {
        await load();
      } catch (loadError: unknown) {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'Không thể tải dữ liệu quản trị.',
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [authChecked, section, token, loadOrders, loadPromotions]);

  const logout = () => {
    localStorage.removeItem('accessToken');
    localStorage.removeItem('currentUser');
    router.replace('/staff/login');
  };

  const resetPromotionForm = () => {
    setForm(emptyPromotion);
    setEditingId(null);
  };

  const editPromotion = (promotion: Promotion) => {
    setEditingId(promotion.id);
    setForm({
      code: promotion.code,
      description: promotion.description,
      discountPercent: String(promotion.discountPercent),
      minimumOrderAmount: String(promotion.minimumOrderAmount ?? 0),
      startsAt: toDateTimeLocal(promotion.startsAt),
      expiresAt: toDateTimeLocal(promotion.expiresAt),
      isActive: promotion.isActive,
    });
  };

  const savePromotion = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        ...form,
        discountPercent: Number(form.discountPercent),
        minimumOrderAmount: Number(form.minimumOrderAmount),
        startsAt: new Date(form.startsAt).toISOString(),
        expiresAt: new Date(form.expiresAt).toISOString(),
      };
      const response = await fetch(
        `http://localhost:3001/promotions${editingId ? `/${editingId}` : ''}`,
        {
          method: editingId ? 'PATCH' : 'POST',
          headers: requestHeaders(),
          body: JSON.stringify(payload),
        },
      );
      if (!response.ok) throw new Error(await getErrorMessage(response));
      resetPromotionForm();
      await loadPromotions();
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : 'Không thể lưu khuyến mãi.',
      );
    } finally {
      setSaving(false);
    }
  };

  const deletePromotion = async (promotion: Promotion) => {
    setError('');
    try {
      const response = await fetch(
        `http://localhost:3001/promotions/${promotion.id}`,
        { method: 'DELETE', headers: requestHeaders() },
      );
      if (!response.ok) throw new Error(await getErrorMessage(response));
      await loadPromotions();
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : 'Không thể xóa khuyến mãi.',
      );
    }
  };

  /** Hỏi xác nhận trước khi xóa khuyến mãi. */
  const requestDeletePromotion = (promotion: Promotion) => {
    setConfirmAction({
      title: `Xóa mã khuyến mãi ${promotion.code}?`,
      description:
        'Mã đã xóa sẽ không áp dụng được cho đơn mới. Các đơn đã đặt vẫn giữ nguyên giảm giá.',
      confirmLabel: 'Xóa mã',
      onConfirm: () => {
        void deletePromotion(promotion);
      },
    });
  };

  if (!authChecked || !token) {
    return (
      <div className="flex min-h-screen items-center justify-center text-stone-600">
        Đang kiểm tra quyền truy cập...
      </div>
    );
  }

  const navigation: { id: Section; label: string; icon: typeof Coffee }[] = [
    { id: 'home', label: 'Trang chủ', icon: LayoutDashboard },
    { id: 'orders', label: 'Quản lý đơn hàng', icon: Package },
    { id: 'promotions', label: 'Quản lý khuyến mãi', icon: Tag },
    { id: 'inventory', label: 'Quản lý kho', icon: Boxes },
    { id: 'recipes', label: 'Quản lý công thức & giá cả', icon: BookOpen },
  ];

  return (
    <div className="min-h-screen bg-[#f7f2eb] text-stone-900 md:flex">
      <aside className="flex w-full flex-col bg-[#1b120d] p-5 text-white md:min-h-screen md:w-64">
        <div className="mb-8 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#f6d49a] text-[#1b120d]">
            <Coffee size={22} />
          </span>
          <span>
            <span className="block text-[10px] uppercase tracking-[0.22em] text-stone-400">
              BrewLite
            </span>
            <span className="font-semibold">Quản trị cửa hàng</span>
          </span>
        </div>

        <nav className="flex gap-2 overflow-x-auto md:flex-col">
          {navigation.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setSection(id);
                setError('');
              }}
              className={`flex shrink-0 items-center gap-3 px-4 py-3 text-left text-sm transition ${
                section === id
                  ? 'bg-[#f6d49a] font-semibold text-[#1b120d]'
                  : 'text-stone-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Icon size={18} />
              {label}
            </button>
          ))}
        </nav>

        <div className="mt-6 flex items-center justify-between border-t border-white/10 pt-4 md:mt-auto">
          <div className="min-w-0">
            <p className="text-xs text-stone-400">Đang đăng nhập</p>
            <p className="truncate text-sm font-medium">{staffEmail}</p>
          </div>
          <button
            type="button"
            onClick={logout}
            aria-label="Đăng xuất"
            className="p-2 text-stone-300 hover:bg-white/10 hover:text-white"
          >
            <LogOut size={18} />
          </button>
        </div>
      </aside>

      <main className="min-w-0 flex-1 p-4 sm:p-8">
        {error && (
          <p
            role="alert"
            className="mb-5 border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          >
            {error}
          </p>
        )}

        {section === 'home' && (
          <section>
            <p className="text-sm font-semibold uppercase tracking-wider text-amber-800">
              Bảng điều khiển
            </p>
            <h1 className="mt-2 text-3xl font-bold sm:text-4xl">
              Chào mừng đến BrewLite
            </h1>
            <p className="mt-3 max-w-2xl text-stone-600">
              Quản lý hoạt động cửa hàng, theo dõi đơn hàng khách hàng và cập
              nhật các chương trình ưu đãi tại đây.
            </p>
            <div className="relative mt-8 h-72 overflow-hidden sm:h-[26rem]">
              <Image
                src="/images/caramel-cold-brew.png"
                alt="Ly Caramel Cold Brew của BrewLite"
                fill
                priority
                sizes="(max-width: 768px) 100vw, 80vw"
                className="object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-r from-black/75 via-black/30 to-transparent" />
              <div className="absolute inset-y-0 left-0 flex max-w-xl flex-col justify-center p-7 text-white sm:p-12">
                <p className="text-sm font-semibold uppercase tracking-[0.2em] text-[#f6d49a]">
                  BrewLite Coffee House
                </p>
                <h2 className="mt-3 text-3xl font-bold sm:text-5xl">
                  Mỗi ngày bắt đầu bằng một ly ngon.
                </h2>
                <p className="mt-4 text-sm leading-6 text-stone-200">
                  Chúc bạn có một ca làm việc hiệu quả.
                </p>
              </div>
            </div>
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setSection('orders')}
                className="border border-stone-200 bg-white p-5 text-left shadow-sm transition hover:border-amber-400"
              >
                <Package className="text-amber-800" />
                <span className="mt-3 block font-semibold">Quản lý đơn hàng</span>
                <span className="mt-1 block text-sm text-stone-500">
                  Xem các đơn khách hàng đã tạo.
                </span>
              </button>
              <button
                type="button"
                onClick={() => setSection('promotions')}
                className="border border-stone-200 bg-white p-5 text-left shadow-sm transition hover:border-amber-400"
              >
                <Tag className="text-amber-800" />
                <span className="mt-3 block font-semibold">
                  Quản lý khuyến mãi
                </span>
                <span className="mt-1 block text-sm text-stone-500">
                  Tạo và cập nhật mã giảm giá.
                </span>
              </button>
              <button
                type="button"
                onClick={() => setSection('inventory')}
                className="border border-stone-200 bg-white p-5 text-left shadow-sm transition hover:border-amber-400"
              >
                <Boxes className="text-amber-800" />
                <p className="mt-3 font-semibold">Quản lý kho</p>
                <p className="mt-1 text-sm text-stone-600">
                  Theo dõi tồn nguyên liệu và nhập hàng.
                </p>
              </button>
              <button
                type="button"
                onClick={() => setSection('recipes')}
                className="border border-stone-200 bg-white p-5 text-left shadow-sm transition hover:border-amber-400"
              >
                <BookOpen className="text-amber-800" />
                <span className="mt-3 block font-semibold">
                  Quản lý công thức & giá cả
                </span>
                <span className="mt-1 block text-sm text-stone-500">
                  Sửa định lượng nguyên liệu và xem chi phí từng size.
                </span>
              </button>
            </div>
          </section>
        )}

        {section === 'orders' && (
          <section>
            <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-sm font-semibold uppercase tracking-wider text-amber-800">
                  Vận hành
                </p>
                <h1 className="mt-1 text-3xl font-bold">Quản lý đơn hàng</h1>
              </div>
              <button
                type="button"
                onClick={() => void loadOrders().catch((e: Error) => setError(e.message))}
                className="border border-stone-300 bg-white px-4 py-2 text-sm font-semibold hover:bg-stone-50"
              >
                Làm mới
              </button>
            </div>
            {(() => {
              // PENDING / PAYMENT_FAILED luôn ẩn khỏi trang nhân viên.
              const staffOrders = orders.filter(
                (o) => o.status !== 'PENDING' && o.status !== 'PAYMENT_FAILED',
              );
              const visibleOrders =
                orderTab === 'ALL'
                  ? staffOrders
                  : staffOrders.filter((o) => o.status === orderTab);
              const countFor = (tab: OrderTab) =>
                tab === 'ALL'
                  ? staffOrders.length
                  : staffOrders.filter((o) => o.status === tab).length;

              if (loading) {
                return (
                  <p className="bg-white p-8 text-center text-stone-500">
                    Đang tải đơn hàng...
                  </p>
                );
              }

              return (
                <>
                  {/* Tab trạng thái; "Tất cả" mặc định để thấy toàn bộ theo thời gian */}
                  <div className="mb-4 flex flex-wrap gap-2">
                    {STAFF_ORDER_TABS.map((tab) => {
                      const isActive = orderTab === tab;
                      return (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => selectOrderTab(tab)}
                          aria-pressed={isActive}
                          className={`border px-3 py-1.5 text-xs font-semibold transition ${
                            isActive
                              ? 'border-amber-800 bg-amber-800 text-white'
                              : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-50'
                          }`}
                        >
                          {tab === 'ALL' ? 'Tất cả' : ORDER_STATUS_LABELS[tab]}
                          <span
                            className={`ml-2 px-1.5 py-0.5 text-[10px] ${
                              isActive
                                ? 'bg-white/20'
                                : 'bg-stone-100 text-stone-600'
                            }`}
                          >
                            {countFor(tab)}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {visibleOrders.length === 0 ? (
                    <p className="bg-white p-8 text-center text-stone-500">
                      {orderTab === 'ALL'
                        ? 'Chưa có đơn hàng nào cần xử lý.'
                        : `Không có đơn ở trạng thái ${ORDER_STATUS_LABELS[orderTab]}.`}
                    </p>
                  ) : (
              <div className="overflow-x-auto border border-stone-200 bg-white shadow-sm">
                <table className="w-full min-w-[900px] text-left text-sm">
                  <thead className="bg-stone-100 text-xs uppercase text-stone-600">
                    <tr>
                      <th className="px-4 py-3">Mã đơn</th>
                      <th className="px-4 py-3">Khách hàng</th>
                      <th className="px-4 py-3">Sản phẩm</th>
                      <th className="px-4 py-3">Thời gian</th>
                      <th className="px-4 py-3">Tổng tiền</th>
                      <th className="px-4 py-3">Trạng thái</th>
                      <th className="px-4 py-3">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {visibleOrders.map((order) => (
                      <tr key={order.id} className="align-top">
                        <td className="whitespace-nowrap px-4 py-4 font-semibold">
                          #{order.id.slice(0, 8)}
                        </td>
                        <td className="px-4 py-4">
                          {order.user?.email ?? 'Khách vãng lai'}
                        </td>
                        <td className="max-w-sm px-4 py-4">
                          {order.items.map((item) => (
                            <p key={item.id}>
                              {item.product.name} × {item.qty} (Size {item.size}
                              {item.topping ? `, ${item.topping}` : ''})
                            </p>
                          ))}
                        </td>
                        <td className="whitespace-nowrap px-4 py-4">
                          {formatDate(order.createdAt)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-4 font-semibold">
                          {formatMoney(order.total)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-4">
                          <span className="bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">
                            {ORDER_STATUS_LABELS[order.status]}
                          </span>
                          {NEXT_ORDER_STATUSES[order.status] && (
                            <button
                              type="button"
                              disabled={updatingOrderId === order.id}
                              onClick={() =>
                                void updateOrderStatus(
                                  order,
                                  NEXT_ORDER_STATUSES[order.status]!,
                                )
                              }
                              className="mt-2 block font-semibold text-amber-900 hover:underline disabled:cursor-wait disabled:opacity-50"
                            >
                              {updatingOrderId === order.id
                                ? 'Đang cập nhật...'
                                : `Chuyển sang ${ORDER_STATUS_LABELS[NEXT_ORDER_STATUSES[order.status]!]}`}
                            </button>
                          )}
                          {order.status === 'PAID' && (
                            <button
                              type="button"
                              disabled={
                                updatingOrderId === order.id ||
                                !canCancelOrder(order)
                              }
                              title={
                                canCancelOrder(order)
                                  ? 'Chỉ hủy được trong 15 phút đầu sau khi đặt'
                                  : 'Đã quá 15 phút kể từ khi đặt đơn, không thể hủy'
                              }
                              onClick={() => {
                                setConfirmAction({
                                  title: `Hủy đơn hàng #${order.id.slice(0, 8)}?`,
                                  description:
                                    'Đơn đã thanh toán sẽ được hoàn điểm cho khách và hoàn lại tồn kho. Thao tác không thể hoàn tác.',
                                  confirmLabel: 'Hủy đơn',
                                  onConfirm: () => {
                                    void updateOrderStatus(order, 'CANCELLED');
                                  },
                                });
                              }}
                              className="mt-2 block font-semibold text-red-700 hover:underline disabled:cursor-not-allowed disabled:text-stone-400 disabled:no-underline disabled:opacity-60"
                            >
                              {now === null || canCancelOrder(order)
                                ? 'Hủy đơn hàng'
                                : 'Đã quá 15 phút'}
                            </button>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-4">
                          <button
                            type="button"
                            onClick={() => setSelectedOrder(order)}
                            className="font-semibold text-amber-900 hover:underline"
                          >
                            Xem chi tiết
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
                  )}
                </>
              );
            })()}
          </section>
        )}

        {section === 'promotions' && (
          <section>
            <p className="text-sm font-semibold uppercase tracking-wider text-amber-800">
              Marketing
            </p>
            <h1 className="mt-1 text-3xl font-bold">Quản lý khuyến mãi</h1>
            <form
              onSubmit={savePromotion}
              className="mt-6 grid gap-4 border border-stone-200 bg-white p-5 shadow-sm sm:grid-cols-2 xl:grid-cols-3"
            >
              <label className="text-sm font-medium text-stone-700">
                Mã khuyến mãi
                <input
                  required
                  minLength={3}
                  maxLength={30}
                  value={form.code}
                  onChange={(event) =>
                    setForm({ ...form, code: event.target.value.toUpperCase() })
                  }
                  className="mt-1 block w-full border border-stone-300 px-3 py-2"
                  placeholder="BREW10"
                />
              </label>
              <label className="text-sm font-medium text-stone-700">
                Mức giảm (%)
                <input
                  required
                  type="number"
                  min="1"
                  max="100"
                  value={form.discountPercent}
                  onChange={(event) =>
                    setForm({ ...form, discountPercent: event.target.value })
                  }
                  className="mt-1 block w-full border border-stone-300 px-3 py-2"
                />
              </label>
              <label className="text-sm font-medium text-stone-700">
                Đơn hàng tối thiểu (VNĐ)
                <input
                  required
                  type="number"
                  min="0"
                  step="1"
                  value={form.minimumOrderAmount}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      minimumOrderAmount: event.target.value,
                    })
                  }
                  className="mt-1 block w-full border border-stone-300 px-3 py-2"
                />
              </label>
              <label className="text-sm font-medium text-stone-700 sm:col-span-2 xl:col-span-1">
                Mô tả
                <input
                  required
                  maxLength={200}
                  value={form.description}
                  onChange={(event) =>
                    setForm({ ...form, description: event.target.value })
                  }
                  className="mt-1 block w-full border border-stone-300 px-3 py-2"
                  placeholder="Giảm 10% cho đơn hàng"
                />
              </label>
              <label className="text-sm font-medium text-stone-700">
                Bắt đầu
                <input
                  required
                  type="datetime-local"
                  value={form.startsAt}
                  onChange={(event) =>
                    setForm({ ...form, startsAt: event.target.value })
                  }
                  className="mt-1 block w-full border border-stone-300 px-3 py-2"
                />
              </label>
              <label className="text-sm font-medium text-stone-700">
                Hết hạn
                <input
                  required
                  type="datetime-local"
                  value={form.expiresAt}
                  onChange={(event) =>
                    setForm({ ...form, expiresAt: event.target.value })
                  }
                  className="mt-1 block w-full border border-stone-300 px-3 py-2"
                />
              </label>
              <label className="flex items-center gap-2 self-end pb-2 text-sm font-medium text-stone-700">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(event) =>
                    setForm({ ...form, isActive: event.target.checked })
                  }
                  className="h-4 w-4 accent-amber-800"
                />
                Đang hoạt động
              </label>
              <div className="flex gap-2 sm:col-span-2 xl:col-span-3">
                <button
                  type="submit"
                  disabled={saving}
                  className="bg-[#1b120d] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#33251d] disabled:opacity-60"
                >
                  {saving
                    ? 'Đang lưu...'
                    : editingId
                      ? 'Lưu thay đổi'
                      : 'Tạo khuyến mãi'}
                </button>
                {editingId && (
                  <button
                    type="button"
                    onClick={resetPromotionForm}
                    className="border border-stone-300 px-5 py-2.5 text-sm font-semibold hover:bg-stone-50"
                  >
                    Hủy chỉnh sửa
                  </button>
                )}
              </div>
            </form>

            <div className="mt-6 overflow-x-auto border border-stone-200 bg-white shadow-sm">
              {loading ? (
                <p className="p-8 text-center text-stone-500">
                  Đang tải khuyến mãi...
                </p>
              ) : promotions.length === 0 ? (
                <p className="p-8 text-center text-stone-500">
                  Chưa có chương trình khuyến mãi.
                </p>
              ) : (
                <table className="w-full min-w-[850px] text-left text-sm">
                  <thead className="bg-stone-100 text-xs uppercase text-stone-600">
                    <tr>
                      <th className="px-4 py-3">Mã</th>
                      <th className="px-4 py-3">Mô tả</th>
                      <th className="px-4 py-3">Giảm</th>
                      <th className="px-4 py-3">Đơn tối thiểu</th>
                      <th className="px-4 py-3">Thời hạn</th>
                      <th className="px-4 py-3">Trạng thái</th>
                      <th className="px-4 py-3">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {promotions.map((promotion) => (
                      <tr key={promotion.id}>
                        <td className="px-4 py-4 font-bold">{promotion.code}</td>
                        <td className="px-4 py-4">{promotion.description}</td>
                        <td className="px-4 py-4">
                          {promotion.discountPercent}%
                        </td>
                        <td className="px-4 py-4">
                          {formatMoney(promotion.minimumOrderAmount)}
                        </td>
                        <td className="px-4 py-4">
                          {formatDate(promotion.startsAt)} –{' '}
                          {formatDate(promotion.expiresAt)}
                        </td>
                        <td className="px-4 py-4">
                          {promotion.isActive ? 'Đang bật' : 'Đã tắt'}
                        </td>
                        <td className="whitespace-nowrap px-4 py-4">
                          <button
                            type="button"
                            onClick={() => editPromotion(promotion)}
                            className="mr-3 font-semibold text-amber-900 hover:underline"
                          >
                            Sửa
                          </button>
                          <button
                            type="button"
                            onClick={() => requestDeletePromotion(promotion)}
                            className="font-semibold text-red-700 hover:underline"
                          >
                            Xóa
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        )}
        {section === 'inventory' && <InventoryManager token={token} />}
        {section === 'recipes' && <RecipeManager token={token} />}
        {selectedOrder && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setSelectedOrder(null);
            }}
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="order-detail-title"
              className="max-h-[90vh] w-full max-w-lg overflow-y-auto bg-white p-6 shadow-2xl"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-amber-800">
                    Chi tiết đơn hàng
                  </p>
                  <h2 id="order-detail-title" className="mt-1 text-2xl font-bold">
                    #{selectedOrder.id.slice(0, 8)}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedOrder(null)}
                  aria-label="Đóng chi tiết đơn hàng"
                  className="px-2 py-1 text-xl leading-none text-stone-500 hover:text-stone-900"
                >
                  ×
                </button>
              </div>

              <dl className="mt-5 grid gap-3 border-y border-stone-200 py-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-stone-500">Khách hàng</dt>
                  <dd className="mt-1 font-medium">
                    {selectedOrder.user?.email ?? 'Khách vãng lai'}
                  </dd>
                </div>
                <div>
                  <dt className="text-stone-500">Thời gian đặt</dt>
                  <dd className="mt-1 font-medium">
                    {formatDate(selectedOrder.createdAt)}
                  </dd>
                </div>
                <div>
                  <dt className="text-stone-500">Trạng thái</dt>
                  <dd className="mt-1 font-medium">
                    {ORDER_STATUS_LABELS[selectedOrder.status]}
                  </dd>
                </div>
              </dl>

              <h3 className="mt-5 font-semibold">Sản phẩm</h3>
              <div className="mt-2 divide-y divide-stone-100">
                {selectedOrder.items.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-start justify-between gap-4 py-3 text-sm"
                  >
                    <div>
                      <p className="font-medium">{item.product.name}</p>
                      <p className="mt-1 text-stone-500">
                        Size {item.size}
                        {item.topping ? ` · Topping: ${item.topping}` : ''}
                      </p>
                      <p className="mt-1 text-stone-500">Số lượng: {item.qty}</p>
                    </div>
                    <p className="whitespace-nowrap font-medium">
                      {formatMoney(item.lineTotal)}
                    </p>
                  </div>
                ))}
              </div>

              <div className="mt-4 flex justify-between border-t border-stone-200 pt-4 font-bold">
                <span>Tổng cộng</span>
                <span>{formatMoney(selectedOrder.total)}</span>
              </div>
            </section>
          </div>
        )}

        <ConfirmDialog
          isOpen={confirmAction !== null}
          title={confirmAction?.title ?? ''}
          description={confirmAction?.description}
          confirmLabel={confirmAction?.confirmLabel}
          onConfirm={() => {
            // Đóng hộp thoại rồi chạy tiếp như window.confirm() trước đây.
            const action = confirmAction;
            setConfirmAction(null);
            action?.onConfirm();
          }}
          onClose={() => setConfirmAction(null)}
        />
      </main>
    </div>
  );
}