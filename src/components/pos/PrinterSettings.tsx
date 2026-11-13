import { useState } from "react";
import { Linking, Platform, Switch, View } from "react-native";
import { Bluetooth, Cable, Network, Printer } from "lucide-react-native";
import type { usePosPrinter } from "@/hooks/use-pos-printer";
import { selectAirPrintPrinter, listBlePrinters, selectBlePrinter, listUsbPrinters, listBluetoothPrinters, printerErrorMessage, validPrinterHost, type PrinterCandidate, type PrinterConnection } from "@/lib/pos-printer";
import { Button, c, Field, Label, Notice, s, Sheet } from "./ui";
export function PrinterSettings({manager,onClose,restaurantName}:{manager:ReturnType<typeof usePosPrinter>;onClose:()=>void;restaurantName:string}) {
  const [devices,setDevices]=useState<PrinterCandidate[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const [host,setHost]=useState(manager.connection?.kind==="network"?manager.connection.host:""),[port,setPort]=useState(manager.connection?.kind==="network"?String(manager.connection.port):"9100");
  const paperWidth=manager.connection?.paperWidth??32;
  async function scan(kind:"bluetooth"|"ble"|"usb") {
    setBusy(true);setError("");setDevices([]);
    try{setDevices(await (kind==="ble"?listBlePrinters():kind==="usb"?listUsbPrinters():listBluetoothPrinters()));}
    catch(cause){setError(printerErrorMessage(cause));}finally{setBusy(false);}
  }
  async function select(candidate:PrinterCandidate){
    setBusy(true);setError("");
    try{const selected=candidate.kind==="ble"?await selectBlePrinter(candidate):candidate;
      await manager.setConnection({...selected,paperWidth,autoPrint:true,autoPrintSince:new Date().toISOString()} as PrinterConnection);
    }catch(cause){setError(printerErrorMessage(cause));}finally{setBusy(false);}
  }
  async function update(value:Partial<Pick<PrinterConnection,"autoPrint"|"paperWidth"|"cutPaper">>){
    if(!manager.connection)return;
    await manager.setConnection({...manager.connection,...value,...(value.autoPrint===true&&!manager.connection.autoPrint?{autoPrintSince:new Date().toISOString()}: {})});
  }
  return <Sheet title="Impresora de pedidos" onClose={onClose}>
    <Notice message={Platform.OS==="android"?"QR: imprime después del pago confirmado, sin otra aprobación. Efectivo: imprime después de aprobar. La estación Android puede imprimir con la pantalla apagada.":"QR: imprime al confirmar el pago. Efectivo: imprime después de aprobar el pedido. En iPhone mantén el POS abierto; una estación Android puede encargarse de imprimir."} />
    {manager.connection?<View style={{gap:12,padding:14,borderRadius:14,backgroundColor:"#EDF7F1"}}>
      <Label>Seleccionada: {manager.connection.name}</Label>
      <Label muted>{manager.connection.kind==="network"?`Wi-Fi · ${manager.connection.host}:${manager.connection.port}`:manager.connection.kind==="airprint"?"AirPrint · Confirmación manual de iOS":manager.connection.kind==="usb"?"USB · Android":manager.connection.kind==="ble"?"Bluetooth BLE":"Bluetooth vinculado · Android"}</Label>
      {manager.connection.kind!=="airprint"?<View style={s.between}><View style={{flex:1}}><Label>Imprimir pedidos automáticamente</Label><Label muted>{Platform.OS==="android"?"Se mantiene activa con la pantalla apagada y muestra una notificación.":"Este dispositivo será una estación de impresión."}</Label></View><Switch accessibilityLabel="Impresion automatica" value={manager.connection.autoPrint} onValueChange={value=>void update({autoPrint:value})} trackColor={{false:c.line,true:c.lime}} thumbColor={c.white}/></View>:<Notice message="AirPrint abre el diálogo de iOS y requiere confirmación. Para enviar directamente utiliza Wi-Fi ESC/POS o Bluetooth BLE compatible." />}
      <View style={{flexDirection:"row",gap:8}}><View style={{flex:1}}><Button title="Papel 58 mm" secondary={paperWidth!==32} onPress={()=>void update({paperWidth:32})}/></View><View style={{flex:1}}><Button title="Papel 80 mm" secondary={paperWidth!==48} onPress={()=>void update({paperWidth:48})}/></View></View>
      {manager.connection.kind!=="airprint"?<View style={s.between}><View style={{flex:1}}><Label>Corte automático</Label><Label muted>Actívalo únicamente si tu impresora tiene cortador.</Label></View><Switch accessibilityLabel="Corte automatico" value={manager.connection.cutPaper??paperWidth===48} onValueChange={value=>void update({cutPaper:value})}/></View>:null}
      <Button title="Imprimir prueba" icon={Printer} busy={manager.printing} onPress={()=>void manager.test(restaurantName)}/>
      {Platform.OS==="android"&&manager.connection.autoPrint?<>
        <Notice message={manager.stationDetail||"Iniciando estación de impresión…"}/>
        <Button title="Probar con pantalla apagada" secondary disabled={!manager.stationActive||manager.printing} onPress={()=>manager.testWithScreenOff(restaurantName)}/>
        <Label muted>En Huawei permite la ejecución en segundo plano en los ajustes de batería. Después de reiniciar el teléfono, abre el POS para activar de nuevo la estación.</Label>
        <Button title="Abrir ajustes del teléfono" secondary onPress={()=>void Linking.openSettings()}/>
      </>:null}
      <Button title="Quitar impresora" secondary onPress={()=>void manager.setConnection(null)}/>
    </View>:<Notice message="Selecciona una conexión y envía una prueba antes de activar la atención al público. Por defecto usamos papel de 58 mm."/>}
    <View style={{gap:10,paddingVertical:10}}><Label>Wi-Fi / red local · Android e iOS</Label><Label muted>Para impresoras térmicas ESC/POS con conexión de red. Utiliza su IP y el puerto indicado por el fabricante (habitualmente 9100).</Label>
      <Field label="IP de la impresora" keyboardType="numbers-and-punctuation" value={host} onChangeText={setHost}/><Field label="Puerto" keyboardType="number-pad" value={port} onChangeText={setPort}/>
      <Button title="Guardar impresora de red" icon={Network} disabled={busy} onPress={()=>{const value=Number(port);if(!validPrinterHost(host)||!Number.isInteger(value)||value<1||value>65535){setError("Ingresa una IP y un puerto válidos.");return;}void select({kind:"network",name:`Impresora ${host.trim()}`,host:host.trim(),port:value});}}/>
    </View>
    <View style={{gap:10}}><Label>Bluetooth BLE · Android e iOS</Label><Label muted>La impresora debe admitir BLE y comandos ESC/POS. Bluetooth clásico de Android no equivale a BLE compatible con iPhone.</Label><Button title="Buscar impresoras BLE" icon={Bluetooth} secondary busy={busy} onPress={()=>void scan("ble")}/></View>
    {Platform.OS==="android"?<><Label>Bluetooth vinculado</Label><Label muted>Primero vincula la impresora en los ajustes Bluetooth de Android.</Label><Button title="Buscar vinculadas" icon={Bluetooth} secondary disabled={busy} onPress={()=>void scan("bluetooth")}/><Label>USB / OTG</Label><Label muted>Conecta el cable OTG y autoriza el dispositivo USB cuando Android lo solicite.</Label><Button title="Buscar impresoras USB" icon={Cable} secondary disabled={busy} onPress={()=>void scan("usb")}/></>:null}
    {devices.map((device,index)=><Button key={index} title={`${device.name} · ${device.kind==="usb"?"USB":device.kind==="ble"?"BLE":"Bluetooth"}`} secondary disabled={busy} onPress={()=>void select(device)}/>)}
    {Platform.OS==="ios"?<><Notice message="USB genérico y Bluetooth clásico dependen del soporte del fabricante en iOS. Si tu modelo no ofrece BLE o red compatible, utiliza su controlador oficial o AirPrint."/><Button title="Seleccionar AirPrint (manual)" secondary onPress={()=>{void selectAirPrintPrinter().then(value=>manager.setConnection(value)).catch(cause=>setError(printerErrorMessage(cause)));}}/></>:null}
    {Platform.OS==="web"?<Notice message="Las conexiones físicas se prueban desde la app instalada en Android o iOS."/>:null}
    <Notice error message={error||manager.error}/><Notice message={manager.message}/>
  </Sheet>;
}
