import React, { useEffect, useRef, useState } from 'react';
import {
  Briefcase,
  Building2,
  GraduationCap,
  Home,
  Languages,
  Lock,
  Mail,
  ShieldCheck,
  Sparkles,
  User,
} from 'lucide-react';
import { apiRequest, setToken } from '../lib/api';
import { supabase } from '../lib/supabase';
import { t } from '../i18n/translations';
import type { FinancialCategory, LanguageCode } from '../../shared/types';

interface Props {
  language: LanguageCode;
  onLanguageChange: (lang: LanguageCode) => void;
  onAuthenticated: () => void;
}

const CATEGORIES: Array<{ id: FinancialCategory; labelKey: string; desc: string; icon: React.ReactNode }> = [
  {
    id: 'Student',
    labelKey: 'student',
    desc: 'Pocket money, scholarships, internships, tuition & education loans',
    icon: <GraduationCap className="w-5 h-5" />,
  },
  {
    id: 'Entrepreneur',
    labelKey: 'entrepreneur',
    desc: 'Business revenue, client invoices, P&L & irregular income planning',
    icon: <Building2 className="w-5 h-5" />,
  },
  {
    id: 'Employee',
    labelKey: 'employee',
    desc: 'Salary, bonuses, EMIs, SIP investments & Indian tax planning',
    icon: <Briefcase className="w-5 h-5" />,
  },
  {
    id: 'Household',
    labelKey: 'householdCat',
    desc: 'Family members, shared expenses, budgets & monthly settlements',
    icon: <Home className="w-5 h-5" />,
  },
];

export const AuthOnboarding: React.FC<Props> = ({ language, onLanguageChange, onAuthenticated }) => {
  const [mode, setMode] = useState<'login' | 'register' | 'reset' | 'otp'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [resetSent, setResetSent] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const submittingRef = useRef(false);
  const [selectedCat, setSelectedCat] = useState<FinancialCategory>('Employee');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setTimeout(() => setResendCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendCooldown]);

  async function handleResendOtp() {
    if (loading || resendCooldown > 0 || !email) return;
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const { error: otpErr } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: { shouldCreateUser: true },
      });
      if (otpErr) throw otpErr;
      setResendCooldown(60);
      setInfo('A new OTP has been sent to your email.');
    } catch (err: unknown) {
      const sbErr = err as { code?: string; message?: string };
      const code = sbErr?.code ? ` (${sbErr.code})` : '';
      setError(`${sbErr?.message || 'Unable to resend OTP.'}${code}`);
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading || submittingRef.current) return;
    submittingRef.current = true;
    setError('');
    setInfo('');
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await apiRequest<{ token: string }>('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        setToken(res.token);
        onAuthenticated();
      } else if (mode === 'register') {
        const res = await apiRequest<{ token: string }>('/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            email,
            password,
            fullName,
            preferredLanguage: language,
            financialCategory: selectedCat,
          }),
        });
        setToken(res.token);
        onAuthenticated();
      } else if (mode === 'otp') {
        if (!otpSent) {
          const { error: otpErr } = await supabase.auth.signInWithOtp({
            email: email.trim(),
            options: { shouldCreateUser: true },
          });
          if (otpErr) throw otpErr;
          setOtpSent(true);
          setResendCooldown(60);
          setInfo('OTP sent to your email. Check your inbox and enter the code below.');
        } else {
          const { data, error: verifyErr } = await supabase.auth.verifyOtp({
            email: email.trim(),
            token: otpCode.trim(),
            type: 'email',
          });
          if (verifyErr) throw verifyErr;
          if (data.session) {
            setToken(data.session.access_token);
            setOtpCode('');
            onAuthenticated();
          }
        }
      } else if (!resetSent) {
        const res = await apiRequest<{ message: string }>('/auth/request-password-reset', {
          method: 'POST',
          body: JSON.stringify({ email }),
        });
        setResetSent(true);
        setPassword('');
        setInfo(res.message);
      } else {
        const res = await apiRequest<{ message: string }>('/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ email, token: resetCode, newPassword: password }),
        });
        setInfo(res.message);
        setResetSent(false);
        setResetCode('');
        setPassword('');
        setMode('login');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  }

  async function handleDemo(cat: FinancialCategory) {
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string }>('/auth/demo', {
        method: 'POST',
        body: JSON.stringify({ category: cat }),
      });
      setToken(res.token);
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start demo session.');
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#EDE9FE] via-white to-[#F0FDFA] flex flex-col justify-center py-10 px-4 sm:px-6">
      <div className="max-w-5xl mx-auto w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        {/* Left brand & value panel */}
        <div className="lg:col-span-6 space-y-6">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#EDE9FE] text-[#6D28D9] text-xs font-semibold">
            <Sparkles className="w-3.5 h-3.5" />
            AI-Powered Financial Life Management • India (₹)
          </div>
          <div>
            <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight text-[#0F172A]">
              {t(language, 'appName')}
            </h1>
            <p className="mt-2 text-lg font-medium text-[#6D28D9]">{t(language, 'tagline')}</p>
            <p className="mt-3 text-sm text-slate-600 leading-relaxed">
              Manage personal or household cash flow, parse bank statements, calculate transparent Safe-to-Spend,
              plan Indian taxes, and simulate life decisions — without ever sharing bank passwords or PINs.
            </p>
          </div>

          {/* Language Selector (LANG-01) */}
          <div className="finora-card p-4">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
              <Languages className="w-4 h-4 text-[#6D28D9]" />
              {t(language, 'selectLanguage')}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ['en', 'English'],
                  ['te', 'తెలుగు'],
                  ['hi', 'हिन्दी'],
                ] as const
              ).map(([code, label]) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => onLanguageChange(code)}
                  className={`py-2 px-3 rounded-xl text-sm font-medium transition border ${language === code
                      ? 'bg-[#6D28D9] text-white border-[#6D28D9] shadow-sm'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-[#EDE9FE]/50'
                    }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Clearly Labelled Demo Workspace */}
          <div className="finora-card p-4 border-[#0D9488]/30 bg-[#F0FDFA]/60">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold uppercase tracking-wider text-[#0D9488]">
                Labelled Demo Sandbox
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-white text-[#0D9488] border border-[#0D9488]/30 font-medium">
                Sample Data
              </span>
            </div>
            <p className="text-xs text-slate-600 mb-3">
              Explore FINORA immediately with preloaded INR sample records for any user profile:
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  disabled={loading}
                  onClick={() => handleDemo(c.id)}
                  className="py-2 px-2.5 rounded-xl bg-white border border-[#0D9488]/30 text-xs font-semibold text-[#0F172A] hover:bg-[#0D9488] hover:text-white transition flex items-center justify-center gap-1.5"
                >
                  {c.id}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right auth card */}
        <div className="lg:col-span-6">
          <div className="finora-card p-6 sm:p-8 shadow-lg border-slate-200/80">
            <div className="flex gap-2 p-1 bg-slate-100 rounded-xl mb-6">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
                className={`flex-1 py-2 text-sm font-semibold rounded-lg transition ${mode === 'login' ? 'bg-white text-[#6D28D9] shadow-sm' : 'text-slate-600'
                  }`}
              >
                Login
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError('');
                }}
                className={`flex-1 py-2 text-sm font-semibold rounded-lg transition ${mode === 'register' ? 'bg-white text-[#6D28D9] shadow-sm' : 'text-slate-600'
                  }`}
              >
                Create Account
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('otp');
                  setOtpSent(false);
                  setError('');
                  setInfo('');
                }}
                className={`flex-1 py-2 text-sm font-semibold rounded-lg transition ${mode === 'otp' ? 'bg-white text-[#6D28D9] shadow-sm' : 'text-slate-600'
                  }`}
              >
                Email OTP
              </button>
            </div>

            {error && (
              <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">
                {error}
              </div>
            )}
            {info && (
              <div className="mb-4 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm">
                {info}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Full Name</label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g., Priya Reddy"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/30 focus:border-[#6D28D9]"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Email Address</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    type="email"
                    required
                    value={email}
                    readOnly={mode === 'reset' && resetSent}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.in"
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/30 focus:border-[#6D28D9]"
                  />
                </div>
              </div>

              {mode === 'reset' && resetSent && (
                <label className="block text-xs font-semibold text-slate-600">
                  Six-digit reset code
                  <input
                    type="text"
                    autoComplete="one-time-code"
                    required
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    minLength={6}
                    maxLength={6}
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                    className="w-full mt-1 px-3 py-2.5 rounded-xl border border-slate-200 text-sm"
                  />
                </label>
              )}

              {mode !== 'otp' && (mode !== 'reset' || resetSent) ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {mode === 'reset' ? 'New Password (min 6 chars)' : 'Password'}
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/30 focus:border-[#6D28D9]"
                    />
                  </div>
                </div>
              ) : (
                mode === 'otp' && otpSent && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="block text-xs font-semibold text-slate-600">
                        Email OTP Code
                      </label>
                      <button
                        type="button"
                        disabled={resendCooldown > 0 || loading}
                        onClick={handleResendOtp}
                        className="text-xs font-semibold text-[#6D28D9] hover:underline disabled:text-slate-400 disabled:no-underline"
                      >
                        {resendCooldown > 0 ? `Resend OTP (${resendCooldown}s)` : 'Resend OTP'}
                      </button>
                    </div>
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      required
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      placeholder="Enter OTP code from email"
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm tracking-widest focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/30 focus:border-[#6D28D9]"
                    />
                  </div>
                )
              )}

              {mode === 'register' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-2">
                    {t(language, 'selectCategory')}
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {CATEGORIES.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSelectedCat(c.id)}
                        className={`p-3 rounded-xl border text-left transition ${selectedCat === c.id
                            ? 'bg-[#EDE9FE] border-[#6D28D9] text-[#0F172A]'
                            : 'bg-white border-slate-200 hover:bg-slate-50'
                          }`}
                      >
                        <div className="flex items-center gap-2 font-semibold text-sm text-[#6D28D9]">
                          {c.icon}
                          {t(language, c.labelKey)}
                        </div>
                        <p className="text-[11px] text-slate-600 mt-1 leading-snug">{c.desc}</p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white font-semibold text-sm transition shadow-sm disabled:opacity-60"
              >
                {loading
                  ? 'Please wait...'
                  : mode === 'login'
                    ? 'Sign In to FINORA'
                    : mode === 'register'
                      ? 'Create FINORA Account'
                      : mode === 'otp'
                        ? otpSent
                          ? 'Verify OTP & Login'
                          : 'Send Login OTP'
                        : resetSent ? 'Reset Password' : 'Send Reset Code'}
              </button>
            </form>

            <div className="mt-4 flex items-center justify-between text-xs text-slate-500">
              {mode !== 'otp' ? (
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setInfo('');
                    setResetCode('');
                    setResetSent(false);
                    setMode(mode === 'reset' ? 'login' : 'reset');
                  }}
                  className="text-[#6D28D9] hover:underline font-medium"
                >
                  {mode === 'reset' ? 'Back to Login' : 'Forgot password?'}
                </button>
              ) : (
                <span className="text-[11px] text-slate-400">Passwordless Email OTP Login</span>
              )}
              <span className="inline-flex items-center gap-1 text-slate-500">
                <ShieldCheck className="w-3.5 h-3.5 text-[#0D9488]" />
                Never asks for Bank/UPI PINs
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
