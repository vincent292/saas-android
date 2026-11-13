import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { api, errorMessage } from "@/lib/api";
import { supabase } from "@/lib/supabase";
export type TableServiceState = {
  calls: { id: string; tableName: string; createdAt: string }[];
  reservations: { id: string; tableName: string; orderNumber: string; total: number; createdAt: string; paymentStatus?: string; items?: { name: string; quantity: number; subtotal: number }[] }[];
};
export function useTableService(restaurantId: string) {
  const [data, setData] = useState<TableServiceState>({ calls: [], reservations: [] }), [error, setError] = useState("");
  const alive = useRef(false), inFlight = useRef(false);
  const refresh = useCallback(async () => {
    if (inFlight.current) return; inFlight.current = true;
    try {
      const next = await api<TableServiceState>(`?restaurantId=${restaurantId}`, undefined, undefined, "/api/mobile/pos/table-service");
      if (alive.current) { setData({ calls: next.calls ?? [], reservations: next.reservations ?? [] }); setError(""); }
    } catch (e) { if (alive.current) setError(errorMessage(e)); }
    finally { inFlight.current = false; }
  }, [restaurantId]);
  useEffect(() => {
    alive.current = true; void refresh();
    const timer = setInterval(() => { if (AppState.currentState === "active") void refresh(); }, 20000);
    const listener = AppState.addEventListener("change", state => { if (state === "active") void refresh(); });
    const channel = supabase?.channel(`table-service:${restaurantId}`, { config: { private: true } }).on("broadcast", { event: "changed" }, () => void refresh()).subscribe(status => { if (status === "SUBSCRIBED") void refresh(); });
    return () => { alive.current = false; clearInterval(timer); listener.remove(); if (channel) void supabase?.removeChannel(channel); };
  }, [restaurantId, refresh]);
  const attend = useCallback(async (callId: string) => {
    try { await api("", { restaurantId, callId }, undefined, "/api/mobile/pos/table-service"); await refresh(); }
    catch (e) { setError(errorMessage(e)); }
  }, [restaurantId, refresh]);
  return { data, error, refresh, attend };
}
