'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getAccessToken } from '@/lib/authToken';

interface OrderItem {
  id: string;
  productId: string;
  size: string;
  topping?: string;
  qty: number;
  lineTotal: number;
}

interface Order {
  id: string;
  status: 'PENDING' | 'PAID' | 'PREPARING' | 'COMPLETED' | 'CANCELLED';
  total: number;
  createdAt: string;
  items: OrderItem[];
}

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

export default function OrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loyaltyPoints, setLoyaltyPoints] = useState<number | null>(null);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(
    null,
  );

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

  const handleCancelOrder = async (orderId: string) => {
    const order = orders.find((item) => item.id === orderId);
    if (!order || !['PENDING', 'PAID'].includes(order.status)) return;

    const confirmation =
      order.status === 'PAID'
        ? 'Hủy đơn đã thanh toán? Điểm đã dùng sẽ được hoàn, điểm tích từ đơn sẽ bị thu hồi và sản phẩm sẽ được trả vào kho. Tiền đã thanh toán không được hoàn trong thao tác này. Nếu số dư điểm không đủ để thu hồi, yêu cầu sẽ bị từ chối.'
        : 'Hủy đơn chưa thanh toán? Điểm đang giữ sẽ được giải phóng. Nếu giao dịch vẫn đang chờ xác nhận từ cổng thanh toán, yêu cầu hủy sẽ bị từ chối để bảo vệ giao dịch.';
    if (!window.confirm(confirmation)) return;

    setCancellingOrderId(orderId);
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
        const message = Array.isArray(errData.message)
          ? errData.message.join(', ')
          : errData.message;
        alert(message || 'Không thể hủy đơn hàng này!');
        return;
      }

      await Promise.all([fetchOrders(), fetchLoyaltyPoints()]);
      alert(
        'Đơn hàng đã được hủy. Điểm Loyalty và tồn kho đã được cập nhật nếu áp dụng. Tiền thanh toán không được hoàn trong thao tác này.',
      );
    } catch {
      alert('Đã xảy ra lỗi khi hủy đơn hàng.');
    } finally {
      setCancellingOrderId(null);
    }
  };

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
                <p className="text-sm mt-0.5">Trạng thái: <span className="font-medium text-blue-600">{order.status}</span></p>
              </div>
              {/* Cho phép hủy đơn ở trạng thái PENDING hoặc PAID */}
              {['PENDING', 'PAID'].includes(order.status) && (
                <button
                  onClick={() => handleCancelOrder(order.id)}
                  disabled={cancellingOrderId === order.id}
                  className="px-4 py-2 bg-red-600 text-white rounded hover:bg-red-700 transition"
                >
                  {cancellingOrderId === order.id ? 'Đang hủy...' : 'Hủy đơn'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}