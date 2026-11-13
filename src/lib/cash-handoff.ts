import { Alert, Platform } from "react-native";
import type { Order } from "./types";
export function cashHandoffState(order:Pick<Order,"order_type"|"payment_method"|"payment_status"|"table_account_open">) {
  if(order.payment_method!=="cash"||order.payment_status!=="pending")return "clear";
  return order.order_type==="table"&&order.table_account_open?"open-table":"collect";
}
export async function confirmCashHandoff(order:Order,onCollect?:()=>void):Promise<boolean>{
  const state=cashHandoffState(order);
  if(state==="clear")return true;
  if(state==="open-table"){
    const text="Esta mesa tiene efectivo pendiente. Puedes servir la comida y cobrar al cerrar la cuenta.";
    if(Platform.OS==="web")return window.confirm(text+" ¿Servir y mantener la cuenta abierta?");
    return new Promise(resolve=>Alert.alert("Cuenta abierta · Efectivo pendiente",text,[{text:"Volver",style:"cancel",onPress:()=>resolve(false)},{text:"Servir y mantener cuenta",onPress:()=>resolve(true)}],{cancelable:true,onDismiss:()=>resolve(false)}));
  }
  const text="Este pedido es en efectivo y todavía no está cobrado. Registra el cobro antes de marcarlo entregado.";
  if(Platform.OS==="web"){window.alert(text);onCollect?.();}
  else Alert.alert("Cobrar en efectivo",text,[{text:"Volver",style:"cancel"},{text:"Ir a cobrar",onPress:onCollect}]);
  return false;
}
