import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, Platform } from "react-native";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { randomUUID } from "expo-crypto";
import type { Order, Snapshot } from "@/lib/types";
import { api, ApiError } from "@/lib/api";
import { printStationState, startPrintStation, stopPrintStation, subscribePrintStation } from "@/lib/print-station";
import { canPrintAutomatically, isPrintableOrder, PrintDeliveryError } from "@/lib/print-policy";
import { printerDeviceId, readPrintJournal, writePrintJournal, recoveryPrintResult, type PrintJournalEntry } from "@/lib/print-journal";
import { printOrderTicket, printTestTicket, printerErrorMessage, readPrinterConnection, savePrinterConnection, type PrinterConnection } from "@/lib/pos-printer";
const path="/api/mobile/pos/print";
export function usePosPrinter(restaurantId:string,snapshot?:Snapshot|null,enabled=false,onRefresh?:()=>Promise<void>) {
  const [connection,setConnectionState]=useState<PrinterConnection|null>(null),[loading,setLoading]=useState(true),[printing,setPrinting]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState("");
  const active=useRef(true);
  const [station,setStation]=useState(printStationState);
  const delayedTest=useRef<{at:number;name:string}|null>(null);
  useEffect(()=>subscribePrintStation(setStation),[]);
  const queue=useRef(Promise.resolve<boolean|void>(undefined)),pending=useRef(0),device=useRef(""),seen=useRef(new Set<string>()),draining=useRef(false);
  const trigger=useRef<()=>void>(()=>{});
  const latest=useRef({snapshot,enabled,onRefresh});latest.current={snapshot,enabled,onRefresh};
  useEffect(()=>{let mounted=true;active.current=true;device.current="";seen.current.clear();setLoading(true);
    void Promise.all([readPrinterConnection(restaurantId),printerDeviceId()]).then(([saved,id])=>{if(mounted){setConnectionState(saved);device.current=id;}}).catch(()=>{if(mounted)setError("No pudimos leer la configuración de impresión. Revisa la conexión antes de imprimir.");}).finally(()=>{if(mounted)setLoading(false);});
    return ()=>{mounted=false;active.current=false;};
  },[restaurantId]);
  const setConnection=useCallback(async(next:PrinterConnection|null)=>{
    const saved=next?{...next,...(next.autoPrint?{autoPrintSince:next.autoPrintSince||new Date().toISOString()}:{})}:null;
    await savePrinterConnection(restaurantId,saved);setConnectionState(saved);setError("");setMessage(saved?`Impresora ${saved.name} guardada.`:"Impresora desconectada del POS.");
  },[restaurantId]);
  const run=useCallback(async(work:()=>Promise<boolean|void>,success:string)=>{
    pending.current++;setPrinting(true);setError("");setMessage("");
    const operation=queue.current.then(work,work);queue.current=operation.catch(()=>undefined);
    try{const result=await operation;if(result===false)return false;setMessage(success);return true;}
    catch(cause){setError(printerErrorMessage(cause));return false;}
    finally{pending.current--;setPrinting(pending.current>0);}
  },[]);
  const print=useCallback(async(order:Order,data:Pick<Snapshot,"restaurant"|"settings"|"tables">,automatic=false,valid:()=>boolean=()=>true)=>{
    if(!connection){if(!automatic)setError("Selecciona una impresora primero.");return false;}
    if(automatic&&!canPrintAutomatically(connection))return false;
    if(!isPrintableOrder(order,automatic,connection.autoPrintSince)){if(!automatic)setError("Aprueba el pedido primero. Los QR requieren pago confirmado antes de imprimir.");return false;}
    if(automatic&&seen.current.has(order.id))return false;
    if(!device.current){if(!automatic)setError("Espera a que se cargue la configuración de impresión.");return false;}
    if(!automatic && (order.printed_at || order.pos_print_state === "uncertain" || order.pos_print_state === "printing")) {
      const confirmed=Platform.OS === "web" ? window.confirm("Revisa si el ticket ya salió. ¿Quieres reimprimirlo?") : await new Promise<boolean>(resolve=>Alert.alert("Reimprimir ticket","Revisa el papel: esta impresión pudo salir. ¿Quieres enviar otra copia?",[{text:"Volver",style:"cancel",onPress:()=>resolve(false)},{text:"Reimprimir",onPress:()=>resolve(true)}],{cancelable:true,onDismiss:()=>resolve(false)}));
      if(!confirmed)return false;
    }
    return run(async()=>{
      if(!active.current || !valid() || (automatic&&!latest.current.enabled) || latest.current.snapshot?.restaurant.id !== restaurantId)return false;
      // Reconcile durable acknowledgements before creating any new physical write.
      let journal=await readPrintJournal(restaurantId);
      for(const entry of [...journal]){
        const result=recoveryPrintResult(entry.phase);
        const ack=await api<{completed:boolean}>("",{restaurantId,orderId:entry.orderId,deviceId:entry.deviceId,token:entry.token,action:"finish",result},null,path);
        if(!ack.completed&&result==="printed")throw new Error("El estado de una impresión cambió. Revisa el ticket antes de reimprimir.");
        if(result==="printed")seen.current.add(entry.orderId);
        journal=journal.filter(row=>row.token!==entry.token);await writePrintJournal(restaurantId,journal);
      }
      if(automatic&&seen.current.has(order.id))return false;
      if(!valid())return false;
      const token=randomUUID(),claim=await api<{claimed:boolean;reason?:string}>("",{restaurantId,orderId:order.id,deviceId:device.current,token,action:"claim",since:automatic?connection.autoPrintSince:undefined,reprint:!automatic},null,path);
      if(!claim.claimed){
        if(claim.reason==="already-printed")seen.current.add(order.id);
        if(claim.reason==="uncertain")throw new Error(`La impresión de ${order.order_number} pudo salir. Revisa el papel antes de reimprimir manualmente.`);
        if(claim.reason==="desktop-station")throw new Error("La impresión automática está asignada al conector de escritorio. Desvincúlalo en la web para utilizar este POS como estación.");
        if(!automatic)throw new Error("El pedido aún no está aprobado o tiene otra impresión en curso.");
        return false;
      }
      const entry:PrintJournalEntry={orderId:order.id,token,deviceId:device.current,phase:"claimed"};let sending=false;
      try{
        journal.push(entry);await writePrintJournal(restaurantId,journal);
        if(!valid())throw new PrintDeliveryError("Estación pausada.",false);
        entry.phase="sending";await writePrintJournal(restaurantId,journal);if(!valid())throw new PrintDeliveryError("Estación pausada.",false);sending=true;
        await printOrderTicket(connection,order,data);
        entry.phase="sent";await writePrintJournal(restaurantId,journal);
      }catch(cause){
        const uncertain=cause instanceof PrintDeliveryError?cause.mayHavePrinted:sending;
        entry.phase=uncertain?"uncertain":"failed";
        await writePrintJournal(restaurantId,journal).catch(()=>{});
        const ack=await api<{completed:boolean}>("",{restaurantId,orderId:order.id,deviceId:device.current,token,action:"finish",result:uncertain?"uncertain":"failed"},null,path).catch(()=>null);
        if(ack?.completed){journal=journal.filter(row=>row.token!==token);await writePrintJournal(restaurantId,journal);}
        if(uncertain)throw new Error(`Revisa el ticket ${order.order_number}: pudo imprimirse. No lo enviaremos otra vez automáticamente.`);
        throw cause;
      }
      // If this response is lost, the 'sent' journal is acknowledged on reconnect;
      // the ticket itself is never blindly resent.
      const ack=await api<{completed:boolean}>("",{restaurantId,orderId:order.id,deviceId:device.current,token,action:"finish",result:"printed"},null,path);
      if(!ack.completed)throw new Error("El ticket se envió; su registro necesita revisión. No reimprimas sin revisar el papel.");
      seen.current.add(order.id);journal=journal.filter(row=>row.token!==token);await writePrintJournal(restaurantId,journal);return true;
    },automatic?`${order.order_number} enviado a la impresora automáticamente.`:"Ticket enviado a la impresora.");
  },[connection,restaurantId,run]);
  useEffect(()=>{
    if(loading||!enabled||!canPrintAutomatically(connection)||Platform.OS==="web")return;
    if(Platform.OS==="android"){
      let cancelled=false,nextPoll=0;
      const valid=()=>!cancelled&&active.current&&latest.current.enabled;
      const work=async(current:()=>boolean)=>{
        if(!current())return;
        const pendingTest=delayedTest.current;
        if(pendingTest&&pendingTest.at<=Date.now()){
          delayedTest.current=null;
          await run(async()=>{if(!current())return false;await printTestTicket(connection!,pendingTest.name);},"Prueba con pantalla apagada enviada a la impresora.");
        }
        if(Date.now()<nextPoll||!current())return;
        nextPoll=Date.now()+5000;
        const fresh=await api<Snapshot>(`?restaurantId=${encodeURIComponent(restaurantId)}&catalog=0`);
        if(!current())return;
        if(fresh.restaurant.id!==restaurantId||!fresh.restaurant.canManage)throw new ApiError("La estación requiere acceso de caja o administrador.",403);
        for(const order of fresh.orders.filter(order=>isPrintableOrder(order,true,connection?.autoPrintSince)&&!seen.current.has(order.id)).sort((a,b)=>a.created_at.localeCompare(b.created_at)).slice(0,5)){
          if(!current())break;
          await print(order,fresh,true,current);
        }
      };
      const start=()=>{if(AppState.currentState==="active"&&valid())void startPrintStation(restaurantId,work,valid).catch(cause=>{if(!cancelled)setError(printerErrorMessage(cause));});};
      start();const app=AppState.addEventListener("change",state=>{if(state==="active")start();});
      return()=>{cancelled=true;delayedTest.current=null;app.remove();void stopPrintStation(restaurantId).catch(()=>{});};
    }
    const tag=`yopido-print-${restaurantId}`;void activateKeepAwakeAsync(tag).catch(()=>{});
    const drain=async()=>{
      if(draining.current||AppState.currentState!=="active")return;
      const current=latest.current;if(!current.snapshot||!current.enabled)return;
      draining.current=true;
      try{
        for(const order of current.snapshot.orders.filter(order=>isPrintableOrder(order,true,connection?.autoPrintSince)&&!seen.current.has(order.id)).sort((a,b)=>a.created_at.localeCompare(b.created_at)).slice(0,5)){if(!active.current || latest.current.snapshot?.restaurant.id!==restaurantId)break;await print(order,current.snapshot,true);}

      }finally{draining.current=false;}
    };
    trigger.current=()=>void drain();
    const tick=async()=>{await latest.current.onRefresh?.();void drain();};
    const first=setTimeout(()=>void drain(),200),timer=setInterval(()=>void tick(),10000);
    const app=AppState.addEventListener("change",state=>{if(state==="active")void tick();});
    return()=>{trigger.current=()=>{};clearTimeout(first);clearInterval(timer);app.remove();void deactivateKeepAwake(tag).catch(()=>{});};
  },[connection,enabled,loading,print,restaurantId,run]);
  useEffect(()=>{trigger.current();},[snapshot]);
  const test=useCallback(async(restaurantName:string)=>{if(!connection){setError("Selecciona una impresora primero.");return false;}return run(()=>printTestTicket(connection,restaurantName),"Prueba enviada a la impresora.");},[connection,run]);
  const testWithScreenOff=useCallback((restaurantName:string)=>{
    if(Platform.OS!=="android"||!connection?.autoPrint||!station.running||station.owner!==restaurantId){setError("Activa la estación Android antes de hacer esta prueba.");return;}
    delayedTest.current={at:Date.now()+8000,name:restaurantName};setMessage("Bloquea el teléfono ahora. En unos 8 segundos enviaremos un ticket de prueba.");setError("");
  },[connection,station,restaurantId]);
  return {connection,error,loading,message,print,printing,setConnection,setError,setMessage,test,testWithScreenOff,stationActive:station.owner===restaurantId&&station.running,stationDetail:station.owner===restaurantId?station.detail:""};
}
