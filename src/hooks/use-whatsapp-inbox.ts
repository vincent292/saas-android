import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { errorMessage, whatsappApi } from "@/lib/api";
import type { WhatsAppInbox } from "@/lib/types";

export function useWhatsAppInbox(restaurantId: string, initialConversationId?: string) {
  const [data, setData] = useState<WhatsAppInbox | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);
  const selectedConversationId = useRef<string | undefined>(initialConversationId);

  const refresh = useCallback(async (conversationId?: string) => {
    setRefreshing(true);
    try {
      const activeConversation = conversationId ?? selectedConversationId.current;
      const query = `?restaurantId=${restaurantId}${activeConversation ? `&conversation=${activeConversation}` : ""}`;
      const workspace = await whatsappApi<WhatsAppInbox>(query);
      if (!alive.current) return;
      selectedConversationId.current = workspace.selectedConversation?.id;
      setData(workspace);
      setError("");
    } catch (cause) {
      if (alive.current) setError(errorMessage(cause));
    } finally {
      if (alive.current) setRefreshing(false);
    }
  }, [restaurantId]);

  const send = useCallback(async (conversationId: string, body: string) => {
    await whatsappApi<{ ok: true }>("", {
      action: "send",
      body,
      conversationId,
      restaurantId,
    });
    await refresh(conversationId);
  }, [refresh, restaurantId]);

  useEffect(() => {
    alive.current = true;
    const initialLoad = setTimeout(() => void refresh(), 0);
    const interval = setInterval(() => {
      if (AppState.currentState === "active") void refresh();
    }, 30000);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => {
      alive.current = false;
      clearTimeout(initialLoad);
      clearInterval(interval);
      subscription.remove();
    };
  }, [refresh]);

  return { data, error, refreshing, refresh, send };
}
