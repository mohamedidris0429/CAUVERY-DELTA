import { useEffect, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Bike, LogIn, MapPin, Shield, ShieldAlert } from 'lucide-react';
import { auth } from '../../lib/firebase.ts';
import { registerWebPushToken, subscribeForegroundFcm } from '../../lib/fcm.ts';
import { DEFAULT_FARE_SETTINGS } from '../../lib/fareEngine.ts';
import {
  checkIsAdmin,
  ensureUserProfile,
  markNotificationAsRead,
  signInWithGoogle,
  signOutUser,
  subscribeCustomerEmergencyAlerts,
  subscribeCustomerRides,
  subscribeFareSettings,
  subscribeMySafetyIncidents,
  subscribeMySupportTickets,
  subscribeNotifications,
  subscribeOnlineDriverLocations,
  subscribeSavedLocations,
  subscribeTrustedContacts,
  subscribeUserProfile,
  subscribeWalletLedger,
} from '../../services/firestoreMobility.ts';
import type {
  AppNotification,
  DriverLiveLocation,
  EmergencyAlert,
  FareSetting,
  RideRecord,
  SafetyIncident,
  SavedLocation,
  SupportTicket,
  TrustedContact,
  UserProfile,
  WalletLedgerEntry,
} from '../../types/mobility.ts';
import { CustomerPortal } from '../../components/CustomerPortal.tsx';
import { DeltaAtlasView } from '../../components/DeltaAtlasView.tsx';
import { ErrorBoundary } from '../../components/ErrorBoundary.tsx';
import { LiveSharePublicView } from '../../components/LiveSharePublicView.tsx';
import { PhoneAuthWidget } from '../../components/PhoneAuthWidget.tsx';
import { QuotaBanner } from '../../components/QuotaBanner.tsx';
import { TopNav, type AppTab } from '../../components/TopNav.tsx';
import { WomenSafetyHub } from '../../components/WomenSafetyHub.tsx';

function RiderShell() {
  const [activeTab, setActiveTab] = useState<AppTab>('customer');
  const [language, setLanguage] = useState<'en' | 'ta'>('en');
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [loginMethod, setLoginMethod] = useState<'PHONE' | 'GOOGLE'>('PHONE');
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [pushStatusMessage, setPushStatusMessage] = useState<string | null>(null);
  const [fcmToken, setFcmToken] = useState<string | null>(null);

  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [fareSettings, setFareSettings] = useState<FareSetting[]>(DEFAULT_FARE_SETTINGS);
  const [onlineDrivers, setOnlineDrivers] = useState<DriverLiveLocation[]>([]);
  const [myRides, setMyRides] = useState<RideRecord[]>([]);
  const [savedLocations, setSavedLocations] = useState<SavedLocation[]>([]);
  const [walletLedger, setWalletLedger] = useState<WalletLedgerEntry[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [trustedContacts, setTrustedContacts] = useState<TrustedContact[]>([]);
  const [emergencyAlerts, setEmergencyAlerts] = useState<EmergencyAlert[]>([]);
  const [safetyIncidents, setSafetyIncidents] = useState<SafetyIncident[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);

  const shareId = new URLSearchParams(window.location.search).get('share');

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
        try {
          const profile = await ensureUserProfile(nextUser, language, 'CUSTOMER');
          setUserProfile(profile);
          const adminFlag = await checkIsAdmin(nextUser);
          setIsAdmin(adminFlag);
        } catch (err) {
          setIsAdmin(false);
          setAuthError(err instanceof Error ? err.message : 'Unable to load Rider profile.');
        } finally {
          setProfileLoading(false);
          setAuthReady(true);
        }
      } else {
        setIsAdmin(false);
        setUserProfile(null);
        setProfileLoading(false);
        setAuthReady(true);
        setFcmToken(null);
        setPushStatusMessage(null);
        setMyRides([]);
        setSavedLocations([]);
        setWalletLedger([]);
        setNotifications([]);
        setTrustedContacts([]);
        setEmergencyAlerts([]);
        setSafetyIncidents([]);
        setSupportTickets([]);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!user) return;
    const unsubs = [
      subscribeUserProfile(user.uid, setUserProfile),
      subscribeFareSettings(setFareSettings),
      subscribeOnlineDriverLocations(setOnlineDrivers),
      subscribeCustomerRides(user.uid, setMyRides),
      subscribeSavedLocations(user.uid, setSavedLocations),
      subscribeWalletLedger(user.uid, setWalletLedger),
      subscribeNotifications(user.uid, setNotifications),
      subscribeTrustedContacts(user.uid, setTrustedContacts),
      subscribeCustomerEmergencyAlerts(user.uid, setEmergencyAlerts),
      subscribeMySafetyIncidents(user.uid, setSafetyIncidents),
      subscribeMySupportTickets(user.uid, setSupportTickets),
    ];

    let unsubFcmForeground = () => {};
    void subscribeForegroundFcm((payload) => {
      const title = payload.notification?.title || 'Cauvery Delta Rider Update';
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

  const handleEnablePush = async () => {
    if (!user) return;
    const res = await registerWebPushToken(user.uid);
    if (res.registered && res.token) {
      setFcmToken(res.token);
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
      setActiveTab('customer');
    } finally {
      setAuthBusy(false);
    }
  };

  if (shareId) {
    return (
      <>
        <QuotaBanner visible={quotaExceeded} onDismiss={() => setQuotaExceeded(false)} />
        <LiveSharePublicView shareId={shareId} homeHref="/rider/" />
      </>
    );
  }

  const safeTab: AppTab =
    activeTab === 'safety' || activeTab === 'atlas' ? activeTab : 'customer';
  const roleBlocked =
    Boolean(user) &&
    !profileLoading &&
    userProfile?.role === 'DRIVER' &&
    !isAdmin;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <QuotaBanner visible={quotaExceeded} onDismiss={() => setQuotaExceeded(false)} />
      <TopNav
        portalMode="rider"
        portalSubtitle="Customer App"
        activeTab={safeTab}
        onTabChange={setActiveTab}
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
        {!authReady || profileLoading ? (
          <div className="max-w-xl mx-auto px-4 py-16 text-center text-sm text-slate-600">
            Loading Cauvery Delta Rider session...
          </div>
        ) : !user ? (
          <div className="max-w-xl mx-auto px-4 py-10">
            <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5 shadow-sm">
              <div className="space-y-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-teal-800 bg-teal-50 border border-teal-200 px-2.5 py-1 rounded-md">
                  <Bike className="w-3.5 h-3.5" />
                  Cauvery Delta Rider
                </span>
                <h1 className="text-2xl font-bold text-slate-900">
                  {language === 'ta'
                    ? 'காவிரி டெல்டா பயணி உள்நுழைவு'
                    : 'Sign in or Register as a Rider'}
                </h1>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Book Gear Bike and Scooty rides across Thanjavur, Tiruvarur, Nagapattinam, and
                  Mayiladuthurai with Men&apos;s Rides, Women Safety Plus, real-time GPS tracking,
                  and pickup OTP security.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-700">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-start gap-2.5">
                  <MapPin className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                  <span>Live Google Maps routing, Saved Locations &amp; Scheduled rides.</span>
                </div>
                <div className="bg-rose-50/70 border border-rose-200 rounded-xl p-3 flex items-start gap-2.5">
                  <Shield className="w-4 h-4 text-rose-800 shrink-0 mt-0.5" />
                  <span>Women Safety Plus matched strictly to verified female Captains.</span>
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
                  defaultRole="CUSTOMER"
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
                    className="w-full py-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <LogIn className="w-4 h-4" />
                    {authBusy ? 'Signing in...' : 'Continue with Google (Rider Account)'}
                  </button>
                </div>
              )}

              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>Looking to drive a two-wheeler?</span>
                <div className="flex items-center gap-3">
                  <a href="/captain/" className="font-semibold text-slate-900 underline">
                    Open Captain App
                  </a>
                  <a href="/" className="font-semibold text-teal-700 underline">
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
                Captain Account Restricted on Rider App
              </div>
              <p className="text-sm text-slate-700 leading-relaxed">
                Your signed-in Google account (<span className="font-semibold">{user.email}</span>)
                has role <span className="font-mono font-bold">DRIVER</span>. Strict role-based
                access requires Rider booking accounts (<span className="font-mono">CUSTOMER</span>)
                here.
              </p>
              <div className="flex flex-wrap gap-3">
                <a
                  href="/captain/"
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold"
                >
                  Open Captain App
                </a>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  Sign Out &amp; Use Rider Account
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            {safeTab === 'customer' && (
              <CustomerPortal
                uid={user.uid}
                user={user}
                userProfile={userProfile}
                displayName={user.displayName || user.email?.split('@')[0] || 'Delta Rider'}
                language={language}
                fareSettings={fareSettings}
                onlineDrivers={onlineDrivers}
                myRides={myRides}
                savedLocations={savedLocations}
                walletLedger={walletLedger}
                trustedContacts={trustedContacts}
                myTickets={supportTickets}
                fcmToken={fcmToken}
                onRequireSignIn={() => void handleSignIn()}
              />
            )}

            {safeTab === 'safety' && (
              <WomenSafetyHub
                uid={user.uid}
                language={language}
                trustedContacts={trustedContacts}
                emergencyAlerts={emergencyAlerts}
                safetyIncidents={safetyIncidents}
                onRequireSignIn={() => void handleSignIn()}
              />
            )}

            {safeTab === 'atlas' && <DeltaAtlasView language={language} />}
          </>
        )}
      </main>
    </div>
  );
}

export default function RiderApp() {
  const mapsApiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';

  return (
    <ErrorBoundary>
      {mapsApiKey ? (
        <APIProvider apiKey={mapsApiKey} region="IN">
          <RiderShell />
        </APIProvider>
      ) : (
        <RiderShell />
      )}
    </ErrorBoundary>
  );
}
