'use client';

import React from 'react';
import { X, CheckCircle, CreditCard, QrCode } from 'lucide-react';
import type { CartItem } from '@/stores/cartStore';

interface CheckoutConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  items: CartItem[];
  totalPrice: number;
  loading: boolean;
}

export default function CheckoutConfirmModal({
  isOpen,
  onClose,
  onConfirm,
  items,
  totalPrice,
  loading,
}: CheckoutConfirmModalProps) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl border border-stone-200 animate-in fade-in zoom-in duration-200">
        {/* Nút đóng */}
        <button
          onClick={onClose}
          disabled={loading}
          className="absolute right-4 top-4 text-stone-400 hover:text-stone-700 disabled:opacity-50"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Tiêu đề */}
        <div className="text-center mb-4">
          <div className="w-12 h-12 rounded-full bg-amber-50 text-amber-700 flex items-center justify-center mx-auto mb-2">
            <CreditCard className="w-6 h-6" />
          </div>
          <h3 className="text-lg font-bold text-stone-900">Xác nhận thanh toán</h3>
          <p className="text-xs text-stone-500">Kiểm tra lại thông tin đơn hàng của bạn</p>
        </div>

        {/* Danh sách món tóm tắt */}
        <div className="max-h-48 overflow-y-auto divide-y divide-stone-100 border-y border-stone-100 my-3 py-1">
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

        {/* Phương thức thanh toán không tiền mặt */}
        <div className="bg-stone-50 p-3 rounded-xl border border-stone-200 mb-4">
          <div className="flex items-center justify-between text-xs font-semibold text-stone-700 mb-1.5">
            <span>Phương thức thanh toán</span>
            <span className="text-emerald-700 flex items-center gap-1">
              <QrCode className="w-3.5 h-3.5" /> Chuyển khoản / QR Pay
            </span>
          </div>
          <p className="text-[11px] text-stone-400">Đơn hàng thanh toán trực tuyến không tiền mặt.</p>
        </div>

        {/* Tổng tiền */}
        <div className="flex justify-between items-center mb-5 px-1">
          <span className="text-sm font-medium text-stone-600">Tổng thanh toán:</span>
          <span className="text-lg font-black text-amber-800">
            {totalPrice.toLocaleString('vi-VN')}đ
          </span>
        </div>

        {/* 2 nút hành động */}
        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="flex-1 py-2.5 rounded-xl border border-stone-300 text-stone-700 font-semibold text-xs hover:bg-stone-50 transition"
          >
            Xem lại giỏ
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className="flex-1 py-2.5 rounded-xl bg-[#1b120d] text-white font-semibold text-xs hover:bg-[#2a1b12] shadow transition active:scale-[0.99] flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <CheckCircle className="w-4 h-4 text-emerald-400" />
            <span>{loading ? 'Đang tạo đơn...' : 'Xác nhận đặt hàng'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}