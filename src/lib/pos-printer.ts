import { yopidoLogoDataUri } from "./printer-logo";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { PermissionsAndroid, Platform } from "react-native";
import type { IBLEPrinter, INetPrinter } from "react-native-earl-thermal-printer";
import type { Order, Snapshot } from "./types";
import { PrintDeliveryError, wrapTicketText } from "./print-policy";
import { escPosBytes, writeBleTicket, writeNetworkTicket, scanBlePrinters, resolveBlePrinter } from "./printer-transport";

type PrinterPreferences = { autoPrint: boolean; paperWidth: 32 | 48; autoPrintSince?: string; cutPaper?: boolean };
export type PrinterConnection = PrinterPreferences & (
  | { kind: "airprint"; name: string; url?: string }
  | { kind: "bluetooth"; name: string; address: string }
  | { kind: "ble"; name: string; id: string; serviceUUID: string; characteristicUUID: string; withResponse: boolean }
  | { kind: "usb"; name: string; vendorId: number; productId: number }
  | { kind: "network"; name: string; host: string; port: number }
);
export type PrinterCandidate =
  | { kind: "bluetooth"; name: string; address: string }
  | { kind: "ble"; name: string; id: string }
  | { kind: "usb"; name: string; vendorId: number; productId: number }
  | { kind: "network"; name: string; host: string; port: number };

const storageKey = (restaurantId: string) => `yopido:pos-printer:${restaurantId}`;

export async function readPrinterConnection(restaurantId: string): Promise<PrinterConnection | null> {
  const raw=await AsyncStorage.getItem(storageKey(restaurantId));if(!raw)return null;
  try {
    const value=JSON.parse(raw) as PrinterConnection;
    const valid=value && typeof value.name === "string" && [32,48].includes(value.paperWidth) && typeof value.autoPrint === "boolean" && (
      (value.kind === "airprint" && Platform.OS === "ios") ||
      (value.kind === "bluetooth" && Platform.OS !== "ios" && typeof value.address === "string") ||
      (value.kind === "network" && validPrinterHost(value.host) && Number.isInteger(value.port) && value.port>0 && value.port<=65535) ||
      (value.kind === "ble" && typeof value.id === "string" && typeof value.serviceUUID === "string" && typeof value.characteristicUUID === "string") ||
      (value.kind === "usb" && Platform.OS === "android" && Number.isInteger(value.vendorId) && Number.isInteger(value.productId))
    );
    if(!valid)return null;
    if(value.autoPrint && (!value.autoPrintSince || !Number.isFinite(new Date(value.autoPrintSince).getTime()))){value.autoPrintSince=new Date().toISOString();await savePrinterConnection(restaurantId,value);}
    return value;
  } catch { return null; }
}

export async function savePrinterConnection(restaurantId: string, connection: PrinterConnection | null) {
  if (connection) {
    await AsyncStorage.setItem(storageKey(restaurantId), JSON.stringify(connection));
  } else {
    await AsyncStorage.removeItem(storageKey(restaurantId));
  }
}

async function printerModule() {
  if (Platform.OS === "web") throw new Error("La impresion termica directa no esta disponible en web.");
  try {
    return await import("react-native-earl-thermal-printer");
  } catch {
    throw new Error("Instala un build nativo de Yopido POS; Expo Go no incluye el controlador de impresora.");
  }
}

export async function requestBluetoothPrinterPermission() {
  if (Platform.OS !== "android") return true;
  if (Number(Platform.Version) >= 31) {
    const result = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
    ]);
    return (
      result[PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT] === PermissionsAndroid.RESULTS.GRANTED &&
      result[PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN] === PermissionsAndroid.RESULTS.GRANTED
    );
  }
  return (
    (await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION)) ===
    PermissionsAndroid.RESULTS.GRANTED
  );
}

export async function listBluetoothPrinters(): Promise<PrinterCandidate[]> {
  if (!(await requestBluetoothPrinterPermission())) {
    throw new Error("Autoriza Bluetooth para buscar impresoras vinculadas.");
  }
  const { BLEPrinter } = await printerModule();
  await BLEPrinter.init();
  const devices = (await BLEPrinter.getDeviceList()) as IBLEPrinter[];
  return devices.map((device) => ({
    address: device.inner_mac_address,
    kind: "bluetooth" as const,
    name: device.device_name || device.inner_mac_address,
  }));
}

export async function discoverNetworkPrinters(): Promise<PrinterCandidate[]> {
  const { NetPrinter, NetPrinterEventEmitter, RN_THERMAL_RECEIPT_PRINTER_EVENTS } = await printerModule();
  await NetPrinter.init();
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      subscription.remove();
      reject(new Error("No se detectaron impresoras. Puedes ingresar la IP manualmente."));
    }, 15000);
    const subscription = NetPrinterEventEmitter.addListener(
      RN_THERMAL_RECEIPT_PRINTER_EVENTS.EVENT_NET_PRINTER_SCANNED_SUCCESS,
      (devices: INetPrinter[]) => {
        clearTimeout(timer);
        subscription.remove();
        resolve(
          (devices ?? []).map((device) => ({
            host: device.host,
            kind: "network" as const,
            name: device.device_name || `Impresora ${device.host}`,
            port: Number(device.port || 9100),
          })),
        );
      },
    );
    void NetPrinter.getDeviceList().catch((error) => {
      clearTimeout(timer);
      subscription.remove();
      reject(error);
    });
  });
}

export function validPrinterHost(value: string) {
  const parts = value.trim().split(".");
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function plain(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E\n]/g, "")
    .replace(/[<>]/g, "")
    .trim();
}

function orderTypeLabel(order: Order, tableName?: string) {
  if (tableName) return tableName;
  if (order.order_type === "delivery") return "DELIVERY";
  if (order.order_type === "pickup") return "RECOJO";
  if (order.order_type === "table") return "MESA";
  return "MOSTRADOR";
}

export function buildOrderTicket(
  order: Order,
  options: {
    currency: string;
    paperWidth?: 32 | 48;
    restaurantName: string;
    tableName?: string;
  },
) {
  const totalLabel = options.currency === "BOB" ? "Bs" : options.currency;
  const separator = "-".repeat(options.paperWidth ?? 32);
  const lines = [
    `<C><BOLD>${plain(options.restaurantName).toUpperCase()}</BOLD></C>`,
    `<C>${plain(order.order_number)}</C>`,
    separator,
    `${orderTypeLabel(order, options.tableName)} | ${new Date(order.created_at).toLocaleString("es")}`,
    order.customer_name ? `Cliente: ${plain(order.customer_name)}` : "",
    order.notes ? `Nota: ${plain(order.notes)}` : "",
    separator,
    ...order.order_items.flatMap((item) => [
      ...wrapTicketText(`${item.quantity} x ${plain(item.product_name)}`, options.paperWidth ?? 32).map(line => `<BOLD>${line}</BOLD>`),
      ...(item.notes ? wrapTicketText(plain(item.notes), (options.paperWidth ?? 32) - 2).map(line => `  ${line}`) : []),
      `  ${totalLabel} ${Number(item.subtotal).toFixed(2)}`,
    ]),
    separator,
    `<R><BOLD>TOTAL ${totalLabel} ${Number(order.total).toFixed(2)}</BOLD></R>`,
    `<BOLD>Pago: ${order.payment_method==="cash"?"EFECTIVO":order.payment_method==="qr"?"QR":plain(order.payment_method).toUpperCase()} · ${order.payment_status === "paid" ? "PAGADO" : "PENDIENTE"}</BOLD>`,
    ...(order.payment_method==="cash"&&order.payment_status!=="paid"?[`<C><BOLD>${order.order_type==="table"?"COBRAR AL CERRAR LA CUENTA":"COBRAR ANTES DE ENTREGAR"}</BOLD></C>`]:[]),
  ];
  return lines.filter(Boolean).join("\n");
}

export async function selectAirPrintPrinter(): Promise<PrinterConnection> {
  const Print = await import("expo-print");
  const selected = await Print.selectPrinterAsync();
  return { kind: "airprint", name: selected.name || "AirPrint", url: selected.url, autoPrint: false, paperWidth: 32 };
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}

export function buildAirPrintTicket(order: Order, restaurantName: string, currency: string, tableName?: string, paperWidth: 32 | 48 = 32) {
  const rows = order.order_items.map(item => `<tr><td>${item.quantity} × ${escapeHtml(item.product_name)}${item.notes ? `<br><small>${escapeHtml(item.notes)}</small>` : ""}</td><td class="amount">${Number(item.subtotal).toFixed(2)}</td></tr>`).join("");
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><style>@page{size:${paperWidth === 32 ? 58 : 80}mm auto;margin:2mm}body{font-family:Arial,sans-serif;color:#111;width:${paperWidth === 32 ? 54 : 76}mm;max-width:100%;font-size:11px;margin:0;overflow-wrap:anywhere}h1{font-size:14px}h2{font-size:13px}table{width:100%;border-collapse:collapse}td{padding:4px 0;border-bottom:1px solid #ddd}.amount{text-align:right}small{white-space:pre-wrap}</style></head><body><img alt="yopido.shop" src="${yopidoLogoDataUri}" style="display:block;width:32mm;max-width:100%;height:auto;margin:0 auto 3mm"/><h1>${escapeHtml(restaurantName)}</h1><h2>${escapeHtml(order.order_number)}</h2><p>${escapeHtml(orderTypeLabel(order, tableName))}</p>${order.customer_name ? `<p>Cliente: ${escapeHtml(order.customer_name)}</p>` : ""}<table>${rows}</table><h2>Total ${escapeHtml(currency)} ${Number(order.total).toFixed(2)}</h2><p><b>${order.payment_method === "cash"?"EFECTIVO":escapeHtml((order.payment_method??"other").toUpperCase())} · ${order.payment_status === "paid" ? "PAGADO" : "PAGO PENDIENTE"}</b></p>${order.payment_method==="cash"&&order.payment_status!=="paid"?`<p><b>${order.order_type==="table"?"COBRAR AL CERRAR LA CUENTA":"COBRAR ANTES DE ENTREGAR"}</b></p>`:""}<p>${escapeHtml(order.notes || "")}</p></body></html>`;
}

export async function listUsbPrinters(): Promise<PrinterCandidate[]> {
  if(Platform.OS !== "android") throw new Error("USB directo requiere Android y un adaptador USB OTG compatible. En iOS utiliza Wi-Fi, BLE compatible o AirPrint.");
  const {USBPrinter}=await printerModule();await USBPrinter.init();
  return (await USBPrinter.getDeviceList()).map(device=>({kind:"usb" as const,name:device.device_name||"Impresora USB",vendorId:device.vendor_id,productId:device.product_id}));
}
export async function listBlePrinters(): Promise<PrinterCandidate[]> {
  if(!(await requestBluetoothPrinterPermission()))throw new Error("Autoriza Bluetooth para buscar impresoras.");
  return (await scanBlePrinters()).map(device=>({...device,kind:"ble" as const}));
}
export async function selectBlePrinter(candidate:Extract<PrinterCandidate,{kind:"ble"}>) {
  return {...candidate,...await resolveBlePrinter(candidate.id)};
}
async function sendTicket(connection:PrinterConnection,ticket:string) {
  const bytes=escPosBytes(ticket,connection.paperWidth,{cutPaper:connection.cutPaper??connection.paperWidth===48});
  if(connection.kind === "network")return writeNetworkTicket(connection.host,connection.port,bytes);
  if(connection.kind === "ble")return writeBleTicket(connection,bytes);
  if(connection.kind === "airprint")throw new Error("AirPrint requiere confirmar el diálogo del sistema.");
  let sending=false;
  try {
    const {BLEPrinter,USBPrinter}=await printerModule();
    if(connection.kind === "usb"){
      await USBPrinter.init();await USBPrinter.connectPrinter(connection.vendorId,connection.productId);sending=true;
      await USBPrinter.printRawData(bytes.toString("base64"));
    }else{
      if(!(await requestBluetoothPrinterPermission()))throw new Error("Bluetooth no autorizado.");
      await BLEPrinter.init();await BLEPrinter.connectPrinter(connection.address);sending=true;
      await BLEPrinter.printRawData(bytes.toString("base64"));
    }
  }catch(error){throw new PrintDeliveryError(printerErrorMessage(error),sending);}
}
export async function printOrderTicket(connection:PrinterConnection,order:Order,data:Pick<Snapshot,"restaurant"|"settings"|"tables">) {
  const tableName=data.tables.find(table=>table.id===order.table_id)?.name;
  if(connection.kind === "airprint"){
    const Print=await import("expo-print");await Print.printAsync({html:buildAirPrintTicket(order,data.restaurant.name,data.settings.currency,tableName,connection.paperWidth),printerUrl:connection.url});return;
  }
  await sendTicket(connection,buildOrderTicket(order,{currency:data.settings.currency,paperWidth:connection.paperWidth,restaurantName:data.restaurant.name,tableName}));
}
export async function printTestTicket(connection:PrinterConnection,restaurantName:string) {
  if(connection.kind === "airprint"){
    const Print=await import("expo-print");await Print.printAsync({html:`<html><body><img alt="yopido.shop" src="${yopidoLogoDataUri}" style="display:block;width:32mm;max-width:100%;height:auto;margin:0 auto 3mm"/><h1>${escapeHtml(restaurantName)}</h1><p>Prueba Yopido POS</p></body></html>`,printerUrl:connection.url});return;
  }
  await sendTicket(connection,`<C><BOLD>${plain(restaurantName).toUpperCase()}</BOLD></C>\n<C>PRUEBA DE IMPRESION</C>\nPapel ${connection.paperWidth===32?"58":"80"} mm\n${"-".repeat(connection.paperWidth)}\n1 x Producto de prueba\nNota: sin picante\nTOTAL Bs 0.00\n<C>Yopido POS</C>`);
}

export function printerErrorMessage(error: unknown) {
  const value = error instanceof Error ? error.message : String(error);
  if (/ERR_BT_DISABLED/i.test(value)) return "Activa Bluetooth e intenta nuevamente.";
  if (/ERR_BT_PERMISSION/i.test(value)) return "Autoriza Bluetooth en los ajustes del telefono.";
  if (/ERR_NOT_FOUND/i.test(value)) return "Vincula primero la impresora en los ajustes Bluetooth del telefono.";
  if (/ERR_CONNECT|timed out|failed to connect/i.test(value)) return "No se pudo conectar con la impresora. Revisa que este encendida y en la misma red.";
  return value || "No se pudo usar la impresora.";
}
