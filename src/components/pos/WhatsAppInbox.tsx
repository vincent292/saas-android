import { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  ArrowLeft,
  Check,
  CheckCheck,
  ChevronRight,
  MessageCircle,
  RefreshCw,
  Send,
} from "lucide-react-native";
import { useWhatsAppInbox } from "@/hooks/use-whatsapp-inbox";
import { api, errorMessage } from "@/lib/api";
import type { WhatsAppInboxConversation, WhatsAppInboxMessage } from "@/lib/types";
import { IconButton, Notice } from "./ui";

const wa = {
  header: "#075E54",
  incoming: "#FFFFFF",
  outgoing: "#D9FDD3",
  canvas: "#EFEAE2",
  green: "#25D366",
  text: "#111B21",
  muted: "#667781",
  line: "#E6E9EB",
};

function initials(value: string) {
  return (value.trim() || "Cliente")
    .split(/\s+/)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat("es-BO", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function metaWindowOpen(value?: string) {
  return Boolean(value && new Date(value).getTime() > Date.now());
}

function sourceLabel(conversation: WhatsAppInboxConversation) {
  if (conversation.acquisitionSource === "meta_entry" && metaWindowOpen(conversation.freeWindowExpiresAt)) {
    return "META 72 H";
  }
  return "DIRECTO";
}

function sourceDetail(conversation: WhatsAppInboxConversation) {
  if (conversation.acquisitionSource === "meta_entry" && metaWindowOpen(conversation.freeWindowExpiresAt)) {
    return `Entrada Meta activa hasta ${formatTime(conversation.freeWindowExpiresAt ?? "")}.`;
  }
  return "Chat directo · se registra como mensaje API si WhatsApp lo entrega.";
}

function ConversationRow({
  conversation,
  onPress,
}: {
  conversation: WhatsAppInboxConversation;
  onPress: () => void;
}) {
  const fromMeta = conversation.acquisitionSource === "meta_entry" && metaWindowOpen(conversation.freeWindowExpiresAt);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Abrir chat con ${conversation.displayName}`}
      onPress={onPress}
      style={({ pressed }) => [styles.conversation, pressed && { backgroundColor: "#F4F6F7" }]}
    >
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{initials(conversation.displayName)}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={styles.rowBetween}>
          <Text numberOfLines={1} style={styles.contactName}>{conversation.displayName}</Text>
          <Text style={styles.rowTime}>{formatTime(conversation.lastMessageAt)}</Text>
        </View>
        <Text numberOfLines={1} style={styles.preview}>{conversation.lastMessage?.text || "Sin mensajes"}</Text>
        <View style={styles.rowMeta}>
          <View style={[styles.dot, { backgroundColor: conversation.needsReply ? "#F15B63" : wa.green }]} />
          <Text style={[styles.source, { color: fromMeta ? "#18864A" : "#9A6700" }]}>{sourceLabel(conversation)}</Text>
        </View>
      </View>
      <ChevronRight size={19} color={wa.muted} />
    </Pressable>
  );
}

function Bubble({ message }: { message: WhatsAppInboxMessage }) {
  const outbound = message.direction === "outbound";
  return (
    <View style={[styles.bubbleRow, outbound ? { justifyContent: "flex-end" } : { justifyContent: "flex-start" }]}>
      <View style={[styles.bubble, outbound ? styles.outbound : styles.inbound]}>
        <Text style={styles.bubbleText}>{message.text}</Text>
        <View style={styles.bubbleFooter}>
          <Text style={styles.bubbleTime}>{formatTime(message.timestamp)}</Text>
          {outbound ? <CheckCheck size={14} color="#53BDEB" /> : null}
        </View>
      </View>
    </View>
  );
}

export function WhatsAppInbox({
  restaurantId,
  initialConversationId,
  onOpenOrders,
}: {
  restaurantId: string;
  initialConversationId?: string;
  onOpenOrders?: () => void;
}) {
  const { data, error, refreshing, refresh, send } = useWhatsAppInbox(restaurantId, initialConversationId);
  const [chatOpen, setChatOpen] = useState(Boolean(initialConversationId));
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [approving, setApproving] = useState(false);
  const [orderError, setOrderError] = useState("");
  const selected = data?.selectedConversation;

  async function openConversation(conversationId: string) {
    setChatOpen(true);
    setSendError("");
    await refresh(conversationId);
  }

  async function submit() {
    if (!selected || !body.trim() || sending) return;
    setSending(true);
    setSendError("");
    try {
      await send(selected.id, body.trim());
      setBody("");
    } catch (cause) {
      setSendError(cause instanceof Error ? cause.message : "No se pudo enviar el mensaje.");
    } finally {
      setSending(false);
    }
  }

  async function approveOrder() {
    if (!selected?.activeOrder || selected.activeOrder.status !== "pending" || approving) return;
    setApproving(true);
    setOrderError("");
    try {
      await api("", {
        action: "accept",
        orderId: selected.activeOrder.id,
        restaurantId,
      });
      await refresh(selected.id);
    } catch (cause) {
      setOrderError(errorMessage(cause));
    } finally {
      setApproving(false);
    }
  }

  if (!data && refreshing) {
    return <View style={styles.center}><ActivityIndicator color={wa.header} /></View>;
  }

  if (!data) {
    return (
      <View style={styles.center}>
        <Notice error message={error || "No se pudo cargar la bandeja de WhatsApp."} />
        <Pressable accessibilityRole="button" accessibilityLabel="Reintentar WhatsApp" onPress={() => void refresh()} style={styles.retry}>
          <RefreshCw size={18} color={wa.header} />
          <Text style={styles.retryText}>Reintentar</Text>
        </Pressable>
      </View>
    );
  }

  if (!chatOpen || !selected) {
    return (
      <View style={styles.screen}>
        <View style={styles.header}>
          <View style={styles.headerTitle}>
            <MessageCircle size={22} color="#FFFFFF" />
            <View>
              <Text style={styles.headerText}>WhatsApp clientes</Text>
              <Text style={styles.headerSubtext}>{data.whatsappConfigured ? "Bandeja de caja" : "Conexión pendiente"}</Text>
            </View>
          </View>
          <IconButton icon={RefreshCw} label="Actualizar chats" onPress={() => void refresh()} disabled={refreshing} />
        </View>
        {error ? <View style={styles.notice}><Notice error message={error} /></View> : null}
        {!data.whatsappConfigured ? <View style={styles.notice}><Notice error message="WhatsApp aún no está conectado para este restaurante." /></View> : null}
        <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
          {data.conversations.length ? data.conversations.map((conversation) => (
            <ConversationRow conversation={conversation} key={conversation.id} onPress={() => void openConversation(conversation.id)} />
          )) : (
            <View style={styles.empty}>
              <MessageCircle size={32} color={wa.muted} />
              <Text style={styles.emptyTitle}>Aún no hay chats</Text>
              <Text style={styles.emptyDetail}>Los mensajes que entren por WhatsApp aparecerán aquí.</Text>
            </View>
          )}
        </ScrollView>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.screen}>
      <View style={styles.header}>
        <View style={styles.headerTitle}>
          <Pressable accessibilityRole="button" accessibilityLabel="Volver a conversaciones" onPress={() => setChatOpen(false)} style={styles.back}>
            <ArrowLeft size={23} color="#FFFFFF" />
          </Pressable>
          <View style={styles.avatarHeader}><Text style={styles.avatarHeaderText}>{initials(selected.displayName)}</Text></View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={styles.headerText}>{selected.displayName}</Text>
            <Text numberOfLines={1} style={styles.headerSubtext}>+{selected.phone}</Text>
          </View>
        </View>
      </View>
      <View style={styles.sourceBar}>
        <Text style={[styles.source, { color: selected.acquisitionSource === "meta_entry" && metaWindowOpen(selected.freeWindowExpiresAt) ? "#18864A" : "#9A6700" }]}>{sourceLabel(selected)}</Text>
        <Text style={styles.sourceDescription} numberOfLines={2}>{sourceDetail(selected)}</Text>
      </View>
      {error ? <View style={styles.notice}><Notice error message={error} /></View> : null}
      {selected.activeOrder ? (
        <View style={styles.orderCard}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text style={styles.orderEyebrow}>PEDIDO VINCULADO</Text>
              <Text style={styles.orderTitle}>{selected.activeOrder.orderNumber} · Bs {Number(selected.activeOrder.total).toFixed(2)}</Text>
              <Text style={styles.orderStatus}>{selected.activeOrder.status === "pending" ? "Pendiente de aprobación" : `Estado: ${selected.activeOrder.status}`}</Text>
            </View>
            {selected.activeOrder.status === "pending" ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Aprobar pedido de WhatsApp" disabled={approving} onPress={() => void approveOrder()} style={({ pressed }) => [styles.approve, approving && { opacity: 0.55 }, pressed && { opacity: 0.76 }]}>
                {approving ? <ActivityIndicator color={wa.text} size="small" /> : <Check size={17} color={wa.text} />}
                <Text style={styles.approveText}>Aprobar</Text>
              </Pressable>
            ) : null}
          </View>
          {onOpenOrders ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Abrir pedido en POS" onPress={onOpenOrders} style={styles.openOrder}>
              <Text style={styles.openOrderText}>Abrir en Pedidos</Text>
              <ChevronRight size={17} color={wa.header} />
            </Pressable>
          ) : null}
          {orderError ? <Notice error message={orderError} /> : null}
        </View>
      ) : null}
      <ScrollView contentContainerStyle={styles.thread} keyboardShouldPersistTaps="handled">
        {data.messages.length ? data.messages.map((message) => <Bubble key={message.id} message={message} />) : (
          <View style={styles.empty}><Text style={styles.emptyDetail}>No hay mensajes guardados todavía.</Text></View>
        )}
      </ScrollView>
      <View style={styles.composer}>
        {data.quickReplies.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.quickReplies} keyboardShouldPersistTaps="handled">
            {data.quickReplies.map((reply) => (
              <Pressable accessibilityRole="button" accessibilityLabel={`Usar respuesta rápida ${reply.title}`} key={reply.id} onPress={() => setBody(reply.body)} style={styles.quickReply}>
                <Text style={styles.quickReplyText}>/{reply.title}</Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}
        {sendError ? <Notice error message={sendError} /> : null}
        <View style={styles.composerRow}>
          <TextInput
            accessibilityLabel="Escribe un mensaje de WhatsApp"
            editable={data.whatsappConfigured && !sending}
            maxLength={4096}
            multiline
            onChangeText={setBody}
            placeholder="Escribe un mensaje"
            placeholderTextColor={wa.muted}
            style={styles.input}
            value={body}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Enviar mensaje de WhatsApp"
            disabled={!body.trim() || !data.whatsappConfigured || sending}
            onPress={() => void submit()}
            style={({ pressed }) => [styles.send, (!body.trim() || !data.whatsappConfigured || sending) && { opacity: 0.42 }, pressed && { opacity: 0.75 }]}
          >
            {sending ? <ActivityIndicator color="#FFFFFF" /> : <Send size={20} color="#FFFFFF" />}
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: wa.canvas },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 16, backgroundColor: "#FFFFFF" },
  header: { minHeight: 66, backgroundColor: wa.header, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  headerTitle: { flex: 1, flexDirection: "row", alignItems: "center", gap: 11 },
  headerText: { color: "#FFFFFF", fontSize: 17, fontWeight: "800" },
  headerSubtext: { color: "#D5F3EC", fontSize: 12, marginTop: 2, fontWeight: "600" },
  back: { width: 34, height: 40, alignItems: "center", justifyContent: "center", marginLeft: -8 },
  avatarHeader: { width: 36, height: 36, borderRadius: 18, backgroundColor: "#FFFFFF33", alignItems: "center", justifyContent: "center" },
  avatarHeaderText: { color: "#FFFFFF", fontSize: 13, fontWeight: "800" },
  notice: { paddingHorizontal: 12, paddingTop: 10, backgroundColor: "#FFFFFF" },
  list: { backgroundColor: "#FFFFFF", paddingBottom: 18 },
  conversation: { minHeight: 78, paddingHorizontal: 15, paddingVertical: 11, flexDirection: "row", alignItems: "center", gap: 11, borderBottomWidth: 1, borderColor: wa.line },
  avatar: { width: 47, height: 47, borderRadius: 24, backgroundColor: "#EAF3F1", alignItems: "center", justifyContent: "center" },
  avatarText: { color: wa.header, fontWeight: "800", fontSize: 14 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  contactName: { flex: 1, color: wa.text, fontSize: 16, fontWeight: "800" },
  rowTime: { color: wa.muted, fontSize: 11, fontWeight: "600" },
  preview: { color: wa.muted, fontSize: 13, marginTop: 5 },
  rowMeta: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 6 },
  dot: { height: 7, width: 7, borderRadius: 4 },
  source: { fontSize: 10, fontWeight: "900", letterSpacing: 0.4 },
  empty: { minHeight: 210, justifyContent: "center", alignItems: "center", padding: 28, gap: 9 },
  emptyTitle: { color: wa.text, fontSize: 17, fontWeight: "800" },
  emptyDetail: { color: wa.muted, fontSize: 13, textAlign: "center", lineHeight: 19 },
  retry: { flexDirection: "row", gap: 8, alignItems: "center", borderWidth: 1, borderColor: "#B7D7D1", paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8 },
  retryText: { color: wa.header, fontWeight: "800" },
  sourceBar: { backgroundColor: "#FFFFFF", paddingHorizontal: 15, paddingVertical: 9, borderBottomWidth: 1, borderColor: wa.line, gap: 3 },
  sourceDescription: { color: wa.muted, fontSize: 12, lineHeight: 17 },
  orderCard: { backgroundColor: "#FFFFFF", marginHorizontal: 11, marginTop: 10, borderWidth: 1, borderColor: "#B7D7D1", borderRadius: 10, padding: 12, gap: 9 },
  orderEyebrow: { color: wa.header, fontSize: 10, fontWeight: "900", letterSpacing: 0.5 },
  orderTitle: { color: wa.text, fontSize: 15, fontWeight: "800", marginTop: 3 },
  orderStatus: { color: wa.muted, fontSize: 12, marginTop: 3, fontWeight: "600" },
  approve: { minHeight: 38, paddingHorizontal: 11, borderRadius: 8, backgroundColor: "#C7F000", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  approveText: { color: wa.text, fontSize: 12, fontWeight: "900" },
  openOrder: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderTopWidth: 1, borderColor: wa.line, paddingTop: 9 },
  openOrderText: { color: wa.header, fontSize: 12, fontWeight: "800" },
  thread: { flexGrow: 1, padding: 13, gap: 7 },
  bubbleRow: { flexDirection: "row" },
  bubble: { maxWidth: "85%", borderRadius: 9, paddingHorizontal: 9, paddingTop: 7, paddingBottom: 5, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 1, elevation: 1 },
  inbound: { backgroundColor: wa.incoming, borderTopLeftRadius: 2 },
  outbound: { backgroundColor: wa.outgoing, borderTopRightRadius: 2 },
  bubbleText: { color: wa.text, fontSize: 15, lineHeight: 20 },
  bubbleFooter: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 3, marginTop: 3 },
  bubbleTime: { color: wa.muted, fontSize: 10 },
  composer: { backgroundColor: "#F0F2F5", borderTopWidth: 1, borderColor: "#DCE1E3", paddingHorizontal: 10, paddingTop: 8, paddingBottom: 10, gap: 7 },
  quickReplies: { gap: 7, paddingBottom: 1 },
  quickReply: { backgroundColor: "#EAFBF0", borderWidth: 1, borderColor: "#A6DFB7", paddingHorizontal: 11, paddingVertical: 7, borderRadius: 18 },
  quickReplyText: { color: "#126B38", fontSize: 12, fontWeight: "800" },
  composerRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  input: { flex: 1, minHeight: 46, maxHeight: 110, paddingHorizontal: 13, paddingTop: 11, paddingBottom: 10, backgroundColor: "#FFFFFF", borderRadius: 22, color: wa.text, fontSize: 16, textAlignVertical: "top" },
  send: { width: 46, height: 46, borderRadius: 23, backgroundColor: wa.header, alignItems: "center", justifyContent: "center" },
});
