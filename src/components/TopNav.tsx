import { useState } from 'react';
import type { User } from 'firebase/auth';
import { Bell, CheckCheck, LogIn, LogOut, ShieldCheck } from 'lucide-react';
import { isWebPushConfigured } from '../lib/fcm.ts';
import type { AppNotification } from '../types/mobility.ts';

export type AppTab = 'customer' | 'captain' | 'safety' | 'admin' | 'atlas';

export type PortalMode = 'unified' | 'rider' | 'captain' | 'admin';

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
  notifications?: AppNotification[];
  onMarkNotificationRead?: (notifId: string) => void;
  onEnablePush?: () => Promise<void>;
  pushStatusMessage?: string | null;
  portalMode?: PortalMode;
  portalSubtitle?: string;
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
  notifications = [],
  onMarkNotificationRead,
  onEnablePush,
  pushStatusMessage,
  portalMode = 'unified',
  portalSubtitle,
}: TopNavProps) {
  const [notifOpen, setNotifOpen] = useState(false);
  const unreadCount = notifications.filter((n) => !n.read).length;

  const navItems: Array<{ id: AppTab; labelEn: string; labelTa: string; adminOnly?: boolean }> =
    portalMode === 'rider'
      ? [
          { id: 'customer', labelEn: 'Book Ride', labelTa: 'பயணம்' },
          { id: 'safety', labelEn: 'Women Safety', labelTa: 'பாதுகாப்பு' },
          { id: 'atlas', labelEn: 'Delta Atlas', labelTa: 'டெல்டா வரைபடம்' },
        ]
      : portalMode === 'captain'
        ? [{ id: 'captain', labelEn: 'Captain Console', labelTa: 'ஓட்டுநர் தளம்' }]
        : portalMode === 'admin'
          ? [{ id: 'admin', labelEn: 'Admin Ops', labelTa: 'நிர்வாகம்' }]
          : [
              { id: 'customer', labelEn: 'Book Ride', labelTa: 'பயணம்' },
              { id: 'captain', labelEn: 'Captain', labelTa: 'ஓட்டுநர்' },
              { id: 'safety', labelEn: 'Women Safety', labelTa: 'பாதுகாப்பு' },
              { id: 'atlas', labelEn: 'Delta Atlas', labelTa: 'டெல்டா வரைபடம்' },
              ...(isAdmin
                ? [{ id: 'admin' as AppTab, labelEn: 'Admin Ops', labelTa: 'நிர்வாகம்' }]
                : []),
            ];

  const homeTab: AppTab =
    portalMode === 'captain' ? 'captain' : portalMode === 'admin' ? 'admin' : 'customer';

  const brandTitle =
    portalMode === 'rider'
      ? language === 'ta'
        ? 'காவிரி டெல்டா பயணி'
        : 'Cauvery Delta Rider'
      : portalMode === 'captain'
        ? language === 'ta'
          ? 'காவிரி டெல்டா கேப்டன்'
          : 'Cauvery Delta Captain'
        : portalMode === 'admin'
          ? language === 'ta'
            ? 'காவிரி டெல்டா நிர்வாகம்'
            : 'Cauvery Delta Admin'
          : language === 'ta'
            ? 'காவிரி டெல்டா மொபிலிட்டி'
            : 'Cauvery Delta Mobility';

  return (
    <header className="w-full bg-white border-b border-slate-200 relative z-30">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        {/* Left: Brand Title */}
        <button
          type="button"
          onClick={() => onTabChange(homeTab)}
          className="flex items-center gap-2.5 text-left shrink-0 cursor-pointer"
        >
          <span
            className={`w-8 h-8 rounded-lg text-white font-bold text-sm flex items-center justify-center tracking-tight ${
              portalMode === 'captain'
                ? 'bg-slate-900'
                : portalMode === 'admin'
                  ? 'bg-rose-800'
                  : 'bg-teal-700'
            }`}
          >
            {portalMode === 'captain' ? 'CC' : portalMode === 'admin' ? 'CA' : 'CD'}
          </span>
          <span className="leading-tight">
            <span className="block font-bold text-slate-900 text-sm sm:text-base whitespace-nowrap">
              {brandTitle}
            </span>
            {portalSubtitle && (
              <span className="block text-[11px] font-medium text-slate-500 whitespace-nowrap">
                {portalSubtitle}
              </span>
            )}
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

        {/* Right: Language, Notifications & Auth Controls */}
        <div className="flex items-center gap-2 shrink-0 relative">
          <button
            type="button"
            onClick={() => onLanguageChange(language === 'en' ? 'ta' : 'en')}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            title="Switch English / Tamil"
          >
            {language === 'en' ? 'தமிழ்' : 'English'}
          </button>

          {user && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((prev) => !prev)}
                aria-label="Notifications"
                className="relative p-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-700 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white border border-slate-200 rounded-xl shadow-lg p-3 space-y-2.5 z-50">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <span className="text-xs font-bold text-slate-900">
                      Notifications ({notifications.length})
                    </span>
                    {onEnablePush &&
                      (isWebPushConfigured() ? (
                        <button
                          type="button"
                          onClick={() => void onEnablePush()}
                          className="text-[11px] font-semibold text-teal-700 hover:underline cursor-pointer"
                        >
                          Enable Web Push
                        </button>
                      ) : (
                        <span className="text-[11px] font-medium text-slate-500">
                          Web Push: Not Configured
                        </span>
                      ))}
                  </div>

                  {pushStatusMessage && (
                    <p className="text-[11px] bg-slate-50 border border-slate-200 rounded-md p-2 text-slate-700">
                      {pushStatusMessage}
                    </p>
                  )}

                  {notifications.length === 0 ? (
                    <p className="text-xs text-slate-500 py-2">No notifications yet.</p>
                  ) : (
                    <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                      {notifications.slice(0, 12).map((n) => (
                        <div
                          key={n.id}
                          className={`py-2 text-xs space-y-1 ${n.read ? 'opacity-70' : ''}`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-bold text-slate-900">{n.title}</p>
                            {!n.read && onMarkNotificationRead && (
                              <button
                                type="button"
                                onClick={() => onMarkNotificationRead(n.id)}
                                title="Mark as read"
                                className="text-teal-700 hover:text-teal-900 shrink-0 cursor-pointer"
                              >
                                <CheckCheck className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          <p className="text-slate-600">{n.body}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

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
