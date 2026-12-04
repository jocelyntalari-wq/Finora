import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  Bot,
  CalendarClock,
  FileSpreadsheet,
  FolderLock,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  MoreHorizontal,
  PiggyBank,
  Settings,
  Sun,
  Wallet,
  X,
} from 'lucide-react';
import { apiRequest, getToken, setToken } from './lib/api';
import { supabase } from './lib/supabase';
import { t } from './i18n/translations';
import { AuthOnboarding } from './components/AuthOnboarding';
import { OnboardingWizard } from './components/OnboardingWizard';
import { DashboardView } from './components/DashboardView';
import { SpendingSetup } from './components/SpendingSetup';
import { TransactionsView } from './components/TransactionsView';
import { StatementsSortView } from './components/StatementsSortView';
import { PlanningView } from './components/PlanningView';
import { PaymentsView } from './components/PaymentsView';
import { WealthHouseholdView } from './components/WealthHouseholdView';
import { InsightsAiView } from './components/InsightsAiView';
import { ToolsVaultView } from './components/ToolsVaultView';
import { ReportsSettingsView } from './components/ReportsSettingsView';
import type { LanguageCode, UserProfile } from '../shared/types';

export function App() {
  const [authenticated, setAuthenticated] = useState<boolean>(Boolean(getToken()));
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [language, setLanguage] = useState<LanguageCode>('en');
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const [spendingRefresh, setSpendingRefresh] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(() => {
    try { return localStorage.getItem('finora_dark') === '1'; } catch { return false; }
  });
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [appLoading, setAppLoading] = useState(true);
  const [profileError, setProfileError] = useState('');
  const [profileReload, setProfileReload] = useState(0);
  const profileRequest = useRef(0);

  // Persist dark mode preference
  useEffect(() => {
    try { localStorage.setItem('finora_dark', darkMode ? '1' : '0'); } catch {}
  }, [darkMode]);

  async function fetchProfile() {
    const requestId = ++profileRequest.current;
    setProfileError('');
    setAppLoading(true);
    try {
      // Use the current Supabase access token, not an older cached token.
      const { data } = await supabase.auth.getSession();
      if (requestId !== profileRequest.current) return;
      if (data.session?.access_token) {
        setToken(data.session.access_token);
      }
      const p = await apiRequest<UserProfile>('/profile');
      if (requestId !== profileRequest.current) return;
      setProfile(p);
      setLanguage(p.preferred_language || 'en');
    } catch (err: unknown) {
      if (requestId !== profileRequest.current) return;
      setProfile(null);
      setProfileError(err instanceof Error ? err.message : 'Unable to load your profile.');
    } finally {
      if (requestId === profileRequest.current) setAppLoading(false);
    }
  }

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        ++profileRequest.current;
        setToken(null);
        setAuthenticated(false);
        setProfile(null);
        setProfileError('');
        setAppLoading(false);
      } else if (session?.access_token) {
        // Keep the existing Express API client in sync with Supabase.
        setToken(session.access_token);
        setAuthenticated(true);
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (authenticated) {
      void fetchProfile();
    } else {
      supabase.auth.getSession().then(({ data }) => {
        if (cancelled) return;
        if (data.session?.access_token) {
          setToken(data.session.access_token);
          setAuthenticated(true);
        } else {
          setAppLoading(false);
        }
      }).catch(() => {
        if (!cancelled) setAppLoading(false);
      });
    }
    return () => { cancelled = true; ++profileRequest.current; };
  }, [authenticated, profileReload]);

  if (appLoading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-[#EDE9FE] via-white to-[#F0FDFA] flex flex-col items-center justify-center gap-4">
        <div className="text-center space-y-2">
          <h1 className="text-4xl font-extrabold tracking-tight text-[#6D28D9] animate-pulse">FINORA</h1>
          <p className="text-sm text-slate-500 font-medium">Your Money. Your Life. Your Future.</p>
        </div>
        <div className="w-10 h-10 rounded-full border-4 border-[#6D28D9] border-t-transparent animate-spin" />
        <p className="text-xs text-slate-400">Loading your financial dashboard…</p>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <AuthOnboarding
        language={language}
        onLanguageChange={setLanguage}
        onAuthenticated={() => {
          setAuthenticated(true);
          setProfileReload((version) => version + 1);
        }}
      />
    );
  }

  if (!profile) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] p-4">
        <div className="finora-card w-full max-w-md p-6 space-y-4">
          <h1 className="text-xl font-bold text-[#6D28D9]">FINORA</h1>
          <h2 className="font-semibold">Unable to load your profile</h2>
          <p className="text-sm text-slate-600">
            Your login session was detected, but the profile request did not complete successfully.
          </p>
          <p className="text-sm text-rose-700 break-words">{profileError || 'Profile is not available.'}</p>
          <button type="button" className="w-full rounded-xl bg-[#6D28D9] text-white p-3"
            onClick={() => setProfileReload((version) => version + 1)}>
            Retry profile
          </button>
          <button type="button" className="w-full rounded-xl border p-3" onClick={handleLogout}>
            Sign out and return to login
          </button>
        </div>
      </div>
    );
  }

  // Show onboarding wizard for new users on first login
  if (!profile.onboarding_completed) {
    return (
      <OnboardingWizard
        profile={profile}
        onCompleted={fetchProfile}
      />
    );
  }

  const navItems = [
    { id: 'dashboard',    label: t(language, 'dashboard'),    icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'transactions', label: t(language, 'transactions'), icon: <ArrowLeftRight className="w-4 h-4" /> },
    { id: 'statements',   label: t(language, 'statements'),   icon: <FileSpreadsheet className="w-4 h-4" /> },
    { id: 'planning',     label: t(language, 'planning'),     icon: <PiggyBank className="w-4 h-4" /> },
    { id: 'payments',     label: t(language, 'payments'),     icon: <CalendarClock className="w-4 h-4" /> },
    { id: 'wealth',       label: t(language, 'wealth'),       icon: <Wallet className="w-4 h-4" /> },
    { id: 'household',    label: t(language, 'household'),    icon: <Home className="w-4 h-4" /> },
    { id: 'insights',     label: t(language, 'insights'),     icon: <Bot className="w-4 h-4" /> },
    { id: 'tools',        label: t(language, 'tools'),        icon: <FolderLock className="w-4 h-4" /> },
    { id: 'reports',      label: t(language, 'reports'),      icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'settings',     label: t(language, 'settings'),     icon: <Settings className="w-4 h-4" /> },
  ];

  // Bottom nav primary items (mobile)
  const bottomNavItems = [
    { id: 'dashboard',    label: 'Home',    icon: <LayoutDashboard className="w-5 h-5" /> },
    { id: 'transactions', label: 'Txns',    icon: <ArrowLeftRight className="w-5 h-5" /> },
    { id: 'planning',     label: 'Plan',    icon: <PiggyBank className="w-5 h-5" /> },
    { id: 'payments',     label: 'Bills',   icon: <CalendarClock className="w-5 h-5" /> },
    { id: 'more',         label: 'More',    icon: <MoreHorizontal className="w-5 h-5" /> },
  ];

  async function handleLogout() {
    ++profileRequest.current;
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network errors during logout
    }
    await supabase.auth.signOut().catch(() => {});
    setToken(null);
    setAuthenticated(false);
    setProfile(null);
    setProfileError('');
    setAppLoading(false);
  }

  const sidebarActiveClass = 'bg-[#6D28D9] text-white shadow-sm';
  const sidebarInactiveClass = darkMode
    ? 'text-slate-300 hover:bg-[#6D28D9]/20 hover:text-[#A78BFA]'
    : 'text-slate-600 hover:bg-[#EDE9FE]/50 hover:text-[#6D28D9]';

  return (
    <div className={`min-h-screen flex flex-col lg:flex-row ${darkMode ? 'bg-[#0F172A]' : 'bg-[#F8FAFC]'}`}>
      {/* Mobile Header */}
      <header className={`lg:hidden border-b px-4 py-3 flex items-center justify-between sticky top-0 z-30 ${darkMode ? 'bg-[#1E293B] border-slate-700' : 'bg-white border-slate-200'}`}>
        <div>
          <span className="font-extrabold text-lg text-[#6D28D9]">FINORA</span>
          <span className="ml-2 text-[11px] px-2 py-0.5 rounded-full bg-[#EDE9FE] text-[#6D28D9] font-semibold">
            {profile.financial_category}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setDarkMode(!darkMode)}
            className={`p-2 rounded-xl border text-slate-500 hover:text-[#6D28D9] transition ${darkMode ? 'border-slate-600 text-slate-400' : 'border-slate-200'}`}
            aria-label="Toggle dark mode"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className={`p-2 rounded-xl border ${darkMode ? 'border-slate-600 text-slate-300' : 'border-slate-200 text-slate-700'}`}
            aria-label="Toggle Menu"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {/* Sidebar */}
      <aside
        className={`${
          mobileMenuOpen ? 'fixed inset-0 z-40 block' : 'hidden'
        } lg:block lg:w-64 border-r flex-shrink-0 ${darkMode ? 'bg-[#1E293B] border-slate-700' : 'bg-white border-slate-200'}`}
      >
        <div className="h-full flex flex-col justify-between p-4">
          <div className="space-y-6">
            <div className="px-2 flex items-center justify-between">
              <div>
                <h1 className="text-2xl font-extrabold tracking-tight text-[#6D28D9]">FINORA</h1>
                <p className={`text-[11px] ${darkMode ? 'text-slate-400' : 'text-slate-500'}`}>{t(language, 'tagline')}</p>
              </div>
              {mobileMenuOpen && (
                <button onClick={() => setMobileMenuOpen(false)} className={`lg:hidden p-1 ${darkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                  <X className="w-5 h-5" />
                </button>
              )}
            </div>

            <div className={`px-2 py-2.5 rounded-xl border ${darkMode ? 'bg-[#6D28D9]/20 border-[#6D28D9]/30' : 'bg-[#EDE9FE]/60 border-[#6D28D9]/15'}`}>
              <p className={`text-xs font-bold truncate ${darkMode ? 'text-white' : 'text-[#0F172A]'}`}>{profile.full_name}</p>
              <p className="text-[11px] font-semibold text-[#6D28D9]">{profile.financial_category} • INR (₹)</p>
            </div>

            <nav className="space-y-1">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition ${
                    activeTab === item.id ? sidebarActiveClass : sidebarInactiveClass
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </nav>
          </div>

          <div className={`pt-4 border-t space-y-2 ${darkMode ? 'border-slate-700' : 'border-slate-100'}`}>
            {/* Dark mode toggle (desktop sidebar) */}
            <button
              onClick={() => setDarkMode(!darkMode)}
              className={`w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border text-xs font-semibold transition ${
                darkMode
                  ? 'border-slate-600 text-slate-300 hover:bg-[#6D28D9]/20 hover:text-[#A78BFA]'
                  : 'border-slate-200 text-slate-600 hover:bg-[#EDE9FE] hover:text-[#6D28D9]'
              }`}
              aria-label="Toggle dark mode"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              {darkMode ? 'Light Mode' : 'Dark Mode'}
            </button>

            {/* Language switcher */}
            <div className="flex gap-1">
              {(['en', 'te', 'hi'] as const).map((code) => (
                <button
                  key={code}
                  onClick={async () => {
                    setLanguage(code);
                    await apiRequest('/profile/language', {
                      method: 'PUT',
                      body: JSON.stringify({ preferred_language: code }),
                    });
                  }}
                  className={`flex-1 py-1 rounded-lg text-[11px] font-semibold border ${
                    language === code
                      ? 'bg-[#EDE9FE] border-[#6D28D9] text-[#6D28D9]'
                      : darkMode
                      ? 'border-slate-600 text-slate-400'
                      : 'border-slate-200 text-slate-500'
                  }`}
                >
                  {code.toUpperCase()}
                </button>
              ))}
            </div>

            <button
              onClick={handleLogout}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 transition"
            >
              <LogOut className="w-4 h-4" />
              {t(language, 'logout')}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main
        className={`flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto pb-24 lg:pb-8 ${darkMode ? 'text-slate-100' : ''}`}
      >
        {activeTab === 'dashboard' && (
          <>
            <SpendingSetup onSaved={() => setSpendingRefresh(v => v + 1)} />
            <DashboardView key={spendingRefresh} profile={profile} language={language} onNavigate={setActiveTab} />
          </>
        )}
        {activeTab === 'transactions' && <TransactionsView />}
        {activeTab === 'statements' && <StatementsSortView />}
        {activeTab === 'planning' && <PlanningView />}
        {activeTab === 'payments' && <PaymentsView />}
        {activeTab === 'wealth' && <WealthHouseholdView mode="wealth" />}
        {activeTab === 'household' && <WealthHouseholdView mode="household" />}
        {activeTab === 'insights' && <InsightsAiView onNavigate={setActiveTab} />}
        {activeTab === 'tools' && <ToolsVaultView />}
        {(activeTab === 'reports' || activeTab === 'settings') && (
          <ReportsSettingsView
            mode={activeTab as 'reports' | 'settings'}
            profile={profile}
            language={language}
            onProfileUpdated={fetchProfile}
            onLoggedOut={() => {
              setAuthenticated(false);
              setProfile(null);
            }}
          />
        )}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav className={`lg:hidden fixed bottom-0 inset-x-0 z-20 border-t flex ${darkMode ? 'bg-[#1E293B] border-slate-700' : 'bg-white border-slate-200'}`}>
        {bottomNavItems.map((item) => {
          const isMore = item.id === 'more';
          const isActive = isMore ? mobileMoreOpen : activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => {
                if (isMore) {
                  setMobileMoreOpen(!mobileMoreOpen);
                  setMobileMenuOpen(false);
                } else {
                  setActiveTab(item.id);
                  setMobileMoreOpen(false);
                }
              }}
              className={`flex-1 flex flex-col items-center justify-center py-2 gap-0.5 text-[10px] font-semibold transition ${
                isActive
                  ? 'text-[#6D28D9]'
                  : darkMode
                  ? 'text-slate-400'
                  : 'text-slate-500'
              }`}
              aria-label={item.label}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Mobile "More" drawer — shows remaining nav items */}
      {mobileMoreOpen && (
        <div
          className={`lg:hidden fixed bottom-16 inset-x-0 z-20 border-t shadow-2xl grid grid-cols-3 gap-2 p-4 ${
            darkMode ? 'bg-[#1E293B] border-slate-700' : 'bg-white border-slate-200'
          }`}
        >
          {navItems
            .filter((n) => !['dashboard', 'transactions', 'planning', 'payments'].includes(n.id))
            .map((item) => (
              <button
                key={item.id}
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMoreOpen(false);
                }}
                className={`flex flex-col items-center justify-center gap-1 py-3 px-2 rounded-xl text-[11px] font-semibold transition ${
                  activeTab === item.id
                    ? 'bg-[#6D28D9] text-white'
                    : darkMode
                    ? 'text-slate-300 hover:bg-[#6D28D9]/20'
                    : 'text-slate-600 hover:bg-[#EDE9FE]/50'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

export default App;
