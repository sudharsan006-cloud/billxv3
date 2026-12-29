import axios from 'axios';

export const API_BASE_URL =
  import.meta.env.VITE_API_URL ||
  (typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ? 'http://localhost:5000/api'
    : '/api');

const baseURL = API_BASE_URL;

export const api = axios.create({
  baseURL,
  timeout: 30000,
  withCredentials: true,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('billx_v3_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  const csrf = localStorage.getItem('billx_v3_csrf');
  if (csrf) {
    config.headers['X-CSRF-Token'] = csrf;
  }
  return config;
});

let refreshPromise: Promise<string | null> | null = null;

function clearAuthAndRedirectToLogin() {
  localStorage.removeItem('billx_v3_token');
  localStorage.removeItem('billx_v3_user');
  localStorage.removeItem('billx_v3_csrf');
  if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
    window.location.href = '/login';
  }
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    if (
      error.response?.status === 401 &&
      !originalRequest?._retry &&
      !String(originalRequest?.url || '').includes('/auth/login') &&
      !String(originalRequest?.url || '').includes('/auth/refresh')
    ) {
      originalRequest._retry = true;
      const hasSession = Boolean(
        localStorage.getItem('billx_v3_token') || localStorage.getItem('billx_v3_csrf')
      );
      if (!hasSession) {
        clearAuthAndRedirectToLogin();
        return Promise.reject(error);
      }

      if (!refreshPromise) {
        refreshPromise = (async () => {
          try {
            const csrf = localStorage.getItem('billx_v3_csrf');
            const res = await axios.post(
              `${baseURL}/auth/refresh`,
              {},
              {
                withCredentials: true,
                headers: csrf ? { 'X-CSRF-Token': csrf } : {},
              }
            );
            const nextToken = res.data?.accessToken as string | undefined;
            if (nextToken) {
              localStorage.setItem('billx_v3_token', nextToken);
              return nextToken;
            }
            return null;
          } catch {
            return null;
          } finally {
            refreshPromise = null;
          }
        })();
      }

      const nextToken = await refreshPromise;
      if (nextToken) {
        if (originalRequest.headers && typeof originalRequest.headers.set === 'function') {
          originalRequest.headers.set('Authorization', `Bearer ${nextToken}`);
        } else {
          originalRequest.headers = originalRequest.headers || {};
          originalRequest.headers.Authorization = `Bearer ${nextToken}`;
        }
        return api(originalRequest);
      }

      clearAuthAndRedirectToLogin();
    }
    return Promise.reject(error);
  }
);
