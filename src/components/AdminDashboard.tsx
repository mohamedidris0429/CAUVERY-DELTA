import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  Database,
  Download,
  Globe2,
  IndianRupee,
  MapPin,
  MessageSquare,
  Percent,
  ShieldCheck,
} from 'lucide-react';
import { apiUrl } from '../lib/api.ts';
import { getCauveryCoverageReport } from '../data/cauveryDeltaLocations.ts';
import {
  adminReplySupportTicket,
  adminUpdateEmergencyAlertStatus,
  adminUpdateIncidentStatus,
  adminVerifyDriver,
  upsertFareSetting,
  upsertPlatformConfig,
} from '../services/firestoreMobility.ts';
import type {
  DriverLiveLocation,
  DriverProfile,
  EmergencyAlert,
  FareSetting,
  GenderVerified,
  PlatformConfig,
  RideRecord,
  SafetyIncident,
  SupportTicket,
  UserProfile,
  VerificationStatus,
} from '../types/mobility.ts';
import { DeltaMapPanel } from './DeltaMapPanel.tsx';

interface AdminDashboardProps {
  isAdmin: boolean;
  adminUid: string | null;
  drivers: DriverProfile[];
  onlineDrivers: DriverLiveLocation[];
  rides: RideRecord[];
  users: UserProfile[];
  fareSettings: FareSetting[];
  platformConfig: PlatformConfig;
  emergencyAlerts: EmergencyAlert[];
  safetyIncidents: SafetyIncident[];
  supportTickets: SupportTicket[];
}

function escapeCsvCell(val: unknown): string {
  const str = val === null || val === undefined ? '' : String(val);
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function downloadCsvFile(filename: string, headers: string[], rows: unknown[][]): void {
  const csvLines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function AdminDashboard({
  isAdmin,
  adminUid,
  drivers,
  onlineDrivers,
  rides,
  users,
  fareSettings,
  platformConfig,
  emergencyAlerts,
  safetyIncidents,
  supportTickets,
}: AdminDashboardProps) {
  const [editingFares, setEditingFares] = useState<Record<string, FareSetting>>({});
  const [commissionDraft, setCommissionDraft] = useState<number>(platformConfig.commissionPercent);
  const [ticketFilter, setTicketFilter] = useState<'ALL' | 'LOST_AND_FOUND' | 'OPEN'>('ALL');
  const [ticketReplies, setTicketReplies] = useState<Record<string, string>>({});

  const [opsPrompt, setOpsPrompt] = useState(
    'Analyze fleet readiness across Thanjavur, Tiruvarur, Nagapattinam, and Mayiladuthurai, and recommend Women Safety Plus dispatch priorities.'
  );
  const [opsBusy, setOpsBusy] = useState(false);
  const [opsAnswer, setOpsAnswer] = useState<string | null>(null);
  const [opsError, setOpsError] = useState<string | null>(null);

  const [researchTopic, setResearchTopic] = useState(
    'Two-wheeler commuter corridors & evening safety demand between Thanjavur, Kumbakonam, Mannargudi, Nagapattinam, and Mayiladuthurai'
  );
  const [researchJob, setResearchJob] = useState<{
    id: string;
    status: string;
    reportText?: string;
    error?: string | null;
  } | null>(null);
  const [researchBusy, setResearchBusy] = useState(false);
  const [adminStatusMsg, setAdminStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    const next: Record<string, FareSetting> = {};
    for (const f of fareSettings) {
      next[f.id] = { ...f };
    }
    setEditingFares(next);
  }, [fareSettings]);

  useEffect(() => {
    setCommissionDraft(platformConfig.commissionPercent);
  }, [platformConfig.commissionPercent]);

  useEffect(() => {
    if (!researchJob || researchJob.status === 'completed' || researchJob.status === 'failed') {
      return;
    }
    const timer = setInterval(async () => {
      try {
        const resp = await fetch(apiUrl(`/api/ai/deep-research/${researchJob.id}`));
        const data = (await resp.json()) as {
          interactionId: string;
          status: string;
          reportText?: string;
          error?: string;
        };
        if (resp.ok) {
          setResearchJob({
            id: data.interactionId,
            status: data.status,
            reportText: data.reportText,
            error: data.error ? String(data.error) : null,
          });
        }
      } catch {
        // Keep polling
      }
    }, 8000);
    return () => clearInterval(timer);
  }, [researchJob]);

  const filteredTickets = useMemo(() => {
    return supportTickets.filter((t) => {
      if (ticketFilter === 'LOST_AND_FOUND') return t.category === 'LOST_AND_FOUND';
      if (ticketFilter === 'OPEN') return t.status !== 'RESOLVED';
      return true;
    });
  }, [supportTickets, ticketFilter]);

  if (!isAdmin) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12">
        <div className="bg-white border border-slate-200 rounded-xl p-6 text-center space-y-2">
          <h2 className="text-lg font-bold text-slate-900">Admin Access Required</h2>
          <p className="text-sm text-slate-600">
            This operations console is restricted strictly to verified platform administrators.
          </p>
        </div>
      </div>
    );
  }

  const coverage = getCauveryCoverageReport();
  const activeRidesCount = rides.filter(
    (r) => !['RIDE_COMPLETED', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_DRIVER', 'NO_DRIVER_AVAILABLE'].includes(r.status)
  ).length;
  const completedRides = rides.filter((r) => r.status === 'RIDE_COMPLETED');
  const grossFareInr = completedRides.reduce(
    (sum, r) => sum + (r.finalFareInr ?? r.estimatedFareInr),
    0
  );
  const platformFeeInr = Math.round(grossFareInr * (platformConfig.commissionPercent / 100));
  const openSosCount = emergencyAlerts.filter((a) => a.status !== 'RESOLVED').length;
  const womenPlusDriversCount = drivers.filter((d) => d.womenSafetyPlusVerified).length;
  const openTicketsCount = supportTickets.filter((t) => t.status !== 'RESOLVED').length;

  const handleVerifyDriverAction = async (
    drv: DriverProfile,
    verificationStatus: VerificationStatus,
    genderVerified: GenderVerified,
    womenSafetyPlusVerified: boolean
  ) => {
    setAdminStatusMsg(null);
    await adminVerifyDriver(drv.uid, {
      verificationStatus,
      genderVerified,
      womenSafetyPlusVerified,
    });
    setAdminStatusMsg(`Updated verification for ${drv.fullName}.`);
  };

  const handleSaveFare = async (id: string) => {
    const f = editingFares[id];
    if (!f) return;
    await upsertFareSetting(f);
    setAdminStatusMsg(`Saved fare matrix for ${id}.`);
  };

  const handleSaveCommission = async () => {
    await upsertPlatformConfig(commissionDraft, adminUid ?? undefined);
    setAdminStatusMsg(`Platform commission updated to ${commissionDraft}%.`);
  };

  const handleReplySupportTicket = async (ticketId: string) => {
    const replyText = (ticketReplies[ticketId] || '').trim();
    if (replyText.length < 2) return;
    await adminReplySupportTicket(ticketId, replyText);
    setTicketReplies((prev) => ({ ...prev, [ticketId]: '' }));
    setAdminStatusMsg(`Replied and resolved support ticket ${ticketId}.`);
  };

  const handleExportRidesCsv = () => {
    downloadCsvFile(
      'cauvery_delta_rides_report.csv',
      ['Ride ID', 'Customer', 'Captain', 'Service', 'Vehicle', 'Status', 'Pickup', 'Dropoff', 'Distance (m)', 'Est Fare INR', 'Final Fare INR', 'Payment Method', 'Payment Status'],
      rides.map((r) => [
        r.id,
        r.customerName,
        r.driverName || 'Unassigned',
        r.serviceType,
        r.vehicleType,
        r.status,
        r.pickupLabel,
        r.dropoffLabel,
        r.routeDistanceMeters,
        r.estimatedFareInr,
        r.finalFareInr ?? r.estimatedFareInr,
        r.paymentMethod || 'CASH',
        r.paymentStatus,
      ])
    );
  };

  const handleExportCaptainPayoutsCsv = () => {
    const rate = platformConfig.commissionPercent / 100;
    downloadCsvFile(
      'cauvery_delta_captain_payouts.csv',
      ['Captain UID', 'Name', 'Vehicle', 'Plate', 'District', 'Verification', 'Completed Rides', 'Gross Fare INR', 'Commission INR', 'Net Payout INR'],
      drivers.map((drv) => {
        const drvRides = completedRides.filter((r) => r.driverId === drv.uid);
        const gross = drvRides.reduce((s, r) => s + (r.finalFareInr ?? r.estimatedFareInr), 0);
        const comm = Math.round(gross * rate);
        return [
          drv.uid,
          drv.fullName,
          drv.vehicleType,
          drv.vehiclePlate,
          drv.district,
          drv.verificationStatus,
          drvRides.length,
          gross,
          comm,
          gross - comm,
        ];
      })
    );
  };

  const handleExportSafetyCsv = () => {
    downloadCsvFile(
      'cauvery_delta_safety_report.csv',
      ['Record Type', 'ID', 'Ride ID', 'Severity / Status', 'Lat', 'Lng', 'Details'],
      [
        ...emergencyAlerts.map((a) => ['SOS_ALERT', a.id, a.rideId, a.status, a.lat, a.lng, a.deliveryStatus]),
        ...safetyIncidents.map((s) => [s.incidentType, s.id, s.rideId, `${s.severity} / ${s.status}`, s.lat ?? '', s.lng ?? '', s.description]),
      ]
    );
  };

  const handleRunOpsThinking = async () => {
    setOpsBusy(true);
    setOpsError(null);
    try {
      const resp = await fetch(apiUrl('/api/ai/ops-thinking'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: opsPrompt,
          metricsSummary: {
            totalDrivers: drivers.length,
            onlineDriversNow: onlineDrivers.length,
            approvedDrivers: drivers.filter((d) => d.verificationStatus === 'APPROVED').length,
            womenSafetyPlusVerifiedDrivers: womenPlusDriversCount,
            totalUsers: users.length,
            totalRidesRecorded: rides.length,
            completedRidesCount: completedRides.length,
            grossFareInr,
            commissionPercent: platformConfig.commissionPercent,
            activeRidesNow: activeRidesCount,
            openSosAlerts: openSosCount,
            openSafetyIncidents: safetyIncidents.filter((s) => s.status !== 'RESOLVED').length,
            openSupportTickets: openTicketsCount,
          },
        }),
      });
      const data = (await resp.json()) as { text?: string; error?: string };
      if (!resp.ok) {
        setOpsError(data.error || 'Failed to run operations advisor.');
        return;
      }
      setOpsAnswer(data.text ?? '');
    } catch (err) {
      setOpsError(err instanceof Error ? err.message : 'Network error.');
    } finally {
      setOpsBusy(false);
    }
  };

  const handleStartDeepResearch = async () => {
    setResearchBusy(true);
    setOpsError(null);
    try {
      const resp = await fetch(apiUrl('/api/ai/deep-research'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: researchTopic }),
      });
      const data = (await resp.json()) as {
        interactionId?: string;
        status?: string;
        error?: string;
      };
      if (!resp.ok) {
        setResearchJob({
          id: 'error',
          status: 'failed',
          error:
            data.error ||
            'Deep Research failed. Note: deep-research-preview-04-2026 requires a paid billing-enabled Gemini API key.',
        });
        return;
      }
      setResearchJob({
        id: data.interactionId || '',
        status: data.status || 'in_progress',
      });
    } catch (err) {
      setResearchJob({
        id: 'error',
        status: 'failed',
        error: err instanceof Error ? err.message : 'Request failed.',
      });
    } finally {
      setResearchBusy(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Live KPI Summary (No Fake Numbers) */}
      <section className="grid grid-cols-2 lg:grid-cols-6 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-semibold text-slate-500">Registered Captains</p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1">{drivers.length}</p>
          <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
            {onlineDrivers.length} online · {womenPlusDriversCount} Women+
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-semibold text-slate-500">Total Users</p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1">{users.length}</p>
          <p className="text-xs text-slate-600 mt-0.5 tabular-nums">Verified accounts</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-semibold text-slate-500">Rides Recorded</p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1">{rides.length}</p>
          <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
            {completedRides.length} done · {activeRidesCount} active
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-semibold text-slate-500">Gross / Fee ({platformConfig.commissionPercent}%)</p>
          <p className="text-2xl font-bold text-teal-800 tabular-nums mt-1">₹{grossFareInr}</p>
          <p className="text-xs text-slate-600 mt-0.5 tabular-nums">Fee: ₹{platformFeeInr}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-semibold text-slate-500">Open SOS / Tickets</p>
          <p className="text-2xl font-bold text-red-700 tabular-nums mt-1">
            {openSosCount} / {openTicketsCount}
          </p>
          <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
            {emergencyAlerts.length} SOS · {supportTickets.length} tickets
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-semibold text-slate-500">Delta GIS Nodes</p>
          <p className="text-2xl font-bold text-teal-800 tabular-nums mt-1">
            {coverage.totalIndexedNodes}
          </p>
          <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
            {coverage.totalDistricts} districts · {coverage.totalTaluks} taluks
          </p>
        </div>
      </section>

      {adminStatusMsg && (
        <p className="text-xs font-medium text-teal-900 bg-teal-50 border border-teal-200 rounded-lg p-3">
          {adminStatusMsg}
        </p>
      )}

      {/* Phase 10: Live Captain Fleet Map + Commission Control + CSV Reports */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <MapPin className="w-4 h-4 text-teal-700" />
              Live Cauvery Delta Captain Map ({onlineDrivers.length} Online)
            </h2>
          </div>
          <DeltaMapPanel
            pickup={null}
            dropoff={null}
            onlineDrivers={onlineDrivers}
            serviceType="MENS_RIDES"
            heightClass="h-[320px]"
          />
        </section>

        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Percent className="w-4 h-4 text-teal-700" />
            Commission Config &amp; Operational CSV Reports
          </h2>

          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
            <label className="block font-bold text-slate-800">
              Platform Commission Rate (% of ride fare, 0–40%)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={40}
                step={0.5}
                value={commissionDraft}
                onChange={(e) => setCommissionDraft(Number(e.target.value))}
                className="w-28 px-3 py-1.5 border border-slate-300 rounded-lg bg-white font-mono"
              />
              <button
                type="button"
                onClick={() => void handleSaveCommission()}
                className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white font-semibold cursor-pointer"
              >
                Save Rate
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              Applies to newly completed rides &amp; Captain earnings analytics.
            </p>
          </div>

          <div className="space-y-2">
            <p className="font-bold text-slate-800">Downloadable Operations Reports (CSV)</p>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={handleExportRidesCsv}
                className="inline-flex items-center justify-between px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 font-semibold text-slate-800 cursor-pointer"
              >
                <span>Export All Rides &amp; Fare Ledger ({rides.length})</span>
                <Download className="w-4 h-4 text-teal-700" />
              </button>
              <button
                type="button"
                onClick={handleExportCaptainPayoutsCsv}
                className="inline-flex items-center justify-between px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 font-semibold text-slate-800 cursor-pointer"
              >
                <span>Export Captain Payouts &amp; Commission ({drivers.length})</span>
                <Download className="w-4 h-4 text-teal-700" />
              </button>
              <button
                type="button"
                onClick={handleExportSafetyCsv}
                className="inline-flex items-center justify-between px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 font-semibold text-slate-800 cursor-pointer"
              >
                <span>Export SOS &amp; Safety Audit Log ({emergencyAlerts.length + safetyIncidents.length})</span>
                <Download className="w-4 h-4 text-red-700" />
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Women Safety Plus & Captain Verification Queue */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-rose-800" />
          Captain &amp; Women Safety Plus Verification Queue
        </h2>

        {drivers.length === 0 ? (
          <p className="text-xs text-slate-500">No Captain applications submitted yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 uppercase">
                  <th className="py-2 pr-3">Captain</th>
                  <th className="py-2 pr-3">Vehicle</th>
                  <th className="py-2 pr-3">District</th>
                  <th className="py-2 pr-3">Declared / Verified Gender</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {drivers.map((drv) => (
                  <tr key={drv.uid}>
                    <td className="py-3 pr-3 font-semibold text-slate-900">
                      {drv.fullName}
                      <span className="block font-mono text-[11px] text-slate-500 font-normal">
                        {drv.vehiclePlate}
                      </span>
                    </td>
                    <td className="py-3 pr-3">
                      {drv.vehicleType} ({drv.vehicleModel})
                    </td>
                    <td className="py-3 pr-3">{drv.district}</td>
                    <td className="py-3 pr-3">
                      {drv.genderDeclared} / <span className="font-bold">{drv.genderVerified}</span>
                      {drv.womenSafetyPlusVerified && (
                        <span className="block text-rose-800 font-bold">Women Safety Plus</span>
                      )}
                    </td>
                    <td className="py-3 pr-3 font-semibold">{drv.verificationStatus}</td>
                    <td className="py-3 flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          void handleVerifyDriverAction(
                            drv,
                            'APPROVED',
                            drv.genderDeclared === 'FEMALE' ? 'FEMALE' : 'MALE',
                            false
                          )
                        }
                        className="px-2.5 py-1 rounded bg-teal-700 text-white font-semibold cursor-pointer"
                      >
                        Approve Standard
                      </button>
                      {drv.genderDeclared === 'FEMALE' && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleVerifyDriverAction(drv, 'APPROVED', 'FEMALE', true)
                          }
                          className="px-2.5 py-1 rounded bg-rose-800 text-white font-semibold cursor-pointer"
                        >
                          Approve Women Safety Plus
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          void handleVerifyDriverAction(drv, 'SUSPENDED', drv.genderVerified, false)
                        }
                        className="px-2.5 py-1 rounded border border-slate-300 text-slate-700 font-semibold cursor-pointer"
                      >
                        Suspend
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Phase 9: Customer Support & Lost and Found Inbox */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-teal-700" />
            Support Tickets &amp; Lost &amp; Found Queue ({filteredTickets.length})
          </h2>
          <div className="flex bg-slate-100 p-1 rounded-lg text-xs font-semibold">
            {(['ALL', 'LOST_AND_FOUND', 'OPEN'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setTicketFilter(f)}
                className={`px-2.5 py-1 rounded-md cursor-pointer ${
                  ticketFilter === f ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                {f === 'ALL' ? 'All' : f === 'LOST_AND_FOUND' ? 'Lost & Found' : 'Open'}
              </button>
            ))}
          </div>
        </div>

        {filteredTickets.length === 0 ? (
          <p className="text-xs text-slate-500">No support tickets matching filter.</p>
        ) : (
          <div className="space-y-3 text-xs">
            {filteredTickets.map((t) => (
              <div key={t.id} className="border border-slate-200 rounded-lg p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-900">
                    [{t.category}] {t.subject}
                  </span>
                  <span className="font-semibold text-teal-800">{t.status}</span>
                </div>
                <p className="text-slate-700">{t.message}</p>
                {t.adminReply && (
                  <p className="bg-teal-50 border border-teal-200 rounded px-2.5 py-1.5 text-teal-900">
                    <span className="font-bold">Replied:</span> {t.adminReply}
                  </p>
                )}
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={ticketReplies[t.id] || ''}
                    onChange={(e) =>
                      setTicketReplies((prev) => ({ ...prev, [t.id]: e.target.value }))
                    }
                    placeholder="Write official Admin reply & resolve..."
                    className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={() => void handleReplySupportTicket(t.id)}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-semibold cursor-pointer"
                  >
                    Reply &amp; Resolve
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Emergency SOS & Safety Incidents + Fare Config */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-600" />
            SOS Alerts &amp; Safety Incident Escalation
          </h2>

          {emergencyAlerts.length === 0 && safetyIncidents.length === 0 ? (
            <p className="text-xs text-slate-500">No active SOS alerts or safety incidents.</p>
          ) : (
            <div className="space-y-3 text-xs">
              {emergencyAlerts.map((a) => (
                <div key={a.id} className="p-3 rounded-lg border border-red-200 bg-red-50/50 space-y-2">
                  <div className="flex items-center justify-between font-bold text-red-950">
                    <span>SOS · {a.status}</span>
                    <span className="font-mono tabular-nums">
                      {a.lat.toFixed(4)}, {a.lng.toFixed(4)}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void adminUpdateEmergencyAlertStatus(a, 'ACKNOWLEDGED')}
                      className="px-2.5 py-1 rounded bg-slate-900 text-white font-semibold cursor-pointer"
                    >
                      Acknowledge
                    </button>
                    <button
                      type="button"
                      onClick={() => void adminUpdateEmergencyAlertStatus(a, 'RESOLVED')}
                      className="px-2.5 py-1 rounded bg-teal-700 text-white font-semibold cursor-pointer"
                    >
                      Resolve
                    </button>
                  </div>
                </div>
              ))}

              {safetyIncidents.map((inc) => (
                <div key={inc.id} className="p-3 rounded-lg border border-slate-200 space-y-1.5">
                  <p className="font-bold text-slate-900">
                    [{inc.severity}] {inc.incidentType} · {inc.status}
                  </p>
                  <p className="text-slate-600">{inc.description}</p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void adminUpdateIncidentStatus(inc.id, 'UNDER_REVIEW')}
                      className="px-2 py-1 rounded border border-slate-300 font-semibold cursor-pointer"
                    >
                      Mark Reviewing
                    </button>
                    <button
                      type="button"
                      onClick={() => void adminUpdateIncidentStatus(inc.id, 'RESOLVED')}
                      className="px-2 py-1 rounded bg-teal-700 text-white font-semibold cursor-pointer"
                    >
                      Resolve
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Editable Fare Settings */}
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <IndianRupee className="w-4 h-4 text-teal-700" />
            Two-Wheeler Fare Matrix (₹ INR)
          </h2>
          <div className="space-y-3">
            {Object.values(editingFares).map((f) => (
              <div key={f.id} className="border border-slate-200 rounded-lg p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900">
                    {f.serviceType === 'WOMEN_SAFETY_PLUS' ? 'Women Safety Plus' : "Men's Rides"} · {f.vehicleType}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleSaveFare(f.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 text-white font-semibold cursor-pointer"
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    Save
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2 tabular-nums">
                  <label>
                    <span className="text-slate-500 block">Base ₹</span>
                    <input
                      type="number"
                      step="0.5"
                      value={f.baseFareInr}
                      onChange={(e) =>
                        setEditingFares((prev) => ({
                          ...prev,
                          [f.id]: { ...prev[f.id], baseFareInr: Number(e.target.value) },
                        }))
                      }
                      className="w-full px-2 py-1 border border-slate-300 rounded"
                    />
                  </label>
                  <label>
                    <span className="text-slate-500 block">Per Km ₹</span>
                    <input
                      type="number"
                      step="0.5"
                      value={f.perKmInr}
                      onChange={(e) =>
                        setEditingFares((prev) => ({
                          ...prev,
                          [f.id]: { ...prev[f.id], perKmInr: Number(e.target.value) },
                        }))
                      }
                      className="w-full px-2 py-1 border border-slate-300 rounded"
                    />
                  </label>
                  <label>
                    <span className="text-slate-500 block">Min Fare ₹</span>
                    <input
                      type="number"
                      step="1"
                      value={f.minimumFareInr}
                      onChange={(e) =>
                        setEditingFares((prev) => ({
                          ...prev,
                          [f.id]: { ...prev[f.id], minimumFareInr: Number(e.target.value) },
                        }))
                      }
                      className="w-full px-2 py-1 border border-slate-300 rounded"
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Geographic Coverage Audit + AI Ops Advisor & Deep Research */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Database className="w-4 h-4 text-teal-700" />
            Core Cauvery Delta GIS Audit
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">{coverage.coverageNotice}</p>
          <div className="divide-y divide-slate-100 text-xs">
            {coverage.byDistrict.map((d) => (
              <div key={d.districtEn} className="py-2 flex items-center justify-between">
                <div>
                  <p className="font-bold text-slate-900">
                    {d.districtEn} ({d.districtTa})
                  </p>
                  <p className="text-slate-500 tabular-nums">
                    {d.taluksConfigured} taluks · {d.townsAndVillagesIndexed} towns/villages · {d.landmarksAndTransitIndexed} transit/temples
                  </p>
                </div>
                <span className="font-mono font-bold text-slate-900 tabular-nums">
                  {d.indexedNodes} nodes
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Brain className="w-4 h-4 text-teal-700" />
            Operations High-Thinking Advisor &amp; Corridor Deep Research
          </h2>

          <div className="space-y-2">
            <textarea
              rows={2}
              value={opsPrompt}
              onChange={(e) => setOpsPrompt(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <button
              type="button"
              disabled={opsBusy}
              onClick={() => void handleRunOpsThinking()}
              className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {opsBusy ? 'Analyzing with High Thinking...' : 'Run Ops Analysis (Gemini 4 Hydrogen)'}
            </button>
          </div>

          {opsError && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
              {opsError}
            </p>
          )}
          {opsAnswer && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-800 whitespace-pre-wrap max-h-56 overflow-y-auto leading-relaxed">
              {opsAnswer}
            </div>
          )}

          <div className="border-t border-slate-200 pt-3 space-y-2">
            <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <Globe2 className="w-3.5 h-3.5 text-slate-600" />
              Rural Corridor Deep Research (Requires Paid Billing Gemini Key)
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                value={researchTopic}
                onChange={(e) => setResearchTopic(e.target.value)}
                className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <button
                type="button"
                disabled={researchBusy}
                onClick={() => void handleStartDeepResearch()}
                className="px-3 py-2 rounded-lg border border-slate-300 text-xs font-bold text-slate-800 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
              >
                {researchBusy ? 'Starting...' : 'Start Research'}
              </button>
            </div>
            {researchJob && (
              <div className="text-xs bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
                <p className="font-semibold">
                  Job Status: {researchJob.status}
                </p>
                {researchJob.error && <p className="text-red-700">{researchJob.error}</p>}
                {researchJob.reportText && (
                  <p className="whitespace-pre-wrap text-slate-800 max-h-56 overflow-y-auto">
                    {researchJob.reportText}
                  </p>
                )}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
