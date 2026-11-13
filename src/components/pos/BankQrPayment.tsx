import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, AppState, Image, Platform, Text, View, useWindowDimensions } from "react-native";
import { Check, Clock3, QrCode, ShieldCheck } from "lucide-react-native";
import { api, errorMessage } from "@/lib/api";
import { bankPaymentTitle, canGenerateBankQr, isBankPaymentSettled, mergeBankPayment, shouldAutoVerifyBankPayment, type BankPayment } from "@/lib/bank-payment";
import { supabase } from "@/lib/supabase";
import { Button, c, Label, Money, Notice } from "./ui";

export function BankQrPayment({ restaurantId, orderId, onPaid, onChange, allowQrCancel = true, autoStart = false }: {
  restaurantId: string; orderId: string; onPaid?: () => void; onChange?: (payment: BankPayment) => void; allowQrCancel?: boolean; autoStart?: boolean;
}) {
  const [payment, setPayment] = useState<BankPayment | null>(null);
  const [action, setAction] = useState<"generate" | "verify" | "cancel" | null>(null);
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  const paidNotified = useRef(false), operation = useRef(false), autoAttempted = useRef(false), alive = useRef(true);
  const reading = useRef(0), epoch = useRef(0), sequence = useRef(0);
  const onPaidRef = useRef(onPaid); onPaidRef.current = onPaid;
  const onChangeRef = useRef(onChange); onChangeRef.current = onChange;
  const { width } = useWindowDimensions();
  const paymentRef=useRef(payment),lastAutoCheck=useRef(0);paymentRef.current=payment;
  const settled = isBankPaymentSettled(payment), received = payment?.status === "paid";
  const review = payment?.applicationState === "review" || payment?.status === "review";
  const expired = payment?.status === "expired", cancelled = payment?.orderStatus === "cancelled";
  const path = "/api/mobile/pos/bank-qr";
  const acceptPayment = useCallback((next: BankPayment) => { if (alive.current) setPayment(current => mergeBankPayment(current, next)); }, []);
  const refresh = useCallback(async () => {
    if (operation.current || reading.current) return;
    const read = ++sequence.current, version = epoch.current; reading.current = read;
    try {
      const checkBank=shouldAutoVerifyBankPayment(paymentRef.current,lastAutoCheck.current);
      if(checkBank)lastAutoCheck.current=Date.now();
      const next = await api<BankPayment>(checkBank?"":`?restaurantId=${encodeURIComponent(restaurantId)}&orderId=${encodeURIComponent(orderId)}`, checkBank?{restaurantId,orderId,action:"verify"}:undefined, null, path);
      if (epoch.current === version && !operation.current) acceptPayment(next);
    } catch (cause) { if (alive.current && epoch.current === version) setError(errorMessage(cause)); }
    finally { if (reading.current === read) reading.current = 0; }
  }, [restaurantId, orderId, acceptPayment]);
  const mutate = useCallback(async (nextAction: "generate" | "verify" | "cancel") => {
    if (operation.current) return;
    operation.current = true; epoch.current++; reading.current = 0; setAction(nextAction); setError(""); setNotice("");
    try {
      const next = await api<BankPayment>("", { restaurantId, orderId, action: nextAction }, null, path);
      acceptPayment(next);
      if (alive.current && nextAction === "verify" && next.status !== "paid") setNotice(next.verificationPending
        ? "La comprobación sigue en curso. Seguiremos verificando automáticamente; el pedido se enviará cuando el banco confirme el pago."
        : "Todavía no recibimos la confirmación del banco. Seguiremos verificando automáticamente; si ya pagaron, no vuelvas a cobrar.");
    } catch (cause) { if (alive.current) setError(errorMessage(cause)); }
    finally { operation.current = false; if (alive.current) setAction(null); }
  }, [restaurantId, orderId, acceptPayment]);
  useEffect(() => { if (payment) onChangeRef.current?.(payment); }, [payment]);
  useEffect(() => {
    alive.current = true; void refresh();
    const subscription = AppState.addEventListener("change", state => { if (state === "active") void refresh(); });
    return () => { alive.current = false; subscription.remove(); };
  }, [refresh]);
  useEffect(() => {
    if (!autoStart || autoAttempted.current || !canGenerateBankQr(payment)) return;
    autoAttempted.current = true; void mutate("generate");
  }, [autoStart, payment, mutate]);
  useEffect(() => {
    if (settled || cancelled) return;
    const timer = setInterval(() => { if (AppState.currentState === "active" || Platform.OS === "web") void refresh(); }, 3000);
    return () => clearInterval(timer);
  }, [refresh, settled, cancelled]);
  useEffect(() => { if (settled && !paidNotified.current) { paidNotified.current = true; onPaidRef.current?.(); } }, [settled]);
  useEffect(() => {
    if (!supabase || !payment?.realtimeToken || settled) return;
    const channels = ["bank-order-payment", "order-tracking"].map(topic => supabase!.channel(`${topic}:${payment.realtimeToken}`).on("broadcast", { event: "changed" }, () => { void refresh(); }).subscribe(state => { if (state === "SUBSCRIBED") void refresh(); }));
    return () => { channels.forEach(channel => { void supabase?.removeChannel(channel); }); };
  }, [payment?.realtimeToken, settled, refresh]);
  async function cancel() {
    if (operation.current || received) return;
    const confirmed = Platform.OS === "web" ? window.confirm("¿Anular el QR? Comprobaremos primero si ya fue pagado.")
      : await new Promise<boolean>(resolve => Alert.alert("Anular QR", "Comprobaremos primero si ya fue pagado. No cambia el pedido ni devuelve pagos.", [
        { text: "Volver", style: "cancel", onPress: () => resolve(false) }, { text: "Anular QR", style: "destructive", onPress: () => resolve(true) },
      ], { cancelable: true, onDismiss: () => resolve(false) }));
    if (confirmed) void mutate("cancel");
  }
  const phase = settled ? 3 : received ? 2 : payment?.image ? 1 : 0;
  const heading = cancelled ? "Solicitud cancelada" : review ? "El pago necesita revisión" : expired ? "Este QR venció" : received ? bankPaymentTitle(payment)
    : action === "generate" || !payment || payment.status === "generating" ? "Estamos preparando tu QR…" : "Esperando tu pago";
  return <View style={{ gap: 14 }}>
    <View style={{ gap: 12, padding: 16, borderRadius: 20, borderWidth: 1, borderColor: c.line, backgroundColor: review || expired ? "#FFF8E7" : "#EAF2F8" }} accessibilityLiveRegion="polite">
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        {!settled && !review && !expired && !cancelled ? <ActivityIndicator color={c.ink} accessibilityLabel="Verificación automática activa" /> : <ShieldCheck color={c.ink} size={22} />}
        <Text style={{ color: c.ink, fontWeight: "800", fontSize: 17, flex: 1 }}>{heading}</Text>
      </View>
      <Label muted>{review ? received ? "El banco recibió el pago. Conserva esta pantalla y revisa su aplicación antes de volver a cobrar." : "Conserva esta solicitud y revisa el pago antes de volver a cobrar."
        : expired ? "Verifica el estado antes de volver a cobrar; si ya pagaron, conserva esta solicitud."
        : settled ? "Pago confirmado por el banco. El pedido ya puede seguir su preparación."
        : received ? "No vuelvas a cobrar. Estamos confirmando y enviando el pedido automáticamente."
        : "No cierres esta pantalla. Muestra el QR al cliente: cuando el banco confirme el pago, enviaremos el pedido automáticamente."}</Label>
      {!cancelled ? <View style={{ flexDirection: "row", gap: 6, borderTopWidth: 1, borderColor: c.line, paddingTop: 12 }}>
        {["QR listo", "Pago confirmado", "Pedido enviado"].map((label, index) => <View key={label} style={{ flex: 1, alignItems: "center", gap: 6 }}><View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: index < phase ? c.ink : c.white, alignItems: "center", justifyContent: "center" }}>{index < phase ? <Check size={15} color={c.white} /> : index === 0 ? <QrCode size={14} color={c.ink} /> : <Text style={{ color: c.ink, fontSize: 12 }}>{index + 1}</Text>}</View><Text style={{ fontSize: 11, color: c.ink, textAlign: "center", fontWeight: "700" }}>{label}</Text></View>)}
      </View> : null}
    </View>
    {!cancelled ? <View style={{ gap: 12, padding: 16, borderRadius: 20, borderWidth: 1, borderColor: c.line, backgroundColor: c.white }}>
      {payment?.amount !== undefined ? <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}><Label muted>Total a pagar</Label><Money value={payment.amount} currency="BOB" /></View> : null}
      {payment?.collectionRoute === "platform" ? <Label muted>Cobro recibido por Yopido por cuenta del local.</Label> : null}
      {received ? <Notice message={review ? "Pago recibido; la aplicación al pedido requiere revisión. No vuelvas a cobrar." : settled ? "Pago recibido y pedido confirmado. No cobres este importe otra vez." : "El banco recibió el pago. Estamos registrando el pedido; se enviará automáticamente al terminar. No vuelvas a cobrar."} /> : payment?.status === "pending" && payment.image ? <>
        <View style={{ width: "100%", maxWidth: 288, padding: 12, alignSelf: "center", backgroundColor: "white", borderRadius: 16, borderWidth: 1, borderColor: c.line }}><Image accessibilityLabel="QR bancario de uso único" source={{ uri: payment.image }} resizeMode="contain" style={{ width: "100%", height: Math.min(264, Math.max(140, width - 124)), backgroundColor: "white" }} /></View>
        <Label muted>Escanea desde la app del banco. Conservamos el mismo QR al salir y volver; el pedido se envía después de confirmar el pago.</Label>
      </> : canGenerateBankQr(payment) ? <Button title={action === "generate" ? "Generando tu QR…" : "Generar QR del pedido"} busy={action === "generate"} disabled={Boolean(action)} onPress={() => void mutate("generate")} />
        : payment ? <Notice message={payment.status === "unavailable" ? "La cuenta bancaria no está habilitada para este pedido. Revisa su configuración en la web." : "Recuperando la misma solicitud. Verifica el estado antes de intentar otro pago."} /> : null}
      {!settled ? <Button title={action === "verify" ? "Verificando con el banco…" : received ? "Comprobar mi pedido" : "Ya pagué · Verificar pago"} busy={action === "verify"} disabled={Boolean(action)} onPress={() => void mutate("verify")} /> : null}
      {notice && !received ? <Notice message={notice} /> : null}
      <Notice error message={error} />
      {allowQrCancel && !received && payment?.image ? <Button title="Anular QR" secondary disabled={Boolean(action)} onPress={() => void cancel()} /> : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><Clock3 size={14} color={c.muted} /><Text style={{ flex: 1, fontSize: 12, lineHeight: 18, color: c.muted }}>Verificación automática activa. No necesitas subir comprobantes.</Text></View>
    </View> : null}
  </View>;
}
