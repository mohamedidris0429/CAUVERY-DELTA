import type { User } from 'firebase/auth';
import { LogIn, LogOut, ShieldCheck } from 'lucide-react';

export type AppTab = 'customer' | 'captain' | 'safety' | 'admin' | 'atlas';

interface TopNavProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  language: 'en' | 'ta';
  onLanguageChange: (lang: 'en' | 'ta') => void;
  user: User | null;
  isAdmin: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  authBusy: boolean;
}

export function TopNav({
  activeTab,
  onTabChange,
  language,
  onLanguageChange,
  user,
  isAdmin,
  onSignIn,
  onSignOut,
  authBusy,
}: TopNavProps) {
  const navItems: Array<{ id: AppTab; labelEn: string; labelTa: string; adminOnly?: boolean }> = [
    { id: 'customer', labelEn: 'Book Ride', labelTa: 'பயணம்' },
    { id: 'captain', labelEn: 'Captain', labelTa: 'ஓட்டுநர்' },
    { id: 'safety', labelEn: 'Women Safety', labelTa: 'பாதுகாப்பு' },
    { id: 'atlas', labelEn: 'Delta Atlas', labelTa: 'டெல்டா வரைபடம்' },
    ...(isAdmin ? [{ id: 'admin' as AppTab, labelEn: 'Admin Ops', labelTa: 'நிர்வாகம்' }] : []),
  ];

  return (
    <header className="w-full bg-white border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        {/* Left: Brand Title */}
        <button
          type="button"
          onClick={() => onTabChange('customer')}
          className="flex items-center gap-2.5 text-left shrink-0 cursor-pointer"
        >
          <span className="w-8 h-8 rounded-lg bg-teal-700 text-white font-bold text-sm flex items-center justify-center tracking-tight">
            CD
          </span>
          <span className="leading-tight">
            <span className="block font-bold text-slate-900 text-sm sm:text-base whitespace-nowrap">
              {language === 'ta' ? 'காவிரி டெல்டா மொபிலிட்டி' : 'Cauvery Delta Mobility'}
            </span>
          </span>
        </button>

        {/* Center: Primary Navigation */}
        <nav aria-label="Primary" className="hidden md:flex items-center gap-1">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                className={`px-3 py-2 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                {language === 'ta' ? item.labelTa : item.labelEn}
              </button>
            );
          })}
        </nav>

        {/* Right: Language & Auth Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onLanguageChange(language === 'en' ? 'ta' : 'en')}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            title="Switch English / Tamil"
          >
            {language === 'en' ? 'தமிழ்' : 'English'}
          </button>

          {user ? (
            <div className="flex items-center gap-2">
              {isAdmin && (
                <ShieldCheck
                  className="w-4 h-4 text-teal-700 hidden sm:block"
                  aria-label="Verified Admin"
                />
              )}
              <span className="hidden lg:inline text-xs font-medium text-slate-600 max-w-[140px] truncate">
                {user.displayName || user.email}
              </span>
              <button
                type="button"
                onClick={onSignOut}
                disabled={authBusy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                <LogOut className="w-3.5 h-3.5" />
                {language === 'ta' ? 'வெளியேறு' : 'Sign Out'}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              disabled={authBusy}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-teal-700 text-white text-xs sm:text-sm font-semibold hover:bg-teal-800 whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <LogIn className="w-3.5 h-3.5" />
              {authBusy ? 'Signing in...' : language === 'ta' ? 'உள்நுழைக' : 'Sign In'}
            </button>
          )}
        </div>
      </div>

      {/* Mobile Secondary Nav */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden border-t border-slate-100 px-3 py-2 flex items-center gap-1 overflow-x-auto"
      >
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer ${
                active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {language === 'ta' ? item.labelTa : item.labelEn}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
