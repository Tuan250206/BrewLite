"use client";

import { useCartStore } from "@/stores/cartStore";

export default function AddToCartTestButton() {
  const addItem = useCartStore((state) => state.addItem);

  const handleAddSample = () => {
    addItem({
      productId: "sample-ca-phe-sua",
      name: "Cà phê sữa",
      size: "M",
      topping: "Trân châu",
      unitPrice: 45000,
      quantity: 1,
    });
  };

  return (
    <button
      type="button"
      onClick={handleAddSample}
      className="rounded-full bg-amber-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-amber-700"
    >
      Thêm thử vào giỏ
    </button>
  );
}
