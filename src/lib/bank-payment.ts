export type BankPayment = {
  verificationPending?: boolean;
  orderNumber?: string;
  orderType?: string;
  tableId?: string | null;
  createdAt?: string;
  available: boolean;
  status: string;
  amount?: number;
  image?: string | null;
  realtimeToken?: string;
  collectionRoute?: string;
  applicationState?: string;
  paymentStatus?: string;
  checkoutHeld?: boolean;
  scheduleHeld?: boolean;
  orderStatus?: string;
};

export function isBankPaymentSettled(payment: BankPayment | null) {
  return payment?.status === "paid" && payment.paymentStatus === "paid"
    && payment.applicationState !== "review" && !payment.checkoutHeld && !payment.scheduleHeld
    && ["accepted", "preparing", "ready", "delivered"].includes(payment.orderStatus ?? "");
}

export function bankPaymentTitle(payment: BankPayment | null) {
  if (payment?.status !== "paid") return "QR bancario de este pedido";
  return isBankPaymentSettled(payment) ? "Pago confirmado por el banco" : "Pago recibido · Confirmando pedido";
}

export function canGenerateBankQr(payment: BankPayment | null) {
  return payment?.available === true && payment.status === "not_created";
}

export function bankPaymentIsFinished(payment: BankPayment) {
  return isBankPaymentSettled(payment) || (payment.orderStatus === "cancelled" && payment.paymentStatus === "cancelled" && ["not_created", "unavailable"].includes(payment.status));
}
export function canDiscardBankPayment(payment: BankPayment | null) {
  return Boolean(payment && payment.status !== "paid" && payment.paymentStatus === "pending" && payment.orderStatus === "pending" && payment.checkoutHeld);
}

export function mergeBankPayment(current: BankPayment | null, next: BankPayment) {
  if(next.orderStatus === "cancelled") return next;
  if(current?.status === "paid" && next.status !== "paid") return current;
  if(isBankPaymentSettled(current) && !isBankPaymentSettled(next)) return current;
  return next;
}

export function shouldAutoVerifyBankPayment(payment: BankPayment | null, lastCheckAt: number, now = Date.now()) {
  if (!payment?.available || payment.orderStatus === "cancelled" || payment.scheduleHeld || now-lastCheckAt<8000) return false;
  return ["pending", "unknown"].includes(payment.status)
    || (payment.status === "paid" && payment.applicationState !== "review" && (payment.checkoutHeld || payment.orderStatus === "pending"));
}
