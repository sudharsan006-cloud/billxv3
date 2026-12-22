import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { HardHat, Languages, LogIn } from 'lucide-react';
import { api, API_BASE_URL } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { FormAlert } from '../../components/StatusBadge';

export function LoginPage() {
  const { t, i18n } = useTranslation();
  const { login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('admin@billxv3.com');
  const [password, setPassword] = useState('Password@123');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const toggleLanguage = () => {
    const next = i18n.language === 'en' ? 'ta' : 'en';
    i18n.changeLanguage(next);
    localStorage.setItem('billx_v3_lang', next);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.post('/auth/login', { email, password });
      if (res.data?.success) {
        login(res.data.user, res.data.accessToken, res.data.csrfToken);
        navigate('/projects');
      }
    } catch (err: unknown) {
      const axErr = err as { code?: string; response?: { data?: { error?: string } } };
      const isLocal =
        typeof window !== 'undefined' &&
        (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
      const msg = axErr?.response
        ? axErr.response.data?.error || 'Login failed. Check credentials.'
        : axErr?.code === 'ECONNABORTED'
          ? 'Request timed out while reaching the server. Please try again in a few seconds.'
          : isLocal
            ? `Cannot reach backend API (${API_BASE_URL}). Ensure the backend server and database are running.`
            : `Cannot reach the BillX API (${API_BASE_URL}). Check your internet connection or refresh the page and try again.`;
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-8">
        <div className="flex justify-end mb-2">
          <button
            type="button"
            onClick={toggleLanguage}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-300 text-slate-800 text-sm font-semibold hover:bg-slate-50"
          >
            <Languages className="w-4 h-4" aria-hidden="true" />
            <span>{t('app.switchLang')}</span>
          </button>
        </div>

        <div className="text-center mb-6">
          <div className="w-14 h-14 mx-auto mb-3 rounded-2xl bg-slate-900 text-amber-400 flex items-center justify-center">
            <HardHat className="w-7 h-7" aria-hidden="true" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">{t('auth.title')}</h1>
          <p className="text-sm text-slate-600 mt-1">{t('auth.subtitle')}</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-sm font-semibold text-slate-800 mb-1.5">
              {t('auth.email')}
            </label>
            <input
              id="login-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-base"
            />
          </div>

          <div>
            <label htmlFor="login-password" className="block text-sm font-semibold text-slate-800 mb-1.5">
              {t('auth.password')}
            </label>
            <input
              id="login-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-base"
            />
          </div>

          {error && <FormAlert type="error" message={error} />}

          <button
            type="submit"
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-base transition-colors disabled:opacity-60"
          >
            <LogIn className="w-5 h-5" aria-hidden="true" />
            <span>{loading ? t('app.loading') : t('auth.signIn')}</span>
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-slate-200">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-600 mb-2">
            {t('auth.demoTitle')}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {[
              { role: 'ADMIN', email: 'admin@billxv3.com' },
              { role: 'STOREKEEPER', email: 'storekeeper@billxv3.com' },
              { role: 'PROJECT_MANAGER', email: 'pm@billxv3.com' },
              { role: 'SITE_ENGINEER', email: 'engineer@billxv3.com' },
              { role: 'FINANCIER', email: 'finance@billxv3.com' },
              { role: 'INVESTOR', email: 'investor@billxv3.com' },
            ].map((demo) => (
              <button
                key={demo.email}
                type="button"
                onClick={() => {
                  setEmail(demo.email);
                  setPassword('Password@123');
                }}
                className="text-left px-3 py-2 rounded-lg border border-slate-200 hover:border-amber-500 hover:bg-amber-50 text-xs"
              >
                <div className="font-bold text-slate-900">{t(`roles.${demo.role}`)}</div>
                <div className="text-slate-600 truncate">{demo.email}</div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
