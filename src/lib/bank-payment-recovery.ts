import AsyncStorage from "@react-native-async-storage/async-storage";

const queues = new Map<string, Promise<unknown>>();
export function bankPaymentRecoveryKey(userId: string, restaurantId: string) {
  return `yopido:pos-bank-payments:v1:${userId}:${restaurantId}`;
}
export function parseSavedBankPayments(raw: string | null): string[] {
  if (!raw) return [];
  const values: unknown = JSON.parse(raw);
  if (!Array.isArray(values)) throw new Error("No se pudieron recuperar los cobros guardados. Revísalos desde Pedidos.");
  return [...new Set(values.filter((value): value is string => typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value)))];
}
export async function readSavedBankPayments(userId: string, restaurantId: string) {
  return parseSavedBankPayments(await AsyncStorage.getItem(bankPaymentRecoveryKey(userId, restaurantId)));
}
function update(userId: string, restaurantId: string, change: (ids: string[]) => string[]) {
  const key = bankPaymentRecoveryKey(userId, restaurantId);
  const operation = (queues.get(key) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const next = change(parseSavedBankPayments(await AsyncStorage.getItem(key)));
    await AsyncStorage.setItem(key, JSON.stringify(next));
    return next;
  });
  queues.set(key, operation);
  void operation.finally(() => { if (queues.get(key) === operation) queues.delete(key); }).catch(() => {});
  return operation;
}
export function rememberBankPayment(userId: string, restaurantId: string, orderId: string) {
  if (!userId || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(orderId)) return Promise.reject(new Error("No se pudo guardar este cobro. Recupera el mismo pedido antes de reintentar."));
  return update(userId, restaurantId, ids => [...new Set([...ids, orderId])]);
}
export function forgetBankPayment(userId: string, restaurantId: string, orderId: string) {
  return update(userId, restaurantId, ids => ids.filter(id => id !== orderId));
}
