import { useEffect, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Bike, Compass, LogIn, ShieldAlert, Wallet } from 'lucide-react';
import { auth } from '../../lib/firebase.ts';
import { registerWebPushToken, subscribeForegroundFcm } from '../../lib/fcm.ts';
import {
  checkIsAdmin,
  ensureUserProfile,
  markNotificationAsRead,
  signInWithGoogle,
  signOutUser,
  subscribeDriverAssignedRides,
  subscribeMyDriverProfile,
  subscribeMySupportTickets,
  subscribeNotifications,
  subscribePlatformConfig,
  subscribeSearchingRidesForDriver,
  subscribeUserProfile,
} from '../../services/firestoreMobility.ts';
import type {
  AppNotification,
  DriverProfile,
  PlatformConfig,
  RideRecord,
  SupportTicket,
  UserProfile,
} from '../../types/mobility.ts';
import { CaptainDashboard } from '../../components/CaptainDashboard.tsx';
import { ErrorBoundary } from '../../components/ErrorBoundary.tsx';
import { PhoneAuthWidget } from '../../components/PhoneAuthWidget.tsx';
import { QuotaBanner } from '../../components/QuotaBanner.tsx';
import { TopNav, type AppTab } from '../../components/TopNav.tsx';

function CaptainShell() {
  const [activeTab, setActiveTab] = useState<AppTab>('captain');
  const [language, setLanguage] = useState<'en' | 'ta'>('en');
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [loginMethod, setLoginMethod] = useState<'PHONE' | 'GOOGLE'>('PHONE');
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [pushStatusMessage, setPushStatusMessage] = useState<string | null>(null);

  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [driverProfileLoaded, setDriverProfileLoaded] = useState(false);
  const [platformConfig, setPlatformConfig] = useState<PlatformConfig>({
    id: 'commission',
    commissionPercent: 15,
  });
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);

  const [myDriverProfile, setMyDriverProfile] = useState<DriverProfile | null>(null);
  const [driverSearchingRides, setDriverSearchingRides] = useState<RideRecord[]>([]);
  const [driverAssignedRides, setDriverAssignedRides] = useState<RideRecord[]>([]);

  useEffect(() => {
    const onQuota = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthError(null);
      if (nextUser) {
        setProfileLoading(true);
        setDriverProfileLoaded(false);
        try {
          const profile = await ensureUserProfile(nextUser, language, 'DRIVER');
          setUserProfile(profile);
          const adminFlag = await checkIsAdmin(nextUser);
          setIsAdmin(adminFlag);
        } catch (err) {
          setIsAdmin(false);
          setAuthError(err instanceof Error ? err.message : 'Unable to load Captain account.');
        } finally {
          setProfileLoading(false);
          setAuthReady(true);
        }
      } else {
        setIsAdmin(false);
        setUserProfile(null);
        setProfileLoading(false);
        setDriverProfileLoaded(false);
        setAuthReady(true);
        setPushStatusMessage(null);
        setNotifications([]);
        setSupportTickets([]);
        setMyDriverProfile(null);
        setDriverSearchingRides([]);
        setDriverAssignedRides([]);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!user) return;
    const unsubs = [
      subscribeUserProfile(user.uid, setUserProfile),
      subscribePlatformConfig(setPlatformConfig),
      subscribeNotifications(user.uid, setNotifications),
      subscribeMySupportTickets(user.uid, setSupportTickets),
      subscribeMyDriverProfile(user.uid, (drv) => {
        setMyDriverProfile(drv);
        setDriverProfileLoaded(true);
      }),
      subscribeDriverAssignedRides(user.uid, setDriverAssignedRides),
    ];

    let unsubFcmForeground = () => {};
    void subscribeForegroundFcm((payload) => {
      const title = payload.notification?.title || 'Cauvery Delta Captain Update';
      const body = payload.notification?.body || '';
      setPushStatusMessage(`${title}${body ? `: ${body}` : ''}`);
    }).then((fn) => {
      unsubFcmForeground = fn;
    });

    return () => {
      unsubs.forEach((u) => u());
      unsubFcmForeground();
    };
  }, [user?.uid]);

  useEffect(() => {
    if (!user || !myDriverProfile || myDriverProfile.verificationStatus !== 'APPROVED') {
      setDriverSearchingRides([]);
      return;
    }
    const unsub = subscribeSearchingRidesForDriver(myDriverProfile, setDriverSearchingRides);
    return () => unsub();
  }, [user?.uid, myDriverProfile]);

  const handleEnablePush = async () => {
    if (!user) return;
    const res = await registerWebPushToken(user.uid);
    if (res.registered) {
      setPushStatusMessage('Web Push notifications enabled on this browser.');
    } else {
      setPushStatusMessage(res.reason || 'Unable to enable Web Push.');
    }
  };

  const handleSignIn = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    try {
      await signOutUser();
      setActiveTab('captain');
    } finally {
      setAuthBusy(false);
    }
  };

  const roleBlocked =
    Boolean(user) &&
    !profileLoading &&
    driverProfileLoaded &&
    userProfile?.role === 'CUSTOMER' &&
    myDriverProfile === null &&
    !isAdmin;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <QuotaBanner visible={quotaExceeded} onDismiss={() => setQuotaExceeded(false)} />
      <TopNav
        portalMode="captain"
        portalSubtitle="Driver Partner App"
        activeTab={activeTab === 'captain' ? 'captain' : 'captain'}
        onTabChange={() => setActiveTab('captain')}
        language={language}
        onLanguageChange={setLanguage}
        user={user}
        isAdmin={isAdmin}
        onSignIn={() => void handleSignIn()}
        onSignOut={() => void handleSignOut()}
        authBusy={authBusy}
        notifications={notifications}
        onMarkNotificationRead={(id) => {
          if (user) void markNotificationAsRead(user.uid, id);
        }}
        onEnablePush={handleEnablePush}
        pushStatusMessage={pushStatusMessage}
      />

      <main className="flex-1">
        {!authReady || profileLoading || (user && !driverProfileLoaded) ? (
          <div className="max-w-xl mx-auto px-4 py-16 text-center text-sm text-slate-600">
            Loading Cauvery Delta Captain session...
          </div>
        ) : !user ? (
          <div className="max-w-xl mx-auto px-4 py-10">
            <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5 shadow-sm">
              <div className="space-y-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-900 bg-slate-100 border border-slate-300 px-2.5 py-1 rounded-md">
                  <Bike className="w-3.5 h-3.5" />
                  Cauvery Delta Captain
                </span>
                <h1 className="text-2xl font-bold text-slate-900">
                  {language === 'ta'
                    ? 'காவிரி டெல்டா கேப்டன் உள்நுழைவு'
                    : 'Sign in or Onboard as a Two-Wheeler Captain'}
                </h1>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Register your Gear Bike or Scooty, submit Driving License &amp; RC verification,
                  go online across Thanjavur, Tiruvarur, Nagapattinam &amp; Mayiladuthurai, and
                  accept live customer ride requests.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-700">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-start gap-2.5">
                  <Compass className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
                  <span>Real-time GPS broadcast, pickup OTP start &amp; turn-by-turn navigation.</span>
                </div>
                <div className="bg-teal-50/70 border border-teal-200 rounded-xl p-3 flex items-start gap-2.5">
                  <Wallet className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                  <span>Instant earnings breakdown with {platformConfig.commissionPercent}% platform fee.</span>
                </div>
              </div>

              {authError && (
                <p className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">
                  {authError}
                </p>
              )}

              <div className="flex bg-slate-100 p-1 rounded-xl text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setLoginMethod('PHONE')}
                  className={`flex-1 py-2 rounded-lg cursor-pointer ${
                    loginMethod === 'PHONE' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Mobile Number (SMS OTP)
                </button>
                <button
                  type="button"
                  onClick={() => setLoginMethod('GOOGLE')}
                  className={`flex-1 py-2 rounded-lg cursor-pointer ${
                    loginMethod === 'GOOGLE' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Google Account
                </button>
              </div>

              {loginMethod === 'PHONE' ? (
                <PhoneAuthWidget
                  defaultRole="DRIVER"
                  language={language}
                  onSignedIn={(u) => setUser(u)}
                />
              ) : (
                <div className="space-y-3">
                  {authError && (
                    <p className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">
                      {authError}
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => void handleSignIn()}
                    className="w-full py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <LogIn className="w-4 h-4" />
                    {authBusy ? 'Signing in...' : 'Continue with Google (Captain Account)'}
                  </button>
                </div>
              )}

              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>Need to book a ride as a customer?</span>
                <div className="flex items-center gap-3">
                  <a href="/rider/" className="font-semibold text-teal-700 underline">
                    Open Rider App
                  </a>
                  <a href="/" className="font-semibold text-slate-700 underline">
                    Main Portal
                  </a>
                </div>
              </div>
            </div>
          </div>
        ) : roleBlocked ? (
          <div className="max-w-xl mx-auto px-4 py-12">
            <div className="bg-white border border-amber-300 rounded-2xl p-6 space-y-4">
              <div className="flex items-center gap-2 text-amber-900 font-bold text-base">
                <ShieldAlert className="w-5 h-5" />
                Rider Account Restricted on Captain App
              </div>
              <p className="text-sm text-slate-700 leading-relaxed">
                Your signed-in Google account (<span className="font-semibold">{user.email}</span>)
                is registered with role <span className="font-mono font-bold">CUSTOMER</span> and
                does not have a Captain profile. Strict role-based access keeps Rider and Captain
                accounts separate.
              </p>
              <div className="flex flex-wrap gap-3">
                <a
                  href="/rider/"
                  className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-bold"
                >
                  Open Rider App
                </a>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  Sign Out &amp; Use Captain Account
                </button>
              </div>
            </div>
          </div>
        ) : (
          <CaptainDashboard
            uid={user.uid}
            displayName={user.displayName || user.email?.split('@')[0] || ''}
            driverProfile={myDriverProfile}
            searchingRides={driverSearchingRides}
            assignedRides={driverAssignedRides}
            commissionPercent={platformConfig.commissionPercent}
            myTickets={supportTickets}
            onRequireSignIn={() => void handleSignIn()}
          />
        )}
      </main>
    </div>
  );
}

export default function CaptainApp() {
  const mapsApiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';

  return (
    <ErrorBoundary>
      {mapsApiKey ? (
        <APIProvider apiKey={mapsApiKey} region="IN">
          <CaptainShell />
        </APIProvider>
      ) : (
        <CaptainShell />
      )}
    </ErrorBoundary>
  );
}
