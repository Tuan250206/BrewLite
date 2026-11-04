import type { CartItem } from '@/stores/cartStore';

/** Khoá sessionStorage bàn giao đơn "thử lại thanh toán" từ /orders sang trang chủ. */
export const RETRY_ORDER_STORAGE_KEY = 'brew:retry-order';

export interface RetryOrderHandoff {
  orderId: string;
  promotionCode: string | null;
  promoDiscount: number;
  pointsRedeemed: number;
  total: number;
  // Món của đơn cũ, chỉ dùng để hiển thị lại trong modal xác nhận.
  items: CartItem[];
}