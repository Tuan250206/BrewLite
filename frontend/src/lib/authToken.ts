const TOKEN_KEYS = ['accessToken', 'token', 'access_token'] as const;

/**
 * Token khách hàng được ghi vào sessionStorage (AuthModal) còn token nhân viên
 * được ghi vào localStorage (staff/login). Đọc lần lượt cả hai nơi để mọi màn
 * hình dùng chung một nguồn, tránh gửi request không có token (401).
 */
export function getAccessToken(): string {
  if (typeof window === 'undefined') return '';

  for (const storage of [window.sessionStorage, window.localStorage]) {
    for (const key of TOKEN_KEYS) {
      const value = storage.getItem(key);
      if (value && value.trim()) return value;
    }
  }

  return '';
}
