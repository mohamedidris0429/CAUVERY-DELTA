import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { LogIn, ShieldAlert, ShieldCheck } from 'lucide-react';
import { auth } from '../../lib/firebase.ts';
import { DEFAULT_FARE_SETTINGS } from '../../lib/fareEngine.ts';
import {
  checkIsAdmin,
  signInWithGoogle,
  signOutUser,
  subscribeAllDriversAdmin,
  subscribeAllEmergencyAlertsAdmin,
  subscribeAllRidesAdmin,
  subscribeAllSafetyIncidentsAdmin,
  subscribeAllSupportTicketsAdmin,
  subscribeAllUsersAdmin,
  subscribeFareSettings,
  subscribeOnlineDriverLocations,
  subscribePlatformConfig,
} from '../../services/firestoreMobility.ts';
import type {
  DriverLiveLocation,
  DriverProfile,
  EmergencyAlert,
  FareSetting,
  PlatformConfig,
  RideRecord,
  SafetyIncident,
  SupportTicket,
  UserProfile,
} from '../../types/mobility.ts';
import { AdminDashboard } from '../../components/AdminDashboard.tsx';
import { ErrorBoundary } from '../../components/ErrorBoundary.tsx';
import { TopNav } from '../../components/TopNav.tsx';

function AdminShell() {
  const [language, setLanguage] = useState<'en' | 'ta'>('en');
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [fareSettings, setFareSettings] = useState<FareSetting[]>(DEFAULT_FARE_SETTINGS);
  const [platformConfig, setPlatformConfig] = useState<PlatformConfig>({
    id: 'commission',
    commissionPercent: 15,
  });
  const [onlineDrivers, setOnlineDrivers] = useState<DriverLiveLocation[]>([]);
  const [adminDrivers, setAdminDrivers] = useState<DriverProfile[]>([]);
  const [adminRides, setAdminRides] = useState<RideRecord[]>([]);
  const [adminAlerts, setAdminAlerts] = useState<EmergencyAlert[]>([]);
  const [adminIncidents, setAdminIncidents] = useState<SafetyIncident[]>([]);
  const [adminSupportTickets, setAdminSupportTickets] = useState<SupportTicket[]>([]);
  const [adminUsers, setAdminUsers] = useState<UserProfile[]>([]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthError(null);
      if (nextUser) {
        try {
          const adminFlag = await checkIsAdmin(nextUser);
          setIsAdmin(adminFlag);
        } catch {
          setIsAdmin(false);
        } finally {
          setAuthReady(true);
        }
      } else {
        setIsAdmin(false);
        setAuthReady(true);
        setAdminDrivers([]);
        setAdminRides([]);
        setAdminAlerts([]);
        setAdminIncidents([]);
        setAdminSupportTickets([]);
        setAdminUsers([]);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!user || !isAdmin) return;
    const unsubs = [
      subscribeFareSettings(setFareSettings),
      subscribePlatformConfig(setPlatformConfig),
      subscribeOnlineDriverLocations(setOnlineDrivers),
      subscribeAllDriversAdmin(setAdminDrivers),
      subscribeAllRidesAdmin(setAdminRides),
      subscribeAllEmergencyAlertsAdmin(setAdminAlerts),
      subscribeAllSafetyIncidentsAdmin(setAdminIncidents),
      subscribeAllSupportTicketsAdmin(setAdminSupportTickets),
      subscribeAllUsersAdmin(setAdminUsers),
    ];
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [user?.uid, isAdmin]);

  const handleSignIn = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Admin Sign-In failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    try {
      await signOutUser();
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <TopNav
        portalMode="admin"
        portalSubtitle="Restricted Operations"
        activeTab="admin"
        onTabChange={() => {}}
        language={language}
        onLanguageChange={setLanguage}
        user={user}
        isAdmin={isAdmin}
        onSignIn={() => void handleSignIn()}
        onSignOut={() => void handleSignOut()}
        authBusy={authBusy}
      />

      <main className="flex-1">
        {!authReady ? (
          <div className="max-w-xl mx-auto px-4 py-16 text-center text-sm text-slate-600">
            Verifying administrator credentials...
          </div>
        ) : !user ? (
          <div className="max-w-lg mx-auto px-4 py-12">
            <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5 shadow-sm">
              <div className="space-y-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-rose-900 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-md">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Admin Operations Console
                </span>
                <h1 className="text-xl font-bold text-slate-900">
                  Authorized Administrator Sign-In
                </h1>
                <p className="text-sm text-slate-600">
                  Access Captain document approvals, Women Safety Plus verifications, fare matrices,
                  SOS oversight, and operational reports.
                </p>
              </div>

              {authError && (
                <p className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">
                  {authError}
                </p>
              )}

              <button
                type="button"
                disabled={authBusy}
                onClick={() => void handleSignIn()}
                className="w-full py-3 rounded-xl bg-rose-800 hover:bg-rose-900 text-white font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <LogIn className="w-4 h-4" />
                {authBusy ? 'Verifying...' : 'Sign In with Google (Admin)'}
              </button>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <a href="/rider/" className="font-semibold text-teal-700 underline">
                  Rider App
                </a>
                <a href="/captain/" className="font-semibold text-slate-800 underline">
                  Captain App
                </a>
                <a href="/" className="font-semibold text-slate-600 underline">
                  Main Portal
                </a>
              </div>
            </div>
          </div>
        ) : !isAdmin ? (
          <div className="max-w-lg mx-auto px-4 py-12">
            <div className="bg-white border border-rose-300 rounded-2xl p-6 space-y-4">
              <div className="flex items-center gap-2 text-rose-900 font-bold text-base">
                <ShieldAlert className="w-5 h-5" />
                Admin Authorization Required
              </div>
              <p className="text-sm text-slate-700">
                Account <span className="font-semibold">{user.email}</span> is not registered as a
                verified administrator in <span className="font-mono">/admins</span>.
              </p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer"
                >
                  Sign Out
                </button>
                <a
                  href="/rider/"
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-800"
                >
                  Rider App
                </a>
                <a
                  href="/captain/"
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-800"
                >
                  Captain App
                </a>
              </div>
            </div>
          </div>
        ) : (
          <AdminDashboard
            isAdmin={isAdmin}
            adminUid={user.uid}
            drivers={adminDrivers}
            onlineDrivers={onlineDrivers}
            rides={adminRides}
            users={adminUsers}
            fareSettings={fareSettings}
            platformConfig={platformConfig}
            emergencyAlerts={adminAlerts}
            safetyIncidents={adminIncidents}
            supportTickets={adminSupportTickets}
          />
        )}
      </main>
    </div>
  );
}

export default function AdminApp() {
  return (
    <ErrorBoundary>
      <AdminShell />
    </ErrorBoundary>
  );
}
