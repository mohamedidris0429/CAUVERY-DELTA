import { useEffect, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth } from './lib/firebase.ts';
import { registerWebPushToken, subscribeForegroundFcm } from './lib/fcm.ts';
import { DEFAULT_FARE_SETTINGS } from './lib/fareEngine.ts';
import {
  checkIsAdmin,
  ensureUserProfile,
  markNotificationAsRead,
  signInWithGoogle,
  signOutUser,
  subscribeAllDriversAdmin,
  subscribeAllEmergencyAlertsAdmin,
  subscribeAllRidesAdmin,
  subscribeAllSafetyIncidentsAdmin,
  subscribeAllSupportTicketsAdmin,
  subscribeAllUsersAdmin,
  subscribeCustomerEmergencyAlerts,
  subscribeCustomerRides,
  subscribeDriverAssignedRides,
  subscribeFareSettings,
  subscribeMyDriverProfile,
  subscribeMySafetyIncidents,
  subscribeMySupportTickets,
  subscribeNotifications,
  subscribeOnlineDriverLocations,
  subscribePlatformConfig,
  subscribeSavedLocations,
  subscribeSearchingRidesForDriver,
  subscribeTrustedContacts,
  subscribeUserProfile,
  subscribeWalletLedger,
} from './services/firestoreMobility.ts';
import type {
  AppNotification,
  DriverLiveLocation,
  DriverProfile,
  EmergencyAlert,
  FareSetting,
  PlatformConfig,
  RideRecord,
  SafetyIncident,
  SavedLocation,
  SupportTicket,
  TrustedContact,
  UserProfile,
  WalletLedgerEntry,
} from './types/mobility.ts';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { CaptainDashboard } from './components/CaptainDashboard.tsx';
import { CustomerPortal } from './components/CustomerPortal.tsx';
import { DeltaAtlasView } from './components/DeltaAtlasView.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { LiveSharePublicView } from './components/LiveSharePublicView.tsx';
import { QuotaBanner } from './components/QuotaBanner.tsx';
import { TopNav, type AppTab } from './components/TopNav.tsx';
import { WomenSafetyHub } from './components/WomenSafetyHub.tsx';


function MobilityAppShell() {
  const [activeTab, setActiveTab] = useState<AppTab>('customer');
  const [language, setLanguage] = useState<'en' | 'ta'>('en');
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [pushStatusMessage, setPushStatusMessage] = useState<string | null>(null);
  const [fcmToken, setFcmToken] = useState<string | null>(null);

  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [fareSettings, setFareSettings] = useState<FareSetting[]>(DEFAULT_FARE_SETTINGS);
  const [platformConfig, setPlatformConfig] = useState<PlatformConfig>({
    id: 'commission',
    commissionPercent: 15,
  });
  const [onlineDrivers, setOnlineDrivers] = useState<DriverLiveLocation[]>([]);
  const [myRides, setMyRides] = useState<RideRecord[]>([]);
  const [savedLocations, setSavedLocations] = useState<SavedLocation[]>([]);
  const [walletLedger, setWalletLedger] = useState<WalletLedgerEntry[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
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
  const [adminSupportTickets, setAdminSupportTickets] = useState<SupportTicket[]>([]);
  const [adminUsers, setAdminUsers] = useState<UserProfile[]>([]);

  const shareId = new URLSearchParams(window.location.search).get('share');

  useEffect(() => {
    const onQuota = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        try {
          const profile = await ensureUserProfile(nextUser, language);
          setUserProfile(profile);
          const adminFlag = await checkIsAdmin(nextUser);
          setIsAdmin(adminFlag);
        } catch {
          setIsAdmin(false);
        }
      } else {
        setIsAdmin(false);
        setUserProfile(null);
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
        setMyDriverProfile(null);
        setDriverSearchingRides([]);
        setDriverAssignedRides([]);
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
    if (!user) return;
    const unsubs = [
      subscribeUserProfile(user.uid, setUserProfile),
      subscribeFareSettings(setFareSettings),
      subscribePlatformConfig(setPlatformConfig),
      subscribeOnlineDriverLocations(setOnlineDrivers),
      subscribeCustomerRides(user.uid, setMyRides),
      subscribeSavedLocations(user.uid, setSavedLocations),
      subscribeWalletLedger(user.uid, setWalletLedger),
      subscribeNotifications(user.uid, setNotifications),
      subscribeTrustedContacts(user.uid, setTrustedContacts),
      subscribeCustomerEmergencyAlerts(user.uid, setEmergencyAlerts),
      subscribeMySafetyIncidents(user.uid, setSafetyIncidents),
      subscribeMySupportTickets(user.uid, setSupportTickets),
      subscribeMyDriverProfile(user.uid, setMyDriverProfile),
      subscribeDriverAssignedRides(user.uid, setDriverAssignedRides),
    ];

    let unsubFcmForeground = () => {};
    void subscribeForegroundFcm((payload) => {
      const title = payload.notification?.title || 'Cauvery Delta Update';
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

  useEffect(() => {
    if (!user || !isAdmin) return;
    const unsubs = [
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
        notifications={notifications}
        onMarkNotificationRead={(id) => {
          if (user) void markNotificationAsRead(user.uid, id);
        }}
        onEnablePush={handleEnablePush}
        pushStatusMessage={pushStatusMessage}
      />

      <main className="flex-1">
        {activeTab === 'customer' && (
          <CustomerPortal
            uid={user?.uid ?? null}
            user={user}
            userProfile={userProfile}
            displayName={user?.displayName || user?.email?.split('@')[0] || 'Delta Rider'}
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

        {activeTab === 'captain' && (
          <CaptainDashboard
            uid={user?.uid ?? null}
            displayName={user?.displayName || user?.email?.split('@')[0] || ''}
            driverProfile={myDriverProfile}
            searchingRides={driverSearchingRides}
            assignedRides={driverAssignedRides}
            commissionPercent={platformConfig.commissionPercent}
            myTickets={supportTickets}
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
            adminUid={user?.uid ?? null}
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
