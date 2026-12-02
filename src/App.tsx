import { useEffect, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Shield } from 'lucide-react';
import { auth } from './lib/firebase.ts';
import { DEFAULT_FARE_SETTINGS } from './lib/fareEngine.ts';
import {
  checkIsAdmin,
  ensureUserProfile,
  signInWithGoogle,
  signOutUser,
  subscribeAllDriversAdmin,
  subscribeAllEmergencyAlertsAdmin,
  subscribeAllRidesAdmin,
  subscribeAllSafetyIncidentsAdmin,
  subscribeCustomerEmergencyAlerts,
  subscribeCustomerRides,
  subscribeDriverAssignedRides,
  subscribeFareSettings,
  subscribeMyDriverProfile,
  subscribeMySafetyIncidents,
  subscribeMySupportTickets,
  subscribeOnlineDriverLocations,
  subscribeSearchingRidesForDriver,
  subscribeTripSharePublic,
  subscribeTrustedContacts,
} from './services/firestoreMobility.ts';
import type {
  DriverLiveLocation,
  DriverProfile,
  EmergencyAlert,
  FareSetting,
  RideRecord,
  SafetyIncident,
  SupportTicket,
  TripShare,
  TrustedContact,
} from './types/mobility.ts';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { CaptainDashboard } from './components/CaptainDashboard.tsx';
import { CustomerPortal } from './components/CustomerPortal.tsx';
import { DeltaAtlasView } from './components/DeltaAtlasView.tsx';
import { DeltaMapPanel } from './components/DeltaMapPanel.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { QuotaBanner } from './components/QuotaBanner.tsx';
import { TopNav, type AppTab } from './components/TopNav.tsx';
import { WomenSafetyHub } from './components/WomenSafetyHub.tsx';

function LiveSharePublicView({ shareId }: { shareId: string }) {
  const [share, setShare] = useState<TripShare | null | undefined>(undefined);

  useEffect(() => {
    const unsub = subscribeTripSharePublic(shareId, setShare);
    return () => unsub();
  }, [shareId]);

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8">
      <div className="max-w-3xl mx-auto bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <Shield className="w-5 h-5 text-rose-800" />
            <h1 className="text-base font-bold text-slate-900">
              Cauvery Delta Mobility · Live Trip Share
            </h1>
          </div>
          <a href="/" className="text-xs font-semibold text-teal-700 underline">
            Open Main App
          </a>
        </div>

        {share === undefined ? (
          <p className="text-sm text-slate-600">Loading shared trip telemetry...</p>
        ) : share === null ? (
          <p className="text-sm text-slate-600">
            This live trip share session was not found or has ended.
          </p>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-4">
              <div>
                <p className="text-slate-500">Passenger</p>
                <p className="font-bold text-slate-900">{share.customerName}</p>
              </div>
              <div>
                <p className="text-slate-500">Service &amp; Vehicle</p>
                <p className="font-bold text-slate-900">
                  {share.serviceType === 'WOMEN_SAFETY_PLUS' ? 'Women Safety Plus' : "Men's Rides"} · {share.vehicleType}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Pickup</p>
                <p className="font-semibold text-slate-800">{share.pickupLabel}</p>
              </div>
              <div>
                <p className="text-slate-500">Dropoff</p>
                <p className="font-semibold text-slate-800">{share.dropoffLabel}</p>
              </div>
              <div>
                <p className="text-slate-500">Assigned Captain</p>
                <p className="font-semibold text-slate-800">{share.driverName || 'Searching...'}</p>
              </div>
              <div>
                <p className="text-slate-500">Status</p>
                <p className="font-bold text-teal-800">{share.status.replace(/_/g, ' ')}</p>
              </div>
            </div>

            {typeof share.currentLat === 'number' && typeof share.currentLng === 'number' && (
              <DeltaMapPanel
                pickup={{
                  lat: share.currentLat,
                  lng: share.currentLng,
                  label: share.pickupLabel,
                }}
                dropoff={null}
                serviceType={share.serviceType}
                focusCenter={{ lat: share.currentLat, lng: share.currentLng }}
                heightClass="h-[340px]"
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function MobilityAppShell() {
  const [activeTab, setActiveTab] = useState<AppTab>('customer');
  const [language, setLanguage] = useState<'en' | 'ta'>('en');
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [quotaExceeded, setQuotaExceeded] = useState(false);

  const [fareSettings, setFareSettings] = useState<FareSetting[]>(DEFAULT_FARE_SETTINGS);
  const [onlineDrivers, setOnlineDrivers] = useState<DriverLiveLocation[]>([]);
  const [myRides, setMyRides] = useState<RideRecord[]>([]);
  const [trustedContacts, setTrustedContacts] = useState<TrustedContact[]>([]);
  const [emergencyAlerts, setEmergencyAlerts] = useState<EmergencyAlert[]>([]);
  const [safetyIncidents, setSafetyIncidents] = useState<SafetyIncident[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);

  const [myDriverProfile, setMyDriverProfile] = useState<DriverProfile | null>(null);
  const [driverSearchingRides, setDriverSearchingRides] = useState<RideRecord[]>([]);
  const [driverAssignedRides, setDriverAssignedRides] = useState<RideRecord[]>([]);

  const [adminDrivers, setAdminDrivers] = useState<DriverProfile[]>([]);
  const [adminRides, setAdminRides] = useState<RideRecord[]>([]);
  const [adminAlerts, setAdminAlerts] = useState<EmergencyAlert[]>([]);
  const [adminIncidents, setAdminIncidents] = useState<SafetyIncident[]>([]);

  // Check if URL has ?share=<shareId>
  const shareId = new URLSearchParams(window.location.search).get('share');

  useEffect(() => {
    const onQuota = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        try {
          await ensureUserProfile(nextUser, language);
          const adminFlag = await checkIsAdmin(nextUser);
          setIsAdmin(adminFlag);
        } catch {
          setIsAdmin(false);
        }
      } else {
        setIsAdmin(false);
        setMyRides([]);
        setTrustedContacts([]);
        setEmergencyAlerts([]);
        setSafetyIncidents([]);
        setSupportTickets([]);
        setMyDriverProfile(null);
        setDriverSearchingRides([]);
        setDriverAssignedRides([]);
        setAdminDrivers([]);
        setAdminRides([]);
        setAdminAlerts([]);
        setAdminIncidents([]);
      }
    });
    return () => unsub();
  }, []);

  // Signed-in user subscriptions
  useEffect(() => {
    if (!user) return;
    const unsubs = [
      subscribeFareSettings(setFareSettings),
      subscribeOnlineDriverLocations(setOnlineDrivers),
      subscribeCustomerRides(user.uid, setMyRides),
      subscribeTrustedContacts(user.uid, setTrustedContacts),
      subscribeCustomerEmergencyAlerts(user.uid, setEmergencyAlerts),
      subscribeMySafetyIncidents(user.uid, setSafetyIncidents),
      subscribeMySupportTickets(user.uid, setSupportTickets),
      subscribeMyDriverProfile(user.uid, setMyDriverProfile),
      subscribeDriverAssignedRides(user.uid, setDriverAssignedRides),
    ];
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [user?.uid]);

  // Approved driver searching rides subscription
  useEffect(() => {
    if (!user || !myDriverProfile || myDriverProfile.verificationStatus !== 'APPROVED') {
      setDriverSearchingRides([]);
      return;
    }
    const unsub = subscribeSearchingRidesForDriver(myDriverProfile, setDriverSearchingRides);
    return () => unsub();
  }, [user?.uid, myDriverProfile]);

  // Admin subscriptions
  useEffect(() => {
    if (!user || !isAdmin) return;
    const unsubs = [
      subscribeAllDriversAdmin(setAdminDrivers),
      subscribeAllRidesAdmin(setAdminRides),
      subscribeAllEmergencyAlertsAdmin(setAdminAlerts),
      subscribeAllSafetyIncidentsAdmin(setAdminIncidents),
    ];
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [user?.uid, isAdmin]);

  const handleSignIn = async () => {
    setAuthBusy(true);
    try {
      await signInWithGoogle();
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
        <LiveSharePublicView shareId={shareId} />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <QuotaBanner visible={quotaExceeded} onDismiss={() => setQuotaExceeded(false)} />
      <TopNav
        activeTab={activeTab}
        onTabChange={setActiveTab}
        language={language}
        onLanguageChange={setLanguage}
        user={user}
        isAdmin={isAdmin}
        onSignIn={() => void handleSignIn()}
        onSignOut={() => void handleSignOut()}
        authBusy={authBusy}
      />

      <main className="flex-1">
        {activeTab === 'customer' && (
          <CustomerPortal
            uid={user?.uid ?? null}
            displayName={user?.displayName || user?.email?.split('@')[0] || 'Delta Rider'}
            language={language}
            fareSettings={fareSettings}
            onlineDrivers={onlineDrivers}
            myRides={myRides}
            trustedContacts={trustedContacts}
            myTickets={supportTickets}
            onRequireSignIn={() => void handleSignIn()}
          />
        )}

        {activeTab === 'captain' && (
          <CaptainDashboard
            uid={user?.uid ?? null}
            displayName={user?.displayName || user?.email?.split('@')[0] || ''}
            driverProfile={myDriverProfile}
            searchingRides={driverSearchingRides}
            assignedRides={driverAssignedRides}
            onRequireSignIn={() => void handleSignIn()}
          />
        )}

        {activeTab === 'safety' && (
          <WomenSafetyHub
            uid={user?.uid ?? null}
            language={language}
            trustedContacts={trustedContacts}
            emergencyAlerts={emergencyAlerts}
            safetyIncidents={safetyIncidents}
            onRequireSignIn={() => void handleSignIn()}
          />
        )}

        {activeTab === 'atlas' && <DeltaAtlasView language={language} />}

        {activeTab === 'admin' && (
          <AdminDashboard
            isAdmin={isAdmin}
            drivers={adminDrivers}
            rides={adminRides}
            fareSettings={fareSettings}
            emergencyAlerts={adminAlerts}
            safetyIncidents={adminIncidents}
          />
        )}
      </main>
    </div>
  );
}

export default function App() {
  const mapsApiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';

  return (
    <ErrorBoundary>
      {mapsApiKey ? (
        <APIProvider apiKey={mapsApiKey} region="IN">
          <MobilityAppShell />
        </APIProvider>
      ) : (
        <MobilityAppShell />
      )}
    </ErrorBoundary>
  );
}
