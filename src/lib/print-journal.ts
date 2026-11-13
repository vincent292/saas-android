import AsyncStorage from "@react-native-async-storage/async-storage";
import { randomUUID } from "expo-crypto";
export type PrintJournalEntry = { orderId:string;token:string;deviceId:string;phase:"claimed"|"sending"|"sent"|"failed"|"uncertain" };
const key=(id:string)=>`yopido:print-journal:${id}`;
export async function printerDeviceId(){const key="yopido:print-device";const old=await AsyncStorage.getItem(key);if(old&&/^[\da-f-]{36}$/i.test(old))return old;const id=randomUUID();await AsyncStorage.setItem(key,id);return id;}
export function parsePrintJournal(raw:string|null):PrintJournalEntry[]{
  if(!raw)return [];const value:unknown=JSON.parse(raw);
  if(!Array.isArray(value)||value.length>100||value.some(entry=>!entry||![entry.orderId,entry.token,entry.deviceId].every(v=>typeof v==="string"&&/^[\da-f-]{36}$/i.test(v))||!["claimed","sending","sent","failed","uncertain"].includes(entry.phase)))throw new Error("Revisa los tickets antes de reanudar la impresión: no pudimos leer el registro local.");
  return value;
}
export async function readPrintJournal(id:string){return parsePrintJournal(await AsyncStorage.getItem(key(id)));}
export async function writePrintJournal(id:string,entries:PrintJournalEntry[]){await AsyncStorage.setItem(key(id),JSON.stringify(entries));}
export function recoveryPrintResult(phase:PrintJournalEntry["phase"]){return phase==="sent"?"printed":phase==="claimed"||phase==="failed"?"failed":"uncertain";}
