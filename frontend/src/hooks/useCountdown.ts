'use client';

import { useEffect, useState } from 'react';

/**
 * Đồng hồ dùng chung: trả `Date.now()` và tick mỗi `intervalMs`.
 * Trả null ở lần render đầu để server/client không lệch nhau (hydration).
 */
export function useNow(intervalMs = 1000): number | null {
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    // Tick ở frame kế tiếp thay vì setState đồng bộ trong effect.
    const timeoutId = setTimeout(() => setNow(Date.now()), 0);
    const intervalId = setInterval(() => setNow(Date.now()), intervalMs);
    return () => {
      clearTimeout(timeoutId);
      clearInterval(intervalId);
    };
  }, [intervalMs]);

  return now;
}

/** Số mili giây còn lại tới `deadlineAt` (<= 0 là quá hạn). */
export function getRemainingMs(deadlineAt: string, now: number): number {
  return new Date(deadlineAt).getTime() - now;
}

/** Định dạng mm:ss cho đồng hồ đếm ngược. */
export function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}