import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, Platform, View } from "react-native";
import { QrCode, Trash2 } from "lucide-react-native";
import { api, errorMessage } from "@/lib/api";
import { bankPaymentIsFinished, canDiscardBankPayment, type BankPayment } from "@/lib/bank-payment";
import { forgetBankPayment, readSavedBankPayments } from "@/lib/bank-payment-recovery";
import type { Table } from "@/lib/types";
import { BankQrPayment } from "./BankQrPayment";
import { Button, c, IconButton, Label, Money, Notice, Sheet } from "./ui";

export type PendingBankOrder = { id: string; orderType?: string; autoStart?: boolean };
type Entry = { id: string; payment: BankPayment | null; error?: string };
const path = "/api/mobile/pos/bank-qr";
function confirmDiscard() {
  const message = "Primero comprobaremos con el banco que no se haya pagado y anularemos el QR. No se enviará el pedido a cocina.";
  if (Platform.OS === "web") return Promise.resolve(window.confirm("¿Descartar este cobro? " + message));
  return new Promise<boolean>(resolve => Alert.alert("Descartar cobro", message, [
    { text: "Seguir cobrando", style: "cancel", onPress: () => resolve(false) },
    { text: "Descartar cobro", style: "destructive", onPress: () => resolve(true) },
  ], { cancelable: true, onDismiss: () => resolve(false) }));
}

export function BankCheckoutManager({ userId, restaurantId, tables, activeOrder, onOpen, onClose, onRefresh, onNotice }: {
  userId: string; restaurantId: string; tables: Table[]; activeOrder: PendingBankOrder | null;
  onOpen: (order: PendingBankOrder) => void; onClose: () => void; onRefresh: () => void; onNotice: (message: string) => void;
}) {
  const loadVersion = useRef(0), discardLock = useRef(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [drawer, setDrawer] = useState(false), [loading, setLoading] = useState(false);
  const [discarding, setDiscarding] = useState<string | null>(null), [error, setError] = useState("");
  const [activePayment, setActivePayment] = useState<BankPayment | null>(null);
  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    setLoading(true);
    try {
      const ids = await readSavedBankPayments(userId, restaurantId);
      const values = await Promise.all(ids.map(async (id): Promise<Entry | null> => {
        try {
          const payment = await api<BankPayment>(`?restaurantId=${encodeURIComponent(restaurantId)}&orderId=${encodeURIComponent(id)}`, undefined, null, path);
          if (bankPaymentIsFinished(payment)) {
            await forgetBankPayment(userId, restaurantId, id);
            return null;
          }
          return { id, payment };
        } catch (e) { return { id, payment: null, error: errorMessage(e) }; }
      }));
      if (version === loadVersion.current) setEntries(values.filter((entry): entry is Entry => entry !== null));
    } catch (e) { setError(errorMessage(e)); }
    finally { if (version === loadVersion.current) setLoading(false); }
  }, [userId, restaurantId]);
  useEffect(() => {
    void load();
    const subscription = AppState.addEventListener("change", state => { if (state === "active") void load(); });
    return () => subscription.remove();
  }, [load]);
  useEffect(() => { setActivePayment(null); setError(""); if (activeOrder) void load(); }, [activeOrder?.id, load]);

  function location(payment: BankPayment | null) {
    if (!payment) return "Datos por consultar";
    return payment.orderType === "table" ? tables.find(table => table.id === payment.tableId)?.name ?? "Mesa"
      : payment?.orderType === "pickup" ? "Para llevar" : "Mostrador";
  }
  async function discard(id: string) {
    if (discardLock.current) return;
    discardLock.current = true; setDiscarding(id);
    try {
      if (!await confirmDiscard()) return;
      setError("");
      const result = await api<{ abandoned: boolean }>("", { restaurantId, orderId: id, action: "discard" }, null, path);
      if (!result.abandoned) throw new Error("No se confirmó la anulación del cobro.");
      // Remove the access only after the bank cancellation and server discard.
      await forgetBankPayment(userId, restaurantId, id).catch(() => {
        setError("El cobro ya se descartó. No pudimos limpiar su acceso local; actualiza para comprobarlo.");
      });
      loadVersion.current++; setLoading(false);
      setEntries(current => current.filter(entry => entry.id !== id));
      if (activeOrder?.id === id) onClose();
      onNotice("Cobro descartado. El pedido no se envió a cocina.");
      onRefresh();
    } catch (e) {
      setError("No se descartó el cobro. " + errorMessage(e) + " Verifica si el banco recibió el pago antes de cobrar otra vez.");
      void load();
    } finally { discardLock.current = false; setDiscarding(null); }
  }
  function closeActive() {
    if (discarding || !activeOrder) return;
    if (activePayment?.status === "paid" || activePayment?.paymentStatus === "paid" || (activePayment?.orderType ?? activeOrder.orderType) === "table") onClose();
    else void discard(activeOrder.id);
  }
  async function paid() {
    if (!activeOrder) return;
    await forgetBankPayment(userId, restaurantId, activeOrder.id).catch(() => {});
    onNotice("Pago confirmado y pedido registrado automáticamente."); onRefresh(); void load();
  }
  return <>
    {entries.length || error ? <IconButton icon={Trash2} label={`Revisar cobros sin finalizar (${entries.length})`} onPress={() => { setDrawer(true); setError(""); void load(); }} /> : null}
    {drawer ? <Sheet title="Cobros sin finalizar" onClose={() => { if (!discarding) setDrawer(false); }}>
      <Notice message="Mostrador: descarta el cobro si el cliente no paga. Las cuentas de mesa pueden mantenerse abiertas. El basurero verifica primero el pago con el banco." />
      <Notice error message={error} />
      {discarding ? <Notice message="Comprobando el pago y anulando el QR con el banco…" /> : null}
      {!entries.length ? <Label muted>{loading ? "Consultando cobros…" : "No hay cobros sin finalizar."}</Label> : null}
      {entries.map(entry => <View key={entry.id} style={{ gap: 8, borderWidth: 1, borderColor: c.line, padding: 14, borderRadius: 12 }}>
        <Label>{location(entry.payment)} · {entry.payment?.orderNumber ?? "Cobro por revisar"}</Label>
        {entry.payment?.amount !== undefined ? <Money value={entry.payment.amount} /> : null}
        <Label muted>{!entry.payment ? "Estado sin verificar. Comprueba el cobro antes de cobrar otra vez." : entry.payment.status === "paid" ? "Pago recibido. No volver a cobrar; confirmando pedido." : "Sin pago confirmado · No enviado a cocina"}</Label>
        <Notice error message={entry.error} />
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <View style={{ flex: 1 }}><Button title={`Revisar ${entry.payment?.orderNumber ?? "cobro"}`} icon={QrCode} secondary disabled={Boolean(discarding)} onPress={() => { setDrawer(false); onOpen({ id: entry.id, orderType: entry.payment?.orderType }); }} /></View>
          {canDiscardBankPayment(entry.payment) ? <IconButton icon={Trash2} label={`Descartar ${entry.payment?.orderNumber ?? "cobro sin pagar"}`} disabled={Boolean(discarding)} onPress={() => void discard(entry.id)} /> : null}
        </View>
      </View>)}
      <Button title="Actualizar cobros" secondary busy={loading} disabled={Boolean(discarding)} onPress={() => void load()} />
    </Sheet> : null}
    {activeOrder ? <Sheet title="Cobrar con QR" onClose={closeActive} footer={<>
      {canDiscardBankPayment(activePayment) ? <Button title="Descartar cobro sin pagar" icon={Trash2} secondary busy={discarding === activeOrder.id} disabled={Boolean(discarding)} onPress={() => void discard(activeOrder.id)} /> : null}
      {(activePayment?.orderType ?? activeOrder.orderType) === "table" ? <Button title="Mantener cuenta de mesa" secondary disabled={Boolean(discarding)} onPress={onClose} /> : activePayment?.status === "paid" ? <Button title="Volver a caja" secondary onPress={onClose} /> : null}
      {error ? <Button title="Salir sin descartar y revisar después" secondary disabled={Boolean(discarding)} onPress={onClose} /> : null}
    </>}>
      <BankQrPayment key={activeOrder.id} restaurantId={restaurantId} orderId={activeOrder.id} autoStart={activeOrder.autoStart === true} allowQrCancel={activePayment?.checkoutHeld === false} onChange={setActivePayment} onPaid={() => void paid()} />
      <Notice error message={error} />
      <Label muted>{(activePayment?.orderType ?? activeOrder.orderType) === "table" ? "Puedes mantener esta cuenta de mesa abierta o descartar su cobro sin pagar con el basurero." : "Si el cliente no paga, usa el basurero para descartar el cobro y comenzar otra venta."}</Label>
    </Sheet> : null}
  </>;
}
