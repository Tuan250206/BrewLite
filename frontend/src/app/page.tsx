import {
  Coffee,
  Heart,
  Plus,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Star,
} from "lucide-react";
import Image from "next/image";

const categories = ["Tất cả", "Cà phê", "Trà", "Đá xay", "Nước ép"];

const products = [
  {
    id: 1,
    name: "Brew Latte",
    category: "Cà phê",
    description: "Espresso, sữa tươi và lớp bọt sữa mịn.",
    price: 59000,
    rating: 4.9,
    badge: "Best seller",
    image: "/images/brew-latte.png",
    imageFit: "cover",
  },
  {
    id: 2,
    name: "Caramel Cold Brew",
    category: "Cà phê",
    description: "Nước rang lạnh, caramel và đá mát.",
    price: 65000,
    rating: 4.8,
    badge: "Mới",
    image: "/images/caramel-cold-brew.png",
    imageFit: "cover",
  },
  {
    id: 3,
    name: "Vanilla Matcha",
    category: "Trà",
    description: "Matcha Nhật Bản với hương vani tinh tế.",
    price: 61000,
    rating: 4.7,
    badge: "Hot",
    image: "/images/vanilla-matcha.png",
    imageFit: "cover",
  },
  {
    id: 4,
    name: "Berry Fizz",
    category: "Nước ép",
    description: "Dâu tây, chanh và soda tạo vị sảng khoái.",
    price: 55000,
    rating: 4.6,
    badge: "Fresh",
    image: "/images/berry-fizz.png",
    imageFit: "cover",
  },
  {
    id: 5,
    name: "Mocha Freeze",
    category: "Đá xay",
    description: "Socola, espresso và đá xay ngọt dịu.",
    price: 69000,
    rating: 4.9,
    badge: "Yêu thích",
    image: "/images/mocha-freeze.png",
    imageFit: "cover",
  },
  {
    id: 6,
    name: "Citrus Bloom",
    category: "Trà",
    description: "Trà hoa cúc kết hợp cam, chanh và mật ong.",
    price: 57000,
    rating: 4.5,
    badge: "Seasonal",
    image: "/images/citrus-bloom.png",
    imageFit: "cover",
  },
];

const cartItems = [
  { name: "Brew Latte", quantity: 1, price: 59000 },
  { name: "Vanilla Matcha", quantity: 2, price: 61000 },
];

const formatPrice = (value: number) =>
  new Intl.NumberFormat("vi-VN", {
    style: "currency",
    currency: "VND",
    maximumFractionDigits: 0,
  }).format(value);

export default function Home() {
  const subtotal = cartItems.reduce((sum, item) => sum + item.quantity * item.price, 0);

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

          <nav className="hidden items-center gap-8 text-sm font-medium text-stone-600 md:flex">
            <a href="#" className="transition hover:text-stone-900">
              Menu
            </a>
            <a href="#" className="transition hover:text-stone-900">
              Offers
            </a>
            <a href="#" className="transition hover:text-stone-900">
              Rewards
            </a>
            <a href="#" className="transition hover:text-stone-900">
              About
            </a>
          </nav>

          <div className="flex items-center gap-3">
            <button
              aria-label="Tìm kiếm"
              className="flex h-11 w-11 items-center justify-center rounded-full border border-stone-200 bg-white text-stone-700 shadow-sm transition hover:border-stone-300 hover:text-stone-900"
            >
              <Search size={18} />
            </button>
            <button className="flex items-center gap-2 rounded-full bg-[#1b120d] px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-[#2a1b12]">
              <ShoppingBag size={18} />
              <span>Giỏ hàng</span>
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[#f6d49a] px-1 text-xs font-bold text-stone-900">
                3
              </span>
            </button>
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

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <button className="rounded-full bg-[#f6d49a] px-5 py-3 text-sm font-semibold text-stone-900 transition hover:bg-[#f3c56d]">
                Đặt món ngay
              </button>
              <button className="rounded-full border border-white/15 bg-white/5 px-5 py-3 text-sm font-semibold text-white transition hover:bg-white/10">
                Xem ưu đãi
              </button>
            </div>

            <div className="mt-8 grid gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
                <p className="text-2xl font-bold text-[#f6d49a]">4.8/5</p>
                <p className="mt-1 text-sm text-stone-300">Đánh giá khách hàng</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
                <p className="text-2xl font-bold text-[#f6d49a]">18m</p>
                <p className="mt-1 text-sm text-stone-300">Thời gian phục vụ</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
                <p className="text-2xl font-bold text-[#f6d49a]">300+</p>
                <p className="mt-1 text-sm text-stone-300">Món đã phục vụ</p>
              </div>
            </div>
          </div>

        </section>

        <section className="mt-8 flex flex-col gap-4 border-b border-stone-200 pb-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {categories.map((category, index) => (
              <button
                key={category}
                className={`rounded-full px-4 py-2 text-sm font-medium transition ${
                  index === 0
                    ? "bg-[#1d1917] text-white shadow-sm"
                    : "bg-white text-stone-600 ring-1 ring-stone-200 hover:bg-stone-50"
                }`}
              >
                {category}
              </button>
            ))}
          </div>

          <button className="inline-flex items-center gap-2 self-start rounded-full border border-stone-200 bg-white px-3 py-2 text-sm font-medium text-stone-700 transition hover:bg-stone-50 lg:self-auto">
            <SlidersHorizontal size={16} />
            Lọc theo
          </button>
        </section>

        <section className="mt-8 grid gap-6 xl:grid-cols-[2.2fr_0.8fr]">
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {products.map((product) => (
              <article
                key={product.id}
                className="group flex flex-col border border-stone-200 bg-white shadow-[0_16px_30px_rgba(17,12,12,0.04)]"
              >
                <div className="relative h-40 overflow-hidden bg-[#f7f2eb]">
                  <Image
                    src={product.image}
                    alt={`Minh họa ${product.name}`}
                    fill
                    sizes="(max-width: 640px) 100vw, (max-width: 1280px) 50vw, 33vw"
                    className={`${product.imageFit === "cover" ? "object-cover" : "object-contain"} object-center drop-shadow-lg`}
                  />

                  <button className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full bg-white/75 text-stone-700 shadow-sm backdrop-blur-sm transition hover:bg-white">
                    <Heart size={16} />
                  </button>

                  <div className="absolute bottom-4 left-4 inline-flex rounded-full bg-white/80 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-stone-700 shadow-sm">
                    {product.badge}
                  </div>

                </div>

                <div className="flex flex-1 flex-col p-4">
                  <div className="flex items-center justify-between text-xs font-medium text-stone-500">
                    <span>{product.category}</span>
                    <span className="inline-flex items-center gap-1 text-stone-700">
                      <Star size={12} className="fill-[#f4b93d] text-[#f4b93d]" />
                      {product.rating}
                    </span>
                  </div>

                  <h3 className="mt-3 text-xl font-semibold text-stone-900">{product.name}</h3>
                  <p className="mt-2 text-sm leading-6 text-stone-600">{product.description}</p>

                  <div className="mt-auto flex items-center justify-between pt-4">
                    <div>
                      <p className="text-[11px] tracking-[0.08em] text-stone-500">Giá</p>
                      <p className="text-2xl font-bold text-stone-900">{formatPrice(product.price)}</p>
                    </div>

                    <button className="flex h-11 w-11 items-center justify-center rounded-full bg-[#1d1917] text-white shadow-sm transition hover:bg-[#332d29]">
                      <Plus size={18} />
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>

          <aside className="bg-[#1d1917] p-5 text-white shadow-[0_18px_50px_rgba(17,12,12,0.18)]">
            <div className="flex items-center justify-between">
              <h3 className="text-xl font-semibold">Giỏ hàng</h3>
              <span className="rounded-full bg-white/8 px-2.5 py-1 text-xs font-medium text-[#f6d49a]">
                3 món
              </span>
            </div>

            <div className="mt-5 space-y-4">
              {cartItems.map((item) => (
                <div key={item.name} className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/5 p-3">
                  <div>
                    <p className="font-medium text-white">{item.name}</p>
                    <p className="mt-1 text-sm text-stone-300">Số lượng: {item.quantity}</p>
                  </div>
                  <p className="font-semibold text-[#f6d49a]">{formatPrice(item.quantity * item.price)}</p>
                </div>
              ))}
            </div>

            <div className="mt-6 space-y-3 border-t border-white/10 pt-4 text-sm text-stone-300">
              <div className="flex items-center justify-between">
                <span>Tạm tính</span>
                <span>{formatPrice(subtotal)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Phí giao hàng</span>
                <span>{formatPrice(15000)}</span>
              </div>
              <div className="flex items-center justify-between text-base font-semibold text-white">
                <span>Tổng cộng</span>
                <span>{formatPrice(subtotal + 15000)}</span>
              </div>
            </div>

            <button className="mt-6 w-full rounded-full bg-[#f6d49a] px-4 py-3 text-sm font-semibold text-stone-900 transition hover:bg-[#f3c56d]">
              Tiến hành thanh toán
            </button>
          </aside>
        </section>
      </main>
    </div>
  );
}