import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  Banknote,
  ClipboardList,
  Clock3,
  LogOut,
  MessageCircle,
  Play,
  Printer,
  RefreshCw,
  ShoppingCart,
  Store,
} from "lucide-react-native";
import { usePos } from "@/hooks/use-pos";
import { usePosNotifications } from "@/hooks/use-pos-notifications";
import { usePosPrinter } from "@/hooks/use-pos-printer";
import { BankCheckoutManager, type PendingBankOrder } from "./BankCheckoutManager";
import { api, errorMessage } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import type { Profile, Restaurant } from "@/lib/types";
import { Button, c, Empty, IconButton, Label, Notice, s, Sheet } from "./ui";
import { Sale } from "./Sale";
import { Orders } from "./Orders";
import { Cash } from "./Cash";
import { PrinterSettings } from "./PrinterSettings";
import { WhatsAppInbox } from "./WhatsAppInbox";
import { useTableService } from "@/hooks/use-table-service";
import { TableServiceInbox } from "./TableServiceInbox";
export function Workspace({
  restaurant,
  profile,
  change,
}: {
  restaurant: Restaurant;
  profile: Profile;
  change: () => void;
}) {
  const { data, error, refreshing, refresh, live } = usePos(restaurant.id);
  const printer = usePosPrinter(restaurant.id, data, data?.restaurant.canManage ?? restaurant.canManage, () => refresh(false));
  const [bankOrder, setBankOrder] = useState<PendingBankOrder | null>(null);
  const [tab, setTab] = useState("sale"),
    [account, setAccount] = useState(false),
    [printerOpen, setPrinterOpen] = useState(false),
    [message, setMessage] = useState(""),
    [shiftBusy, setShiftBusy] = useState(false),
    [shiftError, setShiftError] = useState(""),
    [whatsappConversationId, setWhatsAppConversationId] = useState<string | undefined>(undefined);
  const manager = data?.restaurant.canManage ?? restaurant.canManage;
  const cashier = (data?.restaurant.role ?? restaurant.role) === "cashier";
  const tableService = useTableService(restaurant.id);
  const [tableInboxOpen, setTableInboxOpen] = useState(false);
  const openIncomingOrders = useCallback((eventType?: string, navigate = true) => {
    if (navigate) {
      if (eventType === "table_service_call") setTableInboxOpen(true);
      else setTab(manager ? "orders" : "sale");
    }
    void refresh(false);
    void tableService.refresh();
  }, [manager, refresh, tableService.refresh]);
  const notifications = usePosNotifications({
    enabled: true,
    onOpen: openIncomingOrders,
    orders: manager ? data?.orders ?? [] : [],
    callIds: tableService.data.calls.map(call => call.id),
    restaurantId: restaurant.id,
  });
  const tabs = [
    { id: "sale", label: "Nuevo pedido", icon: ShoppingCart },
    ...(manager
      ? [
          { id: "orders", label: "Pedidos", icon: ClipboardList },
          { id: "cash", label: "Caja", icon: Banknote },
          ...(cashier ? [{ id: "whatsapp", label: "WhatsApp", icon: MessageCircle }] : []),
        ]
      : []),
  ];
  const current = (tab === "cash" && !manager) || (tab === "whatsapp" && !cashier) ? "sale" : tab;
  async function setShift(open: boolean) {
    if (shiftBusy) return;
    setShiftBusy(true);
    setShiftError("");
    try {
      await api("", {
        restaurantId: restaurant.id,
        action: open ? "open-waiter-shift" : "close-waiter-shift",
      });
      await refresh(false);
      setMessage(open ? "Turno iniciado." : "Turno cerrado.");
      if (!open) setAccount(false);
    } catch (e) {
      setShiftError(errorMessage(e));
    } finally {
      setShiftBusy(false);
    }
  }
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.white }}>
      <View
        style={{ flex: 1, width: "100%", maxWidth: 1200, alignSelf: "center" }}
      >
        <View
          style={[
            s.between,
            {
              paddingHorizontal: 18,
              paddingVertical: 10,
              borderBottomWidth: 1,
              borderColor: c.line,
            },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cuenta y restaurante"
            onPress={() => setAccount(true)}
            style={{ flex: 1, gap: 4 }}
          >
            <Text
              numberOfLines={1}
              style={{ color: c.ink, fontSize: 19, fontWeight: "800" }}
            >
              {restaurant.name}
            </Text>
            <Text numberOfLines={1} style={{ fontSize: 12, color: c.muted }}>
              {profile.full_name} · {manager ? "Caja / POS" : "Mesero"}
            </Text>
          </Pressable>
          <View style={{ alignItems: "flex-end", gap: 4 }}>
            <Text style={{ fontSize: 11, color: live ? c.green : c.muted }}>
              {live ? "En vivo" : "Sincronizando"}
            </Text>
            <View style={{ flexDirection: "row", gap: 6 }}>
              <BankCheckoutManager userId={profile.id} restaurantId={restaurant.id} tables={data?.tables ?? []} activeOrder={bankOrder} onOpen={setBankOrder} onClose={() => setBankOrder(null)} onRefresh={() => { void refresh(false); void tableService.refresh(); }} onNotice={setMessage} />
              {manager ? (
                <IconButton
                  icon={Printer}
                  label="Configurar impresora"
                  onPress={() => setPrinterOpen(true)}
                />
              ) : null}
              <IconButton
                icon={RefreshCw}
                label="Actualizar"
                disabled={refreshing}
                onPress={() => void refresh(true)}
              />
            </View>
          </View>
        </View>
        <View style={{ paddingHorizontal: 12, paddingTop: 8, gap: 6 }}><TableServiceInbox open={tableInboxOpen} setOpen={setTableInboxOpen} service={tableService} onOpenPayment={manager ? id => setBankOrder({ id, orderType: "table" }) : undefined} />
          {tableService.data.calls.length > 0 && notifications.sounding ? <Button title="Silenciar llamadas" secondary onPress={notifications.stopSound} /> : null}
        </View>
        {Boolean(error) && (
          <View style={{ padding: 12 }}>
            <Notice error message={error} />
          </View>
        )}
        {Boolean(message) && (
          <Pressable
            accessibilityLabel="Cerrar aviso"
            onPress={() => setMessage("")}
            style={{ padding: 12 }}
          >
            <Notice message={message} />
          </Pressable>
        )}
        {Boolean(printer.error || printer.message) && (
          <Pressable
            accessibilityLabel="Cerrar aviso de impresora"
            onPress={() => {
              printer.setError("");
              printer.setMessage("");
            }}
            style={{ paddingHorizontal: 12, paddingTop: 12 }}
          >
            <Notice error={Boolean(printer.error)} message={printer.error || printer.message} />
          </Pressable>
        )}
        {manager && notifications.pendingCount > 0 ? (
          <View style={{ paddingHorizontal: 12, paddingTop: 12, gap: 8 }}>
            <Notice message={`${notifications.pendingCount} pedido${notifications.pendingCount === 1 ? "" : "s"} nuevo${notifications.pendingCount === 1 ? "" : "s"} esperando revision.`} />
            <View style={{ flexDirection: "row", gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Button title="Revisar nuevos" onPress={openIncomingOrders} />
              </View>
              {notifications.sounding ? (
                <View style={{ flex: 1 }}>
                  <Button title="Silenciar" secondary onPress={notifications.stopSound} />
                </View>
              ) : null}
            </View>
          </View>
        ) : null}
        {!data ? (
          refreshing ? (
            <View style={{ flex: 1, justifyContent: "center" }}>
              <ActivityIndicator color={c.ink} />
            </View>
          ) : (
            <Empty
              title="No se pudo cargar el POS"
              action={
                <Button
                  title="Reintentar"
                  icon={RefreshCw}
                  onPress={() => void refresh(true)}
                />
              }
            />
          )
        ) : (
          <View style={{ flex: 1, backgroundColor: c.page }}>
            {!manager && !data.waiterShift?.active ? (
              <View style={{ flex: 1, justifyContent: "center", padding: 24 }}>
                <Empty
                  title="Turno cerrado"
                  detail="Registra tu entrada para escanear mesas y enviar pedidos."
                  action={
                    <View style={{ width: "100%", maxWidth: 360, gap: 10 }}>
                      <Notice error message={shiftError} />
                      <Button title="Abrir turno" icon={Play} busy={shiftBusy} onPress={() => void setShift(true)} />
                    </View>
                  }
                />
              </View>
            ) : (
              <>
                <View style={{ flex: 1, display: current === "sale" ? "flex" : "none" }}>
                  <Sale
                    key={manager ? "manager" : "waiter"}
                    data={data}
                    onRefresh={() => refresh(false)}
                    onSent={setMessage}
                    onCreated={(order) => {
                      if (order.bank_payment_required && order.payment_status !== "paid") {
                        setBankOrder({ id: order.id, orderType: order.order_type, autoStart: true });
                      }
                      // Automatic printing observes the approved server snapshot.
                    }}
                  />
                </View>
                {current === "orders" && manager ? (
                  <Orders
                    data={data}
                  onPrint={(order) => printer.print(order, data)}
                  onRefresh={() => refresh()}
                  onOpenWhatsApp={(conversationId) => {
                    if (!cashier) return;
                    setWhatsAppConversationId(conversationId);
                    setTab("whatsapp");
                  }}
                  printing={printer.printing}
                />
              ) : null}
                {current === "cash" && manager ? <Cash data={data} onRefresh={() => refresh()} /> : null}
                {current === "whatsapp" && cashier ? <WhatsAppInbox initialConversationId={whatsappConversationId} onOpenOrders={() => setTab("orders")} restaurantId={restaurant.id} /> : null}
              </>
            )}
          </View>
        )}
        <View
          style={{
            flexDirection: "row",
            borderTopWidth: 1,
            borderColor: c.line,
            backgroundColor: c.white,
          }}
        >
          {tabs.map(({ id, label, icon: Icon }) => (
            <Pressable
              key={id}
              accessibilityRole="tab"
              accessibilityState={{ selected: current === id }}
              onPress={() => {
                if (id === "whatsapp") setWhatsAppConversationId(undefined);
                setTab(id);
                setMessage("");
              }}
              style={{
                flex: 1,
                minHeight: 68,
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
                borderTopWidth: 3,
                borderTopColor: current === id ? c.lime : "transparent",
              }}
            >
              <Icon size={22} color={current === id ? c.ink : c.muted} />
              <Text
                style={{
                  color: current === id ? c.ink : c.muted,
                  fontWeight: "600",
                  fontSize: 12,
                }}
              >
                {label}
                {id === "orders" &&
                data?.orders.some((o) => o.status === "pending")
                  ? " (" +
                    data.orders.filter((o) => o.status === "pending").length +
                    ")"
                  : ""}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
      {account && (
        <Sheet title="Mi cuenta" onClose={() => setAccount(false)}>
          <Label>{profile.full_name}</Label>
          <Label>{restaurant.name}</Label>
          <Label>{manager ? "Administrador / Cajero" : "Mesero"}</Label>
          {manager ? (
            <>
              <Label muted>
                Notificaciones: {notifications.status === "ready" ? "activas" : notifications.status === "denied" ? "sin permiso" : notifications.status === "unsupported" ? "requieren app instalada" : notifications.status === "error" ? "pendientes de configurar en este dispositivo" : "configurando"}
              </Label>
              <Button
                title={printer.connection ? `Impresora: ${printer.connection.name}` : "Configurar impresora"}
                icon={Printer}
                secondary
                onPress={() => {
                  setAccount(false);
                  setPrinterOpen(true);
                }}
              />
            </>
          ) : null}
          {!manager && data?.waiterShift?.active ? (
            <>
              <Label muted>
                Turno abierto desde {data.waiterShift.openedAt
                  ? new Date(data.waiterShift.openedAt).toLocaleTimeString("es", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  : "ahora"}
              </Label>
              <Notice error message={shiftError} />
              <Button title="Cerrar turno" icon={Clock3} secondary busy={shiftBusy} onPress={() => void setShift(false)} />
            </>
          ) : null}
          <Button
            title="Cambiar restaurante"
            icon={Store}
            secondary
            onPress={change}
          />
          <Button
            title="Cerrar sesion"
            icon={LogOut}
            secondary
            onPress={() => {
              void supabase?.auth.signOut({ scope: "local" });
            }}
          />
        </Sheet>
      )}
      {printerOpen ? (
        <PrinterSettings
          manager={printer}
          onClose={() => setPrinterOpen(false)}
          restaurantName={restaurant.name}
        />
      ) : null}
    </SafeAreaView>
  );
}
