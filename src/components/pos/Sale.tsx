import { useEffect, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { rememberBankPayment } from "@/lib/bank-payment-recovery";
import { supabase } from "@/lib/supabase";
import { BankQrPayment } from "./BankQrPayment";
import {
  Image,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { randomUUID } from "expo-crypto";
import {
  Check,
  Coffee,
  CupSoda,
  Drumstick,
  IceCreamBowl,
  Minus,
  Pizza,
  Plus,
  ReceiptText,
  ScanLine,
  ShoppingBag,
  ShoppingCart,
  Sandwich,
  UtensilsCrossed,
  X,
} from "lucide-react-native";
import { api, ApiError, errorMessage } from "@/lib/api";
import { belongsToOpenTableAccount, tableOrderSource, tableAccountTotals } from "@/lib/table-account";
import { parseAmount } from "@/lib/domain";
import { usePosDraftStore } from "@/store/pos-draft";
import type {
  CartLine,
  Order,
  Payment,
  Product,
  Receipt,
  Snapshot,
  Table,
} from "@/lib/types";
import {
  Button,
  c,
  Empty,
  Field,
  IconButton,
  Label,
  Money,
  Notice,
  s,
  Sheet,
  Title,
} from "./ui";
import { Scanner } from "./Scanner";
import { ReceiptPicker } from "./ReceiptPicker";
export const paymentLabels: Record<Payment, string> = {
  cash: "Efectivo",
  qr: "QR",
  bank_transfer: "Transferencia",
  card: "Tarjeta",
  other: "Otro",
};
export function Payments({
  value,
  onChange,
  disabled,
  cashOnly = false,
  allowed,
}: {
  value: Payment;
  onChange: (value: Payment) => void;
  disabled?: boolean;
  cashOnly?: boolean;
  allowed?: Payment[];
}) {
  return (
    <View
      accessibilityRole="radiogroup"
      style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
    >
      {(Object.keys(paymentLabels) as Payment[]).filter(p => (!cashOnly || p === "cash") && (!allowed || allowed.includes(p))).map((p) => (
        <Pressable
          key={p}
          accessibilityRole="radio"
          accessibilityState={{ checked: p === value }}
          disabled={disabled}
          onPress={() => onChange(p)}
          style={{
            paddingHorizontal: 14,
            paddingVertical: 12,
            borderWidth: 1,
            borderColor: p === value ? c.ink : c.line,
            backgroundColor: p === value ? c.ink : c.white,
            borderRadius: 6,
          }}
        >
          <Text
            style={{ color: p === value ? c.white : c.ink, fontWeight: "600" }}
          >
            {paymentLabels[p]}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
export function Sale({
  data,
  onRefresh,
  onSent,
  onCreated,
}: {
  data: Snapshot;
  onRefresh: () => Promise<void>;
  onSent: (message: string) => void;
  onCreated?: (order: Order) => void;
}) {
  const restaurantId = data.restaurant.id;
  const draft = usePosDraftStore((state) => state.drafts[restaurantId]);
  const storeSetCart = usePosDraftStore((state) => state.setCart);
  const storeSetMode = usePosDraftStore((state) => state.setMode);
  const storeSetTableId = usePosDraftStore((state) => state.setTableId);
  const mode = data.restaurant.canManage ? (draft?.mode ?? "pos") : "table";
  const cart = draft?.cart ?? [];
  const table = data.tables.find((item) => item.id === draft?.tableId) ?? null;
  const setCart = (update: CartLine[] | ((cart: CartLine[]) => CartLine[])) =>
    storeSetCart(restaurantId, update);
  const setMode = (next: "pos" | "table") => storeSetMode(restaurantId, next);
  const setTable = (next: Table | null) => storeSetTableId(restaurantId, next?.id ?? null);
  const [scan, setScan] = useState(false);
  const [search, setSearch] = useState(""),
    [category, setCategory] = useState("all");
  const [product, setProduct] = useState<Product | null>(null),
    [checkout, setCheckout] = useState(false),
    [settle, setSettle] = useState(false),
    [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [destination, setDestination] = useState<{ mode: "pos" | "table"; table: Table | null } | null>(null);
  const { width } = useWindowDimensions();
  const columns = width >= 950 ? 4 : width >= 650 ? 3 : 2;
  const products = data.products.filter(
    (p) =>
      (category === "all" || p.category_id === category) &&
      normalizeSearch(p.name + " " + (data.categories.find(item => item.id === p.category_id)?.name ?? "")).includes(normalizeSearch(search.trim())),
  );
  const count = cart.reduce((sum, l) => sum + l.quantity, 0),
    total = cart.reduce((sum, l) => sum + l.price * l.quantity, 0);
  const tableOrders = table
    ? data.orders.filter(
        (order) => order.table_id === table.id && belongsToOpenTableAccount(order),
      )
    : [];
  function applyDestination(next: { mode: "pos" | "table"; table: Table | null }) {
    setMode(next.mode);
    setTable(next.table);
    setDestination(null);
  }
  function chooseDestination(nextMode: "pos" | "table", nextTable: Table | null) {
    if (pending || (nextMode === mode && (nextTable?.id ?? null) === (table?.id ?? null))) return;
    const next = { mode: nextMode, table: nextTable };
    if (cart.length && (mode === "pos" || table)) setDestination(next);
    else applyDestination(next);
  }
  function quickAdd(p: Product) {
    if (pending) return;
    setCart(current => {
      const existing = current.find(line => line.productId === p.id && !line.variantId && !line.optionIds.length && !line.notes && line.price === Number(p.price));
      return existing ? current.map(line => line.key === existing.key ? { ...line, quantity: line.quantity + 1 } : line)
        : [...current, { key: randomUUID(), productId: p.id, optionIds: [], name: p.name, price: Number(p.price), quantity: 1, notes: "" }];
    });
  }
  function add(line: CartLine) {
    setCart((old) => [...old, line]);
    setProduct(null);
  }
  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 18, gap: 16 }}
      >
        <View style={s.between}>
          <Title>Nuevo pedido</Title>
          <Text style={s.badge}>
            {data.cashOpen ? "Caja abierta" : "Caja cerrada"}
          </Text>
        </View>
        {!data.cashOpen && (
          <Notice
            error
            message="La caja debe estar abierta para enviar pedidos."
          />
        )}
        {data.restaurant.canManage && (
          <View style={s.row}>
            <View style={{ flex: 1 }}>
              <Button
                title="Mostrador"
                icon={ShoppingBag}
                disabled={pending}
                secondary={mode !== "pos"}
                onPress={() => chooseDestination("pos", null)}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                title="Mesa"
                disabled={pending}
                icon={UtensilsCrossed}
                secondary={mode !== "table"}
                onPress={() => chooseDestination("table", mode === "table" ? table : null)}
              />
            </View>
          </View>
        )}
        {mode === "table" && (
          <View style={s.between}>
            <View style={{ flex: 1 }}>
              <Label>
                {table ? table.name + " · " + table.code : "Selecciona una mesa para comenzar"}
              </Label>
            </View>
            <Button
              title={table ? "Cambiar" : "Escanear mesa"}
              disabled={pending}
              icon={ScanLine}
              onPress={() => setScan(true)}
              secondary
            />
          </View>
        )}
        {mode === "table" && table ? (
          <TableAccount
            data={data}
            orders={tableOrders}
            table={table}
            onBankPayment={onCreated}
            onSettle={data.restaurant.canManage ? () => setSettle(true) : undefined}
          />
        ) : null}
        {mode === "table" ? <WaiterTableBoard data={data} selectedTableId={table?.id ?? null} disabled={pending} onSelect={next => chooseDestination("table", next)} /> : null}
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
          <View style={{ flex: 1 }}><Field label="Buscar producto" placeholder="Nombre o categoría" value={search} onChangeText={setSearch} returnKeyType="search" /></View>
          {search ? <IconButton icon={X} label="Limpiar búsqueda" onPress={() => setSearch("")} /> : null}
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          {[{ id: "all", name: "Todos" }, ...data.categories].map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: category === item.id }}
              onPress={() => setCategory(item.id)}
              style={{
                padding: 12,
                borderBottomWidth: 3,
                borderBottomColor:
                  category === item.id ? c.lime : "transparent",
              }}
            >
              <Text
                style={{
                  color: category === item.id ? c.ink : c.muted,
                  fontWeight: "600",
                }}
              >
                {item.name}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
        <Notice message={error} error />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
          {products.map((p) => (
            <View
              key={p.id}
              style={{
                width: (100 / columns - 3 + "%") as `${number}%`,
                flexGrow: 0,
                backgroundColor: c.white,
                borderWidth: 1,
                borderColor: c.line,
                borderRadius: 8,
                overflow: "hidden",
              }}
            >
              <Pressable accessibilityRole="button" accessibilityLabel={"Agregar " + p.name} disabled={pending} onPress={() => setProduct(p)}>
              {p.image_url ? (
                <Image
                  source={{ uri: p.image_url }}
                  style={{ width: "100%", aspectRatio: 1.8 }}
                  resizeMode="cover"
                />
              ) : (
                <ProductPlaceholder
                  category={data.categories.find((item) => item.id === p.category_id)?.name ?? ""}
                  name={p.name}
                />
              )}
              <View style={{ padding: 12, gap: 8 }}>
                <Text
                  numberOfLines={2}
                  style={{
                    minHeight: 40,
                    fontSize: 14,
                    lineHeight: 20,
                    fontWeight: "600",
                    color: c.ink,
                  }}
                >
                  {p.name}
                </Text>
              </View>
              </Pressable>
              <View style={[s.between, { paddingHorizontal: 8, paddingBottom: 8, gap: 4, flexWrap: "wrap" }]}>
                <Money value={p.price} currency={data.settings.currency} />
                {data.variants.some(v => v.product_id === p.id) || data.groups.some(g => g.product_id === p.id)
                  ? <IconButton icon={Plus} label={"Elegir opciones de " + p.name} disabled={pending} onPress={() => setProduct(p)} />
                  : <IconButton icon={Plus} label={"Sumar uno de " + p.name} disabled={pending} onPress={() => quickAdd(p)} />}
              </View>
            </View>
          ))}
        </View>
        {!products.length && (
          <Empty
            title="Sin productos"
            detail={
              search ? "No hay coincidencias." : "No hay productos disponibles."
            }
          />
        )}
      </ScrollView>
      <View style={[s.footer, { backgroundColor: c.white, gap: 7 }]}>
        <Text accessibilityLiveRegion="polite" style={{ fontSize: 13, fontWeight: "700", color: c.ink }}>
          {mode === "table" ? table?.name ?? "Selecciona la mesa del pedido" : "Mostrador"}{count ? ` · ${count} producto${count === 1 ? "" : "s"}` : " · Pedido vacío"}
        </Text>
        <Button
          title={
            "Ver pedido (" +
            count +
            ") · " +
            (data.settings.currency === "BOB"
              ? "Bs "
              : data.settings.currency + " ") +
            total.toFixed(2)
          }
          icon={ShoppingCart}
          disabled={!cart.length}
          onPress={() => {
            if (mode === "table" && !table) {
              setScan(true);
              return;
            }
            setCheckout(true);
          }}
        />
      </View>
      {scan && (
        <Scanner
          tables={data.tables}
          slug={data.restaurant.slug}
          onClose={() => setScan(false)}
          onTable={(next) => {
            setScan(false);
            chooseDestination("table", next);
            setError("");
          }}
        />
      )}
      {destination ? <Sheet title="Cambiar destino del pedido" onClose={() => setDestination(null)} footer={<>
        <Button title={`Mover a ${destination.mode === "pos" ? "mostrador" : destination.table?.name ?? "otra mesa"}`} onPress={() => applyDestination(destination)} />
        <Button title={`Seguir en ${mode === "pos" ? "mostrador" : table?.name ?? "la mesa actual"}`} secondary onPress={() => setDestination(null)} />
      </>}>
        <Label>{count} productos · <Money value={total} currency={data.settings.currency} /></Label>
        <Notice message={`Este pedido pertenece a ${mode === "pos" ? "mostrador" : table?.name ?? "la mesa actual"}. Confirma si quieres moverlo a ${destination.mode === "pos" ? "mostrador" : destination.table?.name ?? "una mesa por seleccionar"}. Todavía no se enviará ningún pedido.`} />
      </Sheet> : null}
      {product && (
        <Configure
          product={product}
          data={data}
          onClose={() => setProduct(null)}
          onAdd={add}
        />
      )}
      {settle && table ? (
        <SettleTable
          data={data}
          orders={tableOrders}
          onRefresh={onRefresh}
          table={table}
          onClose={() => setSettle(false)}
          onDone={(nextMessage) => {
            setSettle(false);
            setTable(null);
            onSent(nextMessage);
            void onRefresh();
          }}
        />
      ) : null}
      {cart.length > 0 && (mode === "pos" || table) && (
        <Checkout
          visible={checkout}
          onPending={setPending}
          key={mode + (table?.id || "")}
          data={data}
          table={mode === "table" ? table : null}
          cart={cart}
          setCart={setCart}
          onClose={() => setCheckout(false)}
          onDone={(message, createdOrder) => {
            setPending(false);
            setCheckout(false);
            setCart([]);
            if (mode === "pos") setTable(null);
            onSent(message);
            if (createdOrder.order_type === "pos" || createdOrder.bank_payment_required) onCreated?.(createdOrder);
            void onRefresh();
          }}
        />
      )}
    </View>
  );
}

function normalizeSearch(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function readCashAmount(value: string) {
  try { return parseAmount(value); } catch { return Number.NaN; }
}

function ProductPlaceholder({ category, name }: { category: string; name: string }) {
  const value = (category + " " + name).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  let Icon = UtensilsCrossed;
  let backgroundColor = "#E9EEF2";
  let color = c.muted;

  if (/cafe|capuccino|latte|te\b/.test(value)) {
    Icon = Coffee;
    backgroundColor = "#F1E8DD";
    color = "#795548";
  } else if (/refresco|bebida|gaseosa|agua|jugo|limonada/.test(value)) {
    Icon = CupSoda;
    backgroundColor = "#E3F4F7";
    color = "#18738A";
  } else if (/pizza/.test(value)) {
    Icon = Pizza;
    backgroundColor = "#FFF0D9";
    color = "#B85C20";
  } else if (/hamburg|sandwich|burger/.test(value)) {
    Icon = Sandwich;
    backgroundColor = "#F7E9D5";
    color = "#8C542B";
  } else if (/pollo|alita|carne/.test(value)) {
    Icon = Drumstick;
    backgroundColor = "#FBE8E4";
    color = "#A84335";
  } else if (/helado|postre|dulce/.test(value)) {
    Icon = IceCreamBowl;
    backgroundColor = "#F3E8F5";
    color = "#80508A";
  }

  return (
    <View style={{ width: "100%", aspectRatio: 1.8, backgroundColor, alignItems: "center", justifyContent: "center" }}>
      <Icon size={38} color={color} strokeWidth={1.8} />
    </View>
  );
}

function WaiterTableBoard({ data, selectedTableId, disabled, onSelect }: { data: Snapshot; selectedTableId: string | null; disabled: boolean; onSelect: (table: Table) => void }) {
  const active = new Set(
    data.orders
      .filter(belongsToOpenTableAccount)
      .map((order) => order.table_id),
  );
  return (
    <View style={{ gap: 8 }}>
      <View style={{ gap: 4 }}>
        <Label>Mesas del salón</Label>
        <Label muted>Toca una mesa o escanea su QR</Label>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {data.tables.map((item) => {
          const occupied = active.has(item.id) || item.status === "occupied";
          const selected = item.id === selectedTableId;
          const ready = data.orders.filter(order => order.table_id === item.id && order.status === "ready").length;
          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={"Seleccionar " + item.name}
              accessibilityState={{ selected, disabled }}
              disabled={disabled}
              onPress={() => onSelect(item)}
              style={{ width: "30%", minWidth: 108, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: selected ? c.ink : c.line, backgroundColor: selected ? "#EDF7F1" : c.white, gap: 3 }}
            >
              <Label>{item.name}</Label>
              <Label muted>{occupied ? "Ocupada" : "Disponible"}</Label>
              <Label muted>{ready ? `${ready} listo${ready === 1 ? "" : "s"} para servir` : `${item.capacity} personas`}</Label>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const accountMoney = (value: number, currency: string) => new Intl.NumberFormat("es-BO", { style: "currency", currency }).format(value);

function TableAccount({
  data,
  orders,
  table,
  onSettle,
  onBankPayment,
}: {
  data: Snapshot;
  orders: Order[];
  table: Table;
  onSettle?: () => void;
  onBankPayment?: (order: Order) => void;
}) {
  const [open, setOpen] = useState(false);
  const { total, paid, due } = tableAccountTotals(orders);
  return <>
    <View style={{ backgroundColor: c.white, borderWidth: 1, borderColor: c.line, borderRadius: 8, padding: 15, gap: 12 }}>
      <View style={s.between}>
        <View style={{ flex: 1 }}><Label>Consumo activo de {table.name}</Label><Label muted>{orders.length ? `${orders.length} comanda${orders.length === 1 ? "" : "s"}` : table.activeVisitId ? "Cuenta abierta sin consumo" : "Sin cuenta abierta"}</Label></View>
        <Money value={total} currency={data.settings.currency} />
      </View>
      {orders.length || table.activeVisitId ? <><Label muted>Pagado: {accountMoney(paid, data.settings.currency)} · Pendiente: {accountMoney(due, data.settings.currency)}</Label>
        <Button title={`Ver cuenta de ${table.name}`} secondary onPress={() => setOpen(true)} />
        {onSettle ? <Button title="Cobrar cuenta completa" icon={ReceiptText} disabled={!data.cashOpen} onPress={onSettle} /> : null}</> : null}
    </View>
    {open ? <Sheet title={`Cuenta de ${table.name}`} onClose={() => setOpen(false)} footer={onSettle ? <Button title={due > 0 ? "Cobrar saldo y cerrar mesa" : "Cerrar cuenta y liberar mesa"} disabled={!data.cashOpen} onPress={() => { setOpen(false); onSettle(); }} /> : undefined}>
      <View style={{ gap: 8, padding: 12, borderRadius: 12, backgroundColor: c.page }}><Label>Consumo: {accountMoney(total, data.settings.currency)}</Label><Label>Pagado: {accountMoney(paid, data.settings.currency)}</Label><Label>Pendiente: {accountMoney(due, data.settings.currency)}</Label></View>
      {orders.map(order => <View key={order.id} style={{ borderBottomWidth: 1, borderColor: c.line, paddingVertical: 12, gap: 6 }}>
        <View style={s.between}><Label>{order.order_number}</Label><Money value={order.total} currency={data.settings.currency} /></View>
        <Label>{tableOrderSource(order)}</Label>
        <Label muted>{new Date(order.created_at).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })} · {order.status === "delivered" ? "Entregado" : order.status === "ready" ? "Listo para servir" : "En preparación"}</Label>
        {order.order_items.map(item => <View key={item.id} style={{ gap: 3 }}><View style={s.between}><Label muted>{item.quantity} × {item.product_name}</Label><Money value={item.subtotal} currency={data.settings.currency} /></View>{item.notes ? <Label muted>{item.notes}</Label> : null}</View>)}
        <Label muted>{order.payment_status === "paid" ? `Pagado · ${order.payment_method === "qr" ? "QR bancario" : order.payment_method}` : "Pendiente de cobro"}</Label>
        {order.bank_payment_required && order.payment_status !== "paid" && onBankPayment ? <Button title={`Mostrar QR ${order.order_number}`} secondary onPress={() => { setOpen(false); onBankPayment(order); }} /> : null}
      </View>)}
    </Sheet> : null}
  </>;
}

function SettleTable({
  data,
  orders,
  table,
  onClose,
  onDone,
  onRefresh,
}: {
  data: Snapshot;
  orders: Order[];
  table: Table;
  onClose: () => void;
  onDone: (message: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const [payment, setPayment] = useState<Payment>("cash"),
    [reference, setReference] = useState(""),
    [cashReceived, setCashReceived] = useState(""),
    [receipt, setReceipt] = useState<Receipt | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const total = tableAccountTotals(orders).due;
  const received = readCashAmount(cashReceived);
  const validReceived = Number.isFinite(received) && received >= 0 ? received : 0;
  const cashAmountIsValid = total === 0 || payment !== "cash" || (cashReceived.trim() !== "" && Number.isFinite(received) && validReceived >= total);
  const changeDue = Math.max(validReceived - total, 0);
  const cashShortfall = Math.max(total - validReceived, 0);
  async function submit() {
    if (busy) return;
    if (payment === "qr" && orders.some(order => order.payment_status !== "paid")) {
      setError("Espera la confirmación bancaria de todas las comandas antes de liberar la mesa.");
      return;
    }
    if (!cashAmountIsValid) {
      setError("El efectivo recibido debe cubrir el total de la mesa.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api(
        "",
        {
          restaurantId: data.restaurant.id,
          action: "settle-table",
          tableId: table.id,
          visitId: table.activeVisitId ?? orders[0]?.table_visit_id ?? undefined,
          paymentMethod: payment,
          cashReceived: payment === "cash" ? validReceived : undefined,
          reference,
        },
        receipt,
      );
      onDone(`${table.name} cobrada y liberada.`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet
      title={`Cobrar ${table.name}`}
      onClose={() => { if (!busy) onClose(); }}
      footer={
        <>
          <Notice error message={error} />
          <Button title="Cobrar todo y liberar mesa" icon={Check} busy={busy} disabled={(!orders.length && !table.activeVisitId) || !data.cashOpen || !cashAmountIsValid} onPress={() => void submit()} />
        </>
      }
    >
      <View style={s.between}>
        <Label>{orders.length} comandas activas</Label>
        <Money large value={total} currency={data.settings.currency} />
      </View>
      <Payments value={payment} onChange={setPayment} disabled={busy} />
      {payment === "cash" ? (
        <View style={{ gap: 8, padding: 12, borderRadius: 8, backgroundColor: c.page }}>
          <View style={s.between}>
            <Label>Paga con efectivo</Label>
            <Button title="Pago exacto" secondary disabled={busy} onPress={() => setCashReceived(total.toFixed(2))} />
          </View>
          <Field label="Efectivo recibido" placeholder={`Minimo ${total.toFixed(2)}`} value={cashReceived} onChangeText={setCashReceived} editable={!busy} keyboardType="decimal-pad" />
          <View style={{ padding: 10, borderRadius: 6, backgroundColor: cashAmountIsValid ? "#EDF7F1" : "#FFF4E5", gap: 3 }}>
            <Label>{cashAmountIsValid ? "Cambio a devolver" : "Monto faltante"}</Label>
            <Money value={cashAmountIsValid ? changeDue : cashShortfall} currency={data.settings.currency} />
          </View>
        </View>
      ) : null}
      {payment === "qr" ? <>
        <Label muted>Cada comanda se paga con su propio QR de importe exacto. La mesa se libera después de confirmar todas.</Label>
        {orders.filter(order => order.payment_status !== "paid").map(order => <BankQrPayment key={order.id} restaurantId={data.restaurant.id} orderId={order.id} onPaid={() => { void onRefresh(); }} />)}
      </> : <Field label="Referencia de pago" value={reference} onChangeText={setReference} editable={!busy} maxLength={160} />}
    </Sheet>
  );
}

function Configure({
  product,
  data,
  onClose,
  onAdd,
}: {
  product: Product;
  data: Snapshot;
  onClose: () => void;
  onAdd: (line: CartLine) => void;
}) {
  const variants = data.variants.filter((v) => v.product_id === product.id),
    groups = data.groups.filter((g) => g.product_id === product.id);
  const [variant, setVariant] = useState(""),
    [options, setOptions] = useState<string[]>([]),
    [quantity, setQuantity] = useState(1),
    [notes, setNotes] = useState(""),
    [error, setError] = useState("");
  const selected = data.options.filter((o) => options.includes(o.id));
  const price = Number((
    Number(product.price) +
    Number(variants.find((v) => v.id === variant)?.price_delta || 0) +
    selected.reduce((sum, o) => sum + Number(o.price_delta), 0)
  ).toFixed(2));
  function add() {
    for (const group of groups) {
      const n = selected.filter((o) => o.option_group_id === group.id).length;
      if (
        n < Math.max(group.min_choices, group.is_required ? 1 : 0) ||
        n > group.max_choices
      ) {
        setError("Revisa las opciones de " + group.name + ".");
        return;
      }
    }
    onAdd({
      key: randomUUID(),
      productId: product.id,
      variantId: variant || undefined,
      optionIds: options,
      name:
        product.name +
        (variant ? " · " + variants.find((v) => v.id === variant)?.name : ""),
      price,
      quantity,
      notes: [selected.map((o) => o.name).join(", "), notes]
        .filter(Boolean)
        .join(" | "),
    });
  }
  return (
    <Sheet
      title={product.name}
      onClose={onClose}
      footer={<Button title="Agregar al pedido" icon={Plus} onPress={add} />}
    >
      <Label muted>{product.description}</Label>
      {variants.length > 0 && (
        <View style={{ gap: 8 }}>
          <Label>Presentación (opcional)</Label>
          <Label muted>Puedes agregar el producto al precio base o elegir una variante.</Label>
          <Button
            title={`Sin variante · ${data.settings.currency === "BOB" ? "Bs" : data.settings.currency} ${Number(product.price).toFixed(2)}`}
            secondary={Boolean(variant)}
            icon={!variant ? Check : undefined}
            onPress={() => { setVariant(""); setError(""); }}
          />
          {variants.map((v) => (
            <Button
              key={v.id}
              title={v.name + " (+ " + Number(v.price_delta).toFixed(2) + ")"}
              secondary={variant !== v.id}
              icon={variant === v.id ? Check : undefined}
              onPress={() => { setVariant((current) => current === v.id ? "" : v.id); setError(""); }}
            />
          ))}
        </View>
      )}
      {groups.map((g) => (
        <View key={g.id} style={{ gap: 10 }}>
          <Label>
            {g.name} · {g.is_required || g.min_choices > 0 ? "Obligatorio" : "Opcional"} · Max.{" "}
            {g.max_choices}
          </Label>
          {data.options
            .filter((o) => o.option_group_id === g.id)
            .map((o) => (
              <Pressable
                key={o.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: options.includes(o.id) }}
                onPress={() =>
                  setOptions((old) =>
                    old.includes(o.id)
                      ? old.filter((id) => id !== o.id)
                      : g.max_choices === 1
                        ? [
                            ...old.filter(
                              (id) =>
                                !data.options.some(
                                  (other) =>
                                    other.id === id &&
                                    other.option_group_id === g.id,
                                ),
                            ),
                            o.id,
                          ]
                        : [...old, o.id],
                  )
                }
                style={[
                  s.between,
                  {
                    borderBottomWidth: 1,
                    borderColor: c.line,
                    paddingVertical: 13,
                  },
                ]}
              >
                <View style={{ flex: 1 }}>
                  <Label>
                    {o.name} (+ {Number(o.price_delta).toFixed(2)})
                  </Label>
                </View>
                <View
                  style={{
                    height: 24,
                    width: 24,
                    borderWidth: 1,
                    borderColor: c.ink,
                    backgroundColor: options.includes(o.id) ? c.lime : c.white,
                  }}
                >
                  {options.includes(o.id) && <Check size={21} color={c.ink} />}
                </View>
              </Pressable>
            ))}
        </View>
      ))}
      <Field
        label="Notas de cocina"
        multiline
        maxLength={350}
        value={notes}
        onChangeText={setNotes}
      />
      <View style={s.between}>
        <View style={s.row}>
          <IconButton
            icon={Minus}
            label="Reducir cantidad"
            disabled={quantity === 1}
            onPress={() => setQuantity((n) => n - 1)}
          />
          <Label>{quantity}</Label>
          <IconButton
            icon={Plus}
            label="Aumentar cantidad"
            disabled={quantity === 99}
            onPress={() => setQuantity((n) => n + 1)}
          />
        </View>
        <Money value={price * quantity} currency={data.settings.currency} />
      </View>
      <Notice error message={error} />
    </Sheet>
  );
}
function Checkout({
  visible,
  onPending,
  data,
  table,
  cart,
  setCart,
  onClose,
  onDone,
}: {
  visible: boolean;
  onPending: (pending: boolean) => void;
  data: Snapshot;
  table: Table | null;
  cart: CartLine[];
  setCart: React.Dispatch<React.SetStateAction<CartLine[]>>;
  onClose: () => void;
  onDone: (message: string, order: Order) => void;
}) {
  const [name, setName] = useState(""),
    [phone, setPhone] = useState(""),
    [notes, setNotes] = useState(""),
    [reference, setReference] = useState(""),
    [cashReceived, setCashReceived] = useState("");
  const [payment, setPayment] = useState<Payment>("cash"),
    [orderType, setOrderType] = useState<"pos" | "pickup">("pos"),
    [receipt, setReceipt] = useState<Receipt | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [showCustomer, setShowCustomer] = useState(false);
  const requestId = useRef(randomUUID()),
    lock = useRef(false);
  const [recovered, setRecovered] = useState(false);
  const recoveryKey = useRef("");
  const recoveryUserId = useRef("");
  const [attempt, setAttempt] = useState<{
    payload: unknown;
    receipt: Receipt | null;
  } | null>(
    null,
  );
  useEffect(() => {
    let live = true;
    void (async () => {
      const current = await supabase?.auth.getSession();
      const userId = current?.data.session?.user.id;
      if (!userId) throw new Error("Inicia sesión antes de cobrar.");
      recoveryUserId.current = userId;
      recoveryKey.current = `yopido-pos-attempt:${userId}:${data.restaurant.id}`;
      const saved = await AsyncStorage.getItem(recoveryKey.current);
      if (live && saved) setAttempt(JSON.parse(saved));
      if (live) setRecovered(true);
    })().catch(e => { if (live) setError(errorMessage(e)); });
    return () => { live = false; };
  }, [data.restaurant.id]);
  const total = cart.reduce((sum, i) => sum + i.price * i.quantity, 0);
  const received = readCashAmount(cashReceived);
  const validReceived = Number.isFinite(received) && received >= 0 ? received : 0;
  const cashShortfall = Math.max(total - validReceived, 0);
  const changeDue = Math.max(validReceived - total, 0);
  const cashAmountIsValid = Boolean(table) || payment !== "cash" || (cashReceived.trim() !== "" && Number.isFinite(received) && validReceived >= total);
  async function submit() {
    if (lock.current || !recovered) return;
    if (!cart.length || !data.cashOpen) {
      setError("Agrega productos y verifica que la caja este abierta.");
      return;
    }
    if (!table && !data.restaurant.canManage) {
      setError("Escanea una mesa antes de enviar.");
      return;
    }
    if (!attempt && payment === "qr" && !data.settings.bankQrAvailable) {
      setError("No hay una cuenta bancaria habilitada para cobrar QR.");
      return;
    }
    if (!attempt && payment === "cash" && !cashAmountIsValid) {
      setError("El efectivo recibido debe cubrir el total de la venta.");
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    const payload = {
      restaurantId: data.restaurant.id,
      requestId: requestId.current,
      action: table ? "table-order" : "sale",
      tableCode: table?.code,
      customerName: name,
      customerPhone: phone,
      orderType,
      paymentMethod: payment,
      cashReceived: !table && payment === "cash" ? validReceived : undefined,
      reference,
      notes,
      items: cart.map(
        ({ productId, variantId, optionIds, quantity, notes }) => ({
          productId,
          variantId,
          optionIds,
          quantity,
          notes,
        }),
      ),
    };
    const currentAttempt = attempt ?? { payload, receipt: payment === "qr" ? null : receipt };
    if (!attempt) setAttempt(currentAttempt);
    onPending(true);
    try {
      await AsyncStorage.setItem(recoveryKey.current, JSON.stringify(currentAttempt));
      const result = await api<{ id: string; order_number: string }>(
        "",
        currentAttempt.payload,
        currentAttempt.receipt,
      );
      const submitted = currentAttempt.payload as typeof payload;
      const pendingBank = submitted.paymentMethod === "qr";
      if (pendingBank) await rememberBankPayment(recoveryUserId.current, data.restaurant.id, result.id);
      await AsyncStorage.removeItem(recoveryKey.current);
      onDone("Pedido " + result.order_number + (pendingBank ? " pendiente de pago. Aún no se envió a cocina; se enviará automáticamente cuando el banco confirme." : " enviado."), {
        created_at: new Date().toISOString(),
        customer_name: name.trim() || (table ? table.name : "Venta mostrador"),
        eta_adjustment_minutes: 0,
        id: result.id,
        notes,
        order_items: cart.map((item) => ({
          id: item.key,
          notes: item.notes,
          prep_minutes: 0,
          product_name: item.name,
          quantity: item.quantity,
          subtotal: item.price * item.quantity,
        })),
        order_number: result.order_number,
        order_type: table ? "table" : orderType,
        bank_payment_required: pendingBank,
        payment_method: submitted.paymentMethod,
        payment_receipt_reference: pendingBank ? null : reference || null,
        payment_receipt_url: null,
        payment_status: table || pendingBank ? "pending" : "paid",
        status: table || pendingBank ? "pending" : "accepted",
        table_id: table?.id ?? null,
        total,
      });
    } catch (e) {
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) {
        // Keep the same request even on a 4xx after an ambiguous prior attempt.
        // Recovery replays the original operation, never a second sale.
      }
      setError(errorMessage(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const frozen = busy || Boolean(attempt) || !recovered;
  return (
    <Sheet
      title={table ? table.name : "Venta mostrador"}
      visible={visible}
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <>
          <Notice error message={error} />
          <Button
            title={
              attempt
                ? "Reintentar mismo pedido"
                : table
                  ? payment === "qr" ? "Generar QR y esperar pago" : "Enviar pedido a caja"
                  : payment === "qr" ? "Generar QR y esperar pago" : "Cobrar y enviar"
            }
            icon={Check}
            busy={busy}
            disabled={!recovered || !cart.length || !data.cashOpen || (!attempt && !cashAmountIsValid)}
            onPress={() => void submit()}
          />
        </>
      }
    >
      <Label muted>
        {payment === "qr" ? "Cobro QR · El pedido se enviará después del pago" : table ? "Pedido de mesa · Pago pendiente de aprobacion" : orderType === "pickup" ? "Pedido para llevar" : "Venta POS"}
      </Label>
      {cart.map((line) => (
        <View
          key={line.key}
          style={{
            gap: 7,
            paddingBottom: 12,
            borderBottomWidth: 1,
            borderColor: c.line,
          }}
        >
          <View style={s.between}>
            <View style={{ flex: 1 }}>
              <Label>{line.name}</Label>
            </View>
            <IconButton
              icon={X}
              label={"Quitar " + line.name}
              disabled={frozen}
              onPress={() =>
                setCart((old) => old.filter((i) => i.key !== line.key))
              }
            />
          </View>
          {line.notes ? <Label muted>{line.notes}</Label> : null}
          <View style={s.between}>
            <View style={s.row}>
              <IconButton
                icon={Minus}
                label="Reducir cantidad"
                disabled={frozen || line.quantity === 1}
                onPress={() =>
                  setCart((old) =>
                    old.map((i) =>
                      i.key === line.key
                        ? { ...i, quantity: i.quantity - 1 }
                        : i,
                    ),
                  )
                }
              />
              <Label>{line.quantity}</Label>
              <IconButton
                icon={Plus}
                label="Aumentar cantidad"
                disabled={frozen || line.quantity === 99}
                onPress={() =>
                  setCart((old) =>
                    old.map((i) =>
                      i.key === line.key
                        ? { ...i, quantity: i.quantity + 1 }
                        : i,
                    ),
                  )
                }
              />
            </View>
            <Money
              value={line.price * line.quantity}
              currency={data.settings.currency}
            />
          </View>
        </View>
      ))}
      <View style={s.between}>
        <Title>Total</Title>
        <Money large value={total} currency={data.settings.currency} />
      </View>
      {!table ? (
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <Button title="En local" secondary={orderType !== "pos"} disabled={frozen} onPress={() => setOrderType("pos")} />
          </View>
          <View style={{ flex: 1 }}>
            <Button title="Para llevar" secondary={orderType !== "pickup"} disabled={frozen} onPress={() => setOrderType("pickup")} />
          </View>
        </View>
      ) : null}
      <Payments value={payment} onChange={setPayment} disabled={frozen} allowed={table ? ["cash", "qr"] : undefined} />
      {!table && payment === "cash" ? (
        <View style={{ gap: 8, padding: 12, borderRadius: 8, backgroundColor: c.page }}>
          <View style={s.between}>
            <Label>Paga con efectivo</Label>
            <Button title="Pago exacto" secondary disabled={frozen} onPress={() => setCashReceived(total.toFixed(2))} />
          </View>
          <Field
            label="Efectivo recibido"
            placeholder={`Minimo ${total.toFixed(2)}`}
            value={cashReceived}
            onChangeText={setCashReceived}
            editable={!frozen}
            keyboardType="decimal-pad"
          />
          <View style={{ padding: 10, borderRadius: 6, backgroundColor: cashAmountIsValid ? "#EDF7F1" : "#FFF4E5", gap: 3 }}>
            <Label>{cashAmountIsValid ? "Cambio a devolver" : "Monto faltante"}</Label>
            <Money value={cashAmountIsValid ? changeDue : cashShortfall} currency={data.settings.currency} />
            <Label muted>{`Total ${total.toFixed(2)} · recibido ${validReceived.toFixed(2)}`}</Label>
          </View>
        </View>
      ) : null}
      {payment === "qr" ? <Notice message="Primero generamos el QR. El pedido queda fuera de cocina hasta que el banco confirme el pago; después se envía automáticamente." /> : table ? <Notice message="Pedido tomado por personal autenticado. Queda pendiente de cobro en caja; no se marcará pagado ni necesitas un comprobante." /> : payment !== "cash" ? <ReceiptPicker value={receipt} onChange={setReceipt} disabled={frozen} /> : null}
      {!table && payment !== "qr" && payment !== "cash" && (
        <Field
          label="Referencia de pago"
          value={reference}
          onChangeText={setReference}
          editable={!frozen}
          maxLength={160}
        />
      )}
      {table && (
        <Field
          label="Notas del pedido"
          multiline
          value={notes}
          onChangeText={setNotes}
          editable={!frozen}
          maxLength={500}
        />
      )}
      <Button title={showCustomer ? "Ocultar datos opcionales" : "Datos del cliente (opcional)"} secondary onPress={() => setShowCustomer(value => !value)} />
      {showCustomer ? <View style={{ gap: 14 }}>
      <Field
        label="Nombre del cliente (opcional)"
        value={name}
        onChangeText={setName}
        editable={!frozen}
        maxLength={120}
      />
      <Field
        label="Telefono (opcional)"
        keyboardType="phone-pad"
        value={phone}
        onChangeText={setPhone}
        editable={!frozen}
        maxLength={40}
      />
        {!table && payment === "cash" ? <>
          <Field label="Referencia de pago (opcional)" value={reference} onChangeText={setReference} editable={!frozen} maxLength={160} />
          <Label muted>Comprobante opcional. No es necesario para registrar efectivo.</Label>
          <ReceiptPicker value={receipt} onChange={setReceipt} disabled={frozen} />
        </> : null}
      </View> : null}
    </Sheet>
  );
}
