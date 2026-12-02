import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  Database,
  Globe2,
  IndianRupee,
  ShieldCheck,
} from 'lucide-react';
import { getCauveryCoverageReport } from '../data/cauveryDeltaLocations.ts';
import {
  adminUpdateEmergencyAlertStatus,
  adminUpdateIncidentStatus,
  adminVerifyDriver,
  upsertFareSetting,
} from '../services/firestoreMobility.ts';
import type {
  DriverProfile,
  EmergencyAlert,
  FareSetting,
  GenderVerified,
  RideRecord,
  SafetyIncident,
  VerificationStatus,
} from '../types/mobility.ts';

interface AdminDashboardProps {
  isAdmin: boolean;
  drivers: DriverProfile[];
  rides: RideRecord[];
  fareSettings: FareSetting[];
  emergencyAlerts: EmergencyAlert[];
  safetyIncidents: SafetyIncident[];
}

export function AdminDashboard({
  isAdmin,
  drivers,
  rides,
  fareSettings,
  emergencyAlerts,
  safetyIncidents,
}: AdminDashboardProps) {
  const [editingFares, setEditingFares] = useState<Record<string, FareSetting>>({});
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

  // Poll Deep Research job if running
  useEffect(() => {
    if (!researchJob || researchJob.status === 'completed' || researchJob.status === 'failed') {
      return;
    }
    const timer = setInterval(async () => {
      try {
        const resp = await fetch(`/api/ai/deep-research/${researchJob.id}`);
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
        // Keep polling on transient error
      }
    }, 8000);
    return () => clearInterval(timer);
  }, [researchJob]);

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
  const openSosCount = emergencyAlerts.filter((a) => a.status !== 'RESOLVED').length;
  const womenPlusDriversCount = drivers.filter((d) => d.womenSafetyPlusVerified).length;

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

  const handleRunOpsThinking = async () => {
    setOpsBusy(true);
    setOpsError(null);
    try {
      const resp = await fetch('/api/ai/ops-thinking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: opsPrompt,
          metricsSummary: {
            totalDrivers: drivers.length,
            approvedDrivers: drivers.filter((d) => d.verificationStatus === 'APPROVED').length,
            womenSafetyPlusVerifiedDrivers: womenPlusDriversCount,
            totalRidesRecorded: rides.length,
            activeRidesNow: activeRidesCount,
            openSosAlerts: openSosCount,
            openSafetyIncidents: safetyIncidents.filter((s) => s.status !== 'RESOLVED').length,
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
      const resp = await fetch('/api/ai/deep-research', {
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
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-semibold text-slate-500">Registered Captains</p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1">{drivers.length}</p>
          <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
            {womenPlusDriversCount} Women Safety Plus verified
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-semibold text-slate-500">Total Rides Recorded</p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1">{rides.length}</p>
          <p className="text-xs text-slate-600 mt-0.5 tabular-nums">{activeRidesCount} active now</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-semibold text-slate-500">Open SOS Alerts</p>
          <p className="text-2xl font-bold text-red-700 tabular-nums mt-1">{openSosCount}</p>
          <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
            {emergencyAlerts.length} total alerts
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
