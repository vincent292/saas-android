import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { errorMessage, whatsappApi } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import type { WhatsAppInbox } from "@/lib/types";

type RefreshScope = {
  restaurantId: string;
  selected?: string;
  pending: boolean;
  running: Promise<void> | null;
};

export function useWhatsAppInbox(restaurantId: string, initialConversationId?: string) {
  const [data, setData] = useState<WhatsAppInbox | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const scopeRef = useRef<RefreshScope | null>(null);

  const refresh = useCallback(async (conversationId?: string) => {
    const scope = scopeRef.current;
    if (!scope || scope.restaurantId !== restaurantId) return;
    if (conversationId !== undefined && scope.selected !== conversationId) {
      scope.selected = conversationId;
      setData((current) => current ? {
        ...current,
        selectedConversation: current.conversations.find((conversation) => conversation.id === conversationId),
        messages: [],
      } : current);
    }
    scope.pending = true;
    if (scope.running) return scope.running;

    scope.running = (async () => {
      setRefreshing(true);
      try {
        while (scope.pending && scopeRef.current === scope) {
          scope.pending = false;
          const requested = scope.selected;
          const query = `?restaurantId=${restaurantId}${requested ? `&conversation=${requested}` : ""}`;
          try {
            const workspace = await whatsappApi<WhatsAppInbox>(query);
            if (scopeRef.current !== scope || scope.selected !== requested) continue;
            scope.selected = workspace.selectedConversation?.id;
            setData(workspace);
            setError("");
          } catch (cause) {
            if (scopeRef.current === scope && scope.selected === requested) setError(errorMessage(cause));
          }
        }
      } finally {
        scope.running = null;
        if (scopeRef.current === scope) setRefreshing(false);
      }
    })();
    return scope.running;
  }, [restaurantId]);

  const send = useCallback(async (conversationId: string, body: string) => {
    await whatsappApi<{ ok: true }>("", {
      action: "send",
      body,
      conversationId,
      restaurantId,
    });
    await refresh();
  }, [refresh, restaurantId]);

  useEffect(() => {
    const scope: RefreshScope = { restaurantId, selected: initialConversationId, pending: false, running: null };
    scopeRef.current = scope;
    setData(null);
    setError("");
    let connected = false;
    let changeTimer: ReturnType<typeof setTimeout> | undefined;
    const sync = () => {
      if (scopeRef.current === scope && AppState.currentState === "active") void refresh();
    };
    const channel = supabase?.channel(`whatsapp-crm:${restaurantId}`, { config: { private: true } })
      .on("broadcast", { event: "changed" }, () => {
        if (scopeRef.current !== scope) return;
        if (changeTimer) return;
        changeTimer = setTimeout(() => {
          changeTimer = undefined;
          sync();
        }, 200);
      })
      .subscribe((status) => {
        if (scopeRef.current !== scope) return;
        connected = status === "SUBSCRIBED";
        if (connected) sync();
      });
    const initialLoad = setTimeout(() => void refresh(), 0);
    const interval = setInterval(() => {
      if (!connected) sync();
    }, 30000);
    const reconcile = setInterval(sync, 120000);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => {
      scopeRef.current = null;
      if (changeTimer) clearTimeout(changeTimer);
      clearTimeout(initialLoad);
      clearInterval(interval);
      clearInterval(reconcile);
      subscription.remove();
      if (channel) void supabase?.removeChannel(channel);
    };
  }, [refresh, restaurantId, initialConversationId]);

  return { data, error, refreshing, refresh, send };
}
