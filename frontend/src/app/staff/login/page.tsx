'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Coffee } from 'lucide-react';

export default function StaffLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setLoading(true);

    try {
      const response = await fetch('http://localhost:3001/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || 'Đăng nhập thất bại.');
      }
      if (data.user?.role !== 'STAFF') {
        throw new Error('Tài khoản này không có quyền nhân viên.');
      }

      localStorage.setItem('accessToken', data.accessToken);
      localStorage.setItem('currentUser', JSON.stringify(data.user));
      router.replace('/staff');
    } catch (loginError) {
      setError(
        loginError instanceof Error
          ? loginError.message
          : 'Không thể đăng nhập. Vui lòng thử lại.',
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f7f2eb] px-4">
      <section className="w-full max-w-md border border-stone-200 bg-white p-8 shadow-xl">
        <div className="mb-7 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#1b120d] text-[#f6d49a]">
            <Coffee size={26} />
          </div>
          <p className="mt-4 text-xs font-semibold uppercase tracking-[0.22em] text-stone-500">
            BrewLite
          </p>
          <h1 className="mt-1 text-2xl font-bold text-stone-900">
            Đăng nhập nhân viên
          </h1>
          <p className="mt-2 text-sm text-stone-500">
            Đăng nhập để truy cập trang quản trị cửa hàng.
          </p>
        </div>

        {error && (
          <p
            role="alert"
            className="mb-4 border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          >
            {error}
          </p>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block text-sm font-medium text-stone-700">
            Email nhân viên
            <input
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="mt-1.5 w-full border border-stone-300 px-3 py-2.5 font-normal outline-none focus:border-amber-700"
            />
          </label>
          <label className="block text-sm font-medium text-stone-700">
            Mật khẩu
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="mt-1.5 w-full border border-stone-300 px-3 py-2.5 font-normal outline-none focus:border-amber-700"
            />
          </label>
          <button
            type="submit"
            disabled={loading}
            className="w-full bg-[#1b120d] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#33251d] disabled:cursor-wait disabled:opacity-60"
          >
            {loading ? 'Đang đăng nhập...' : 'Đăng nhập'}
          </button>
        </form>
        <Link
          href="/"
          className="mt-5 block text-center text-sm text-stone-500 hover:text-amber-800"
        >
          Quay lại trang khách hàng
        </Link>
      </section>
    </main>
  );
}