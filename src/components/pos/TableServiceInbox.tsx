import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { BellRing } from "lucide-react-native";
import type { useTableService } from "@/hooks/use-table-service";
import { Button, c, Label, Notice, Sheet } from "./ui";
export function TableServiceInbox({ service, onOpenPayment, open, setOpen }: { service: ReturnType<typeof useTableService>; onOpenPayment?: (orderId: string) => void; open: boolean; setOpen: (value: boolean) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const { calls, reservations } = service.data;
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel="Llamadas y pagos de mesas" onPress={() => { setOpen(true); void service.refresh(); }} style={{ minHeight: 44, padding: 10, backgroundColor: calls.length ? c.lime : c.page, borderRadius: 12, flexDirection: "row", gap: 8, alignItems: "center" }}>
      <BellRing size={19} color={c.ink} /><Text style={{ color: c.ink, fontSize: 13, fontWeight: "800", flexShrink: 1 }}>Mesas · {calls.length} llamadas · {reservations.length} por pagar</Text>
    </Pressable>
    {open ? <Sheet title="Atención y pagos de mesas" onClose={() => setOpen(false)}>
      <Notice message="Los pendientes de QR aún no son comandas: no preparar ni cobrar de nuevo. Cuando el banco confirme, pasarán automáticamente al flujo de pedidos." />
      {service.error ? <Notice error message={service.error} /> : null}
      <Label>Llamadas pendientes</Label>
      {!calls.length ? <Label muted>No hay llamadas pendientes para tu usuario.</Label> : null}
      {calls.map(call => <View key={call.id} style={{ padding: 14, borderWidth: 1, borderColor: c.line, borderRadius: 14, gap: 10 }}>
        <Label>{call.tableName} solicita atención</Label>
        <Label muted>{new Date(call.createdAt).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })}</Label>
        <Button title={`Atendida · ${call.tableName}`} busy={busy === call.id} onPress={() => { setBusy(call.id); void service.attend(call.id).finally(() => setBusy(null)); }} />
      </View>)}
      <Label>Solicitudes esperando pago QR</Label>
      {!reservations.length ? <Label muted>No hay solicitudes pendientes de pago.</Label> : null}
      {reservations.map(row => <View key={row.id} style={{ padding: 14, backgroundColor: c.page, borderRadius: 14, gap: 6 }}>
        <Label>{row.tableName} · {row.orderNumber}</Label><Label muted>Bs {row.total.toFixed(2)} · {row.paymentStatus === "paid" ? "Pago recibido · Revisar aplicación · No cobrar de nuevo" : "Sin confirmar"} · No preparar</Label>
        {row.items?.map((item, index) => <Label key={index} muted>{item.quantity} × {item.name} · Bs {item.subtotal.toFixed(2)}</Label>)}
        {onOpenPayment ? <Button title={`Revisar cobro ${row.orderNumber}`} secondary onPress={() => { setOpen(false); onOpenPayment(row.id); }} /> : null}
      </View>)}
      <Button title="Actualizar mesas" secondary onPress={() => void service.refresh()} />
    </Sheet> : null}
  </>;
}
