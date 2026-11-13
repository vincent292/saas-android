import type { Order } from "./types";
export function belongsToOpenTableAccount(order: Order) {
  if (order.order_type !== "table" || order.status === "cancelled" || !["pending", "paid"].includes(order.payment_status)) return false;
  return order.table_account_open ?? order.status !== "delivered";
}
export function tableOrderSource(order: Order) {
  if (order.order_origin === "table_qr") return `Cliente por QR · ${order.customer_name || "Cliente de la mesa"}`;
  if (order.taken_by) return order.taken_by;
  const staff = order.notes?.match(/(?:^|\|)\s*(Mesero|Caja|Administrador):\s*([^|]+)/i);
  return staff ? `${staff[1]} · ${staff[2].trim()}` : "Personal del restaurante";
}

export function tableAccountTotals(orders: Order[]) {
  const rows = orders.filter(belongsToOpenTableAccount);
  const cents = (order: Order) => Math.round(Number(order.total) * 100);
  const total = rows.reduce((sum, order) => sum + cents(order), 0);
  const paid = rows.filter(order => order.payment_status === "paid").reduce((sum, order) => sum + cents(order), 0);
  return { total: total / 100, paid: paid / 100, due: (total - paid) / 100 };
}
