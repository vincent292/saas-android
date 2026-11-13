import type { Order } from "./types";
export function isPrintableOrder(order: Order, automatic = true, since?: string) {
  if (!order.order_items?.length || order.status === "cancelled" || !["pending", "paid"].includes(order.payment_status)) return false;
  if (!["accepted", "preparing", "ready", ...(automatic ? [] : ["delivered"])].includes(order.status)) return false;
  if ((order.payment_method === "qr" || order.bank_payment_required) && order.payment_status !== "paid") return false;
  if (automatic && order.printed_at) return false;
  if (automatic && since && new Date(order.accepted_at || order.created_at).getTime() < new Date(since).getTime()) return false;
  return true;
}
export function canPrintAutomatically(connection: {kind:string;autoPrint:boolean}|null) {
  return Boolean(connection?.autoPrint && connection.kind !== "airprint");
}
export class PrintDeliveryError extends Error {
  constructor(message: string, public mayHavePrinted = false) { super(message); }
}
export function wrapTicketText(value: string, width = 32): string[] {
  const safe = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e\n]/g, "").replace(/[<>]/g, "");
  return safe.split("\n").flatMap(line => {
    const lines:string[]=[];let rest=line.trim();
    while(rest.length>width){let end=rest.lastIndexOf(" ",width);if(end<Math.floor(width/2))end=width;lines.push(rest.slice(0,end));rest=rest.slice(end).trimStart();}
    return [...lines,rest];
  });
}
