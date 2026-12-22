import React, { useEffect, useState } from 'react';
import { Car, CheckCircle2, MessageSquareWarning } from 'lucide-react';
import { api, formatINR } from '../api';
import { ComplaintItem, VehicleCategory } from '../types';

export const AdminOpsPanels: React.FC<{ activeTab: 'vehicles' | 'complaints' }> = ({ activeTab }) => {
  const [vehicles, setVehicles] = useState<VehicleCategory[]>([]);
  const [complaints, setComplaints] = useState<ComplaintItem[]>([]);
  const [edits, setEdits] = useState<Record<number, { base_fare: string; per_km_rate: string }>>({});
  const [msg, setMsg] = useState<string | null>(null);

  const loadData = async () => {
    try {
      const [vRes, cRes] = await Promise.allSettled([
        api.get('/vehicles'),
        api.get('/admin/complaints'),
      ]);
      if (vRes.status === 'fulfilled') {
        const list: VehicleCategory[] = vRes.value.data.vehicles || [];
        setVehicles(list);
        const init: Record<number, { base_fare: string; per_km_rate: string }> = {};
        list.forEach((v) => {
          init[v.id] = { base_fare: String(v.base_fare), per_km_rate: String(v.per_km_rate) };
        });
        setEdits(init);
      }
      if (cRes.status === 'fulfilled') {
        setComplaints(cRes.value.data.complaints || []);
      }
    } catch {
      // handled gracefully in UI
    }
  };

  useEffect(() => {
    loadData();
  }, [activeTab]);

  const saveVehicle = async (id: number) => {
    const ed = edits[id];
    if (!ed) return;
    setMsg(null);
    await api.put(`/admin/vehicles/${id}`, {
      base_fare: Number(ed.base_fare),
      per_km_rate: Number(ed.per_km_rate),
    });
    setMsg(`Updated pricing for vehicle #${id}.`);
    loadData();
  };

  const resolveComplaint = async (id: number) => {
    setMsg(null);
    await api.post(`/admin/complaints/${id}/resolve`, {
      status: 'resolved',
      resolution_notes: 'Reviewed & settled by Operations Admin.',
    });
    setMsg(`Complaint #${id} marked resolved.`);
    loadData();
  };

  return (
    <div className="space-y-4">
      {msg && (
        <div className="mx-4 mt-4 rounded-xl bg-emerald-500/15 border border-emerald-500/30 px-4 py-2 text-xs font-semibold text-emerald-700">
          {msg}
        </div>
      )}

      {activeTab === 'vehicles' && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900/90 text-slate-400 uppercase border-b border-slate-800">
              <tr>
                <th className="px-4 py-3.5">Category</th>
                <th className="px-4 py-3.5">Group / Seats</th>
                <th className="px-4 py-3.5">Base Fare (INR)</th>
                <th className="px-4 py-3.5">Per-Km (INR)</th>
                <th className="px-4 py-3.5 text-right">Update</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {vehicles.map((v) => (
                <tr key={v.id} className="hover:bg-slate-900/40">
                  <td className="px-4 py-3 font-bold text-white flex items-center gap-2">
                    <Car className="w-4 h-4 text-amber-400" /> {v.name}
                  </td>
                  <td className="px-4 py-3 text-slate-400">
                    {v.category_group} ({v.seating_capacity} seats)
                  </td>
                  <td className="px-4 py-3">
                    <input
                      type="number"
                      className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white"
                      value={edits[v.id]?.base_fare ?? v.base_fare}
                      onChange={(e) =>
                        setEdits((p) => ({
                          ...p,
                          [v.id]: { ...p[v.id], base_fare: e.target.value },
                        }))
                      }
                    />
                  </td>
                  <td className="px-4 py-3">
                    <input
                      type="number"
                      step="0.5"
                      className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white"
                      value={edits[v.id]?.per_km_rate ?? v.per_km_rate}
                      onChange={(e) =>
                        setEdits((p) => ({
                          ...p,
                          [v.id]: { ...p[v.id], per_km_rate: e.target.value },
                        }))
                      }
                    />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => saveVehicle(v.id)}
                      className="rounded-lg bg-yellow-400 px-3 py-1 text-[11px] font-bold text-slate-950 hover:bg-yellow-300"
                    >
                      Save Rate ({formatINR(Number(edits[v.id]?.base_fare || v.base_fare))})
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === 'complaints' && (
        <div className="p-4 space-y-3">
          {complaints.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              No passenger complaints or support tickets filed.
            </div>
          ) : (
            complaints.map((c) => (
              <div
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 font-bold text-white">
                    <MessageSquareWarning className="w-4 h-4 text-amber-400" />
                    <span>{c.passenger_name || 'Passenger'}</span>
                    <span className="uppercase text-[10px] px-2 py-0.5 rounded bg-slate-800 text-amber-300">
                      {c.category}
                    </span>
                  </div>
                  <p className="text-slate-300">{c.description}</p>
                </div>
                {c.status === 'resolved' ? (
                  <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 px-3 py-1 text-emerald-300 font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Resolved
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => resolveComplaint(c.id)}
                    className="rounded-lg bg-emerald-500 px-3 py-1.5 font-bold text-slate-950 hover:bg-emerald-400"
                  >
                    Mark Resolved
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
