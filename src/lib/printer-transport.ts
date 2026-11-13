import { Buffer } from "buffer";
import { yopidoLogo } from "./printer-logo";
import { Platform } from "react-native";
import type { BleManager } from "react-native-ble-plx";
import { PrintDeliveryError, wrapTicketText } from "./print-policy";

let ble: BleManager | null = null;
export async function bluetoothManager() {
  if (Platform.OS === "web") throw new Error("Bluetooth se configura desde la app instalada.");
  if (!ble) { const { BleManager } = await import("react-native-ble-plx"); ble = new BleManager(); }
  return ble;
}
async function readyBluetooth() {
  const manager = await bluetoothManager();
  if (await manager.state() === "PoweredOn") return manager;
  await new Promise<void>((resolve,reject) => {
    const timer=setTimeout(()=>{subscription.remove();reject(new Error("Activa Bluetooth y autoriza el acceso en los ajustes."));},6000);
    const subscription=manager.onStateChange(state=>{if(state==="PoweredOn"){clearTimeout(timer);subscription.remove();resolve();}},false);
  });return manager;
}
export async function scanBlePrinters() {
  const manager=await readyBluetooth();
  return new Promise<Array<{id:string;name:string}>>((resolve,reject)=>{
    const devices=new Map<string,{id:string;name:string}>();let done=false;
    const finish=(error?:Error)=>{if(done)return;done=true;clearTimeout(timer);void manager.stopDeviceScan();if(error)reject(error);else resolve([...devices.values()]);};
    const timer=setTimeout(()=>finish(),6500);
    void manager.startDeviceScan(null,{allowDuplicates:false},(error,device)=>{if(error){finish(new Error(error.message));return;}const name=device?.name||device?.localName;if(device&&name)devices.set(device.id,{id:device.id,name});}).catch(error=>finish(error));
  });
}
type BleWriteChannel = {serviceUUID:string;uuid:string;isWritableWithResponse:boolean;isWritableWithoutResponse:boolean};
function bluetoothUuid(value:string) {
  const id=value.trim().replace(/^\{|\}$/g, "").toLowerCase();
  return /^[0-9a-f]{4}$/.test(id)?`0000${id}-0000-1000-8000-00805f9b34fb`:/^[0-9a-f]{8}$/.test(id)?`${id}-0000-1000-8000-00805f9b34fb`:id;
}
// A printer can expose several serial bridges together. Match exact service/data
// pairs in a stable order; never choose its configuration/firmware channel.
// 18F0/2AF1 was observed directly on the KP-1025 alongside FF00 and ISSC bridges.
const receiptChannels = [
  ["18f0","2af1"],
  ["e7810a71-73ae-499d-8c15-faa9aef0c3f2","bef8d6c9-9c21-4c9e-b632-bd58c1009f9f"],
  ["49535343-fe7d-4ae5-8fa9-9fafd205e455","49535343-8841-43f4-a8d4-ecbe34729bb3"],
  ["ff00","ff02"],
  ["fff0","fff2"],
  ["ffe0","ffe1"],
].map(([service,characteristic])=>[bluetoothUuid(service),bluetoothUuid(characteristic)]);
export function selectBlePrintChannel<T extends BleWriteChannel>(channels:readonly T[]):T|null {
  const writable=channels.filter(channel=>channel.isWritableWithResponse||channel.isWritableWithoutResponse);
  for(const [service,characteristic] of receiptChannels){
    const match=writable.find(channel=>bluetoothUuid(channel.serviceUUID)===service&&bluetoothUuid(channel.uuid)===characteristic);
    if(match)return match;
  }
  return writable.length===1?writable[0]:null;
}
export async function resolveBlePrinter(id:string) {
  const manager=await readyBluetooth();const device=await manager.connectToDevice(id,{timeout:10000});
  try{
    await device.discoverAllServicesAndCharacteristics();
    const writable=[];
    for(const service of await device.services())for(const characteristic of await service.characteristics())if(characteristic.isWritableWithResponse||characteristic.isWritableWithoutResponse)writable.push(characteristic);
    const chosen=selectBlePrintChannel(writable);
    if(!chosen)throw new Error(writable.length ? "La impresora tiene varios canales Bluetooth sin identificar. Necesitamos revisar sus servicios para seleccionar el de impresión." : "La impresora no ofrece un canal BLE de escritura. Revisa que esté disponible y que ninguna otra app la esté usando.");
    return {serviceUUID:chosen.serviceUUID,characteristicUUID:chosen.uuid,withResponse:chosen.isWritableWithResponse};
  }finally{await manager.cancelDeviceConnection(id).catch(()=>{});}
}
export function escPosBytes(ticket:string,paperWidth:32|48,options:{cutPaper?:boolean}={}) {
  const parts:Uint8Array[]=[Uint8Array.from([27,64,27,77,0])];
  const canvasBytes=paperWidth===32?48:72,logoBytes=Math.ceil(yopidoLogo.width/8);
  const ink=Buffer.from(yopidoLogo.data,"base64"),raster=Buffer.alloc(canvasBytes*yopidoLogo.height);
  for(let row=0;row<yopidoLogo.height;row++)ink.copy(raster,row*canvasBytes+Math.floor((canvasBytes-logoBytes)/2),row*logoBytes,(row+1)*logoBytes);
  parts.push(Uint8Array.from([29,118,48,0,canvasBytes,0,yopidoLogo.height&255,yopidoLogo.height>>8]),raster);
  for(const original of ticket.trimEnd().split("\n")){
    const align=original.startsWith("<C>")?1:original.startsWith("<R>")?2:0;
    const bold=original.includes("<BOLD>")?1:0;
    const text=original.replace(/<\/?(?:C|R|BOLD)>/g,"");
    parts.push(Uint8Array.from([27,97,align,27,69,bold]));
    parts.push(Buffer.from(wrapTicketText(text,paperWidth).join("\n")+"\n","ascii"));
  }
  parts.push(Uint8Array.from([27,97,0,27,69,0,10]));
  if(options.cutPaper)parts.push(Uint8Array.from([29,86,66,0]));
  return Buffer.concat(parts.map(part=>Buffer.from(part)));
}
export async function writeNetworkTicket(host:string,port:number,bytes:Uint8Array) {
  const {default:TcpSocket}=await import("react-native-tcp-socket").catch(error=>{throw new PrintDeliveryError(String(error),false);});
  await new Promise<void>((resolve,reject)=>{
    let sent=false,done=false;
    const finish=(error?:Error)=>{if(done)return;done=true;clearTimeout(timer);socket.destroy();if(error)reject(new PrintDeliveryError(error.message,sent));else resolve();};
    const socket=TcpSocket.createConnection({host,port},()=>{try{sent=true;socket.write(bytes,undefined,error=>finish(error));}catch(error){finish(error instanceof Error?error:new Error(String(error)));}});
    const timer=setTimeout(()=>finish(new Error("La impresora no respondió. Revisa que esté encendida y en la misma red.")),12000);
    socket.on("error",error=>finish(error));
    socket.on("close",()=>{if(!done)finish(new Error("Se cerró la conexión con la impresora."));});
  });
}
export async function writeBleTicket(connection:{id:string;serviceUUID:string;characteristicUUID:string;withResponse:boolean},bytes:Uint8Array) {
  let sent=false;let manager:BleManager|null=null;
  try{
    manager=await readyBluetooth();
    const device=await manager.connectToDevice(connection.id,{timeout:10000});await device.discoverAllServicesAndCharacteristics();
    for(let from=0;from<bytes.length;from+=20){
      const chunk=Buffer.from(bytes.slice(from,from+20)).toString("base64");sent=true;
      if(connection.withResponse)await device.writeCharacteristicWithResponseForService(connection.serviceUUID,connection.characteristicUUID,chunk);
      else{await device.writeCharacteristicWithoutResponseForService(connection.serviceUUID,connection.characteristicUUID,chunk);await new Promise(resolve=>setTimeout(resolve,20));}
    }
  }catch(error){throw new PrintDeliveryError(error instanceof Error?error.message:String(error),sent);}
  finally{await manager?.cancelDeviceConnection(connection.id).catch(()=>{});}
}
