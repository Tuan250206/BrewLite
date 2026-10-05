import AddToCartTestButton from "@/components/cart/AddToCartTestButton";
import CartView from "@/components/cart/CartView";

export default function Home() {
  return (
    <div className="min-h-screen bg-zinc-50 px-4 py-10 font-sans dark:bg-black">
      <main className="mx-auto flex w-full max-w-2xl flex-col gap-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-50">
              BrewLite Cart
            </h1>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              Task 5 — thử nghiệm giỏ hàng
            </p>
          </div>
          <AddToCartTestButton />
        </div>

        <CartView />
      </main>
    </div>
  );
}
