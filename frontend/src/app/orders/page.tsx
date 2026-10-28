'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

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
  createdAt: string; // Hiển thị thời gian đặt hàng
  items: OrderItem[];
}

// Hàm hỗ trợ lấy token linh hoạt từ localStorage
const getToken = () => {
  if (typeof window === 'undefined') return '';
  
  const directToken = 
    localStorage.getItem('token') || 
    localStorage.getItem('access_token') || 
    localStorage.getItem('accessToken');
  if (directToken) return directToken;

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

  useEffect(() => {
    void Promise.resolve().then(fetchOrders);
  }, []);

  const handleCancelOrder = async (orderId: string) => {
    try {
      const token = getToken();
      const res = await fetch(`http://localhost:3001/orders/${orderId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status: 'CANCELLED' }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        alert(errData.message || 'Không thể hủy đơn hàng này!');
        return;
      }

      // Tải lại danh sách sau khi hủy thành công
      await fetchOrders();
    } catch (err) {
      alert('Đã xảy ra lỗi khi hủy đơn hàng.');
    }
  };

  if (loading) return <div className="p-8 text-center">Đang tải đơn hàng...</div>;
  if (error) return <div className="p-8 text-center text-red-500">{error}</div>;

  return (
    <div className="max-w-4xl mx-auto p-6">
      {/* Nút quay lại trang chủ / Menu */}
      <div className="mb-6">
        <Link href="/" className="inline-flex items-center text-sm font-medium text-amber-700 hover:underline">
          ← Quay lại trang chủ / Menu
        </Link>
      </div>

      <h1 className="text-2xl font-bold mb-6">Lịch sử đơn hàng</h1>
      
      {orders.length === 0 ? (
        <p>Bạn chưa có đơn hàng nào.</p>
      ) : (
        <div className="space-y-4">
          {orders.map((order) => (
            <div key={order.id} className="border p-4 rounded-lg shadow-sm flex justify-between items-center bg-white">
              <div>
                <p className="font-semibold">Mã đơn: #{order.id.slice(0, 8)}</p>
                {/* Hiển thị thời gian đặt hàng createdAt */}
                <p className="text-xs text-gray-500 mt-0.5">
                  Thời gian: {new Date(order.createdAt).toLocaleString('vi-VN')}
                </p>
                <p className="text-sm text-gray-600 mt-1">Tổng tiền: {order.total.toLocaleString()} đ</p>
                <p className="text-sm mt-0.5">Trạng thái: <span className="font-medium text-blue-600">{order.status}</span></p>
              </div>

              {['PENDING', 'PAID'].includes(order.status) && (
                <button
                  onClick={() => handleCancelOrder(order.id)}
                  className="px-4 py-2 bg-red-600 text-white rounded hover:bg-red-700 transition"
                >
                  Hủy đơn
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}