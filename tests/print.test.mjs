import test from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {readFileSync} from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
const require=createRequire(import.meta.url);
function load(name,mocks={}){const exports={};vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/'+name,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,{exports,require:name=>name in mocks?mocks[name]:name.startsWith("./")?load(name.slice(2)+".ts",mocks):require(name),setTimeout,clearTimeout,console,Date});return exports;}
const policy=load('print-policy.ts');
const order=(patch={})=>({id:'11111111-1111-4111-8111-111111111111',order_type:'delivery',status:'pending',payment_method:'cash',payment_status:'pending',created_at:'2026-11-10T12:00:00Z',order_items:[{id:'line',quantity:2,product_name:'Pizza',subtotal:15,notes:''}],...patch});
test('QR printing requires bank receipt plus operational activation, cash printing requires approval',()=>{
 for(const patch of [{},{status:'cancelled'},{status:'pending',payment_method:'qr',payment_status:'paid'},{status:'accepted',payment_method:'qr'},{status:'accepted',payment_status:'refunded'},{status:'delivered',payment_status:'paid'},{status:'accepted',printed_at:'2026-11-10'}])assert.equal(policy.isPrintableOrder(order(patch)),false);
 assert.equal(policy.isPrintableOrder(order({status:'accepted'})),true);
 assert.equal(policy.isPrintableOrder(order({status:'accepted',payment_method:'qr',payment_status:'paid'})),true);
 assert.equal(policy.isPrintableOrder(order({status:'accepted'}),true,'2026-11-10T13:00:00Z'),false);
 assert.equal(policy.isPrintableOrder(order({status:'accepted',accepted_at:'2026-11-10T14:00:00Z'}),true,'2026-11-10T13:00:00Z'),true);
 assert.equal(policy.canPrintAutomatically({kind:'airprint',autoPrint:true}),false);
 for(const kind of ['network','usb','bluetooth','ble'])assert.equal(policy.canPrintAutomatically({kind,autoPrint:true}),true);
});
test('58 mm wraps long names and rejects user-controlled printer markup and control bytes',()=>{
 const lines=policy.wrapTicketText('Café <BOLD>extra</BOLD> '+ 'producto '.repeat(12)+'\u001b@',32);
 assert(lines.every(line=>line.length<=32));assert(!lines.join('').includes('<'));assert(!lines.join('').includes('\u001b'));assert(lines.join(' ').includes('Cafe'));
 const printer=load('pos-printer.ts',{'@react-native-async-storage/async-storage':{},'react-native':{Platform:{OS:'android'},PermissionsAndroid:{}},'./print-policy':policy,'./printer-transport':{}});
 const ticket=printer.buildOrderTicket(order({order_number:'QA',total:15,status:'accepted',notes:'<CUT> sin picante',order_items:[{product_name:'Pizza '.repeat(20),quantity:2,subtotal:15,notes:'Extra '.repeat(15)}]}),{restaurantName:'Restaurante',currency:'BOB',paperWidth:32});
 assert(!ticket.includes('<CUT>'));assert(ticket.split('\n').map(line=>line.replace(/<\/?(?:C|R|BOLD)>/g,'')).every(line=>line.length<=32));
 const html=printer.buildAirPrintTicket(order({order_number:'QA',total:15,notes:'',customer_name:'Cliente'}),'Restaurante','BOB',undefined,32);assert(html.includes('58mm'));assert(html.includes('54mm'));
});
test('local journal preserves sent acknowledgements and never treats interrupted sending as safe to resend',async()=>{
 const values=new Map();let fail=false;
 const storage={getItem:async key=>values.get(key)??null,setItem:async(key,value)=>{if(fail)throw Error('storage failed');values.set(key,value);}};
 const journal=load('print-journal.ts',{'@react-native-async-storage/async-storage':storage,'expo-crypto':{randomUUID:()=> '22222222-2222-4222-8222-222222222222'}});
 const entry={orderId:'11111111-1111-4111-8111-111111111111',deviceId:await journal.printerDeviceId(),token:'33333333-3333-4333-8333-333333333333',phase:'sent'};
 await journal.writePrintJournal('rest',[entry]);assert.equal((await journal.readPrintJournal('rest'))[0].phase,'sent');assert.equal(journal.recoveryPrintResult('sent'),'printed');assert.equal(journal.recoveryPrintResult('sending'),'uncertain');assert.equal(journal.recoveryPrintResult('claimed'),'failed');
 assert.throws(()=>journal.parsePrintJournal('{bad'));assert.throws(()=>journal.parsePrintJournal('[{"phase":"sent"}]'));
 fail=true;await assert.rejects(journal.writePrintJournal('rest',[entry]),/storage failed/);
});
test('network ticket output is ESC/POS bytes and BLE writes small acknowledged chunks',async()=>{
 const writes=[];let disconnected=false;
 const device={discoverAllServicesAndCharacteristics:async()=>{},writeCharacteristicWithResponseForService:async(_s,_c,data)=>writes.push(Buffer.from(data,'base64')),writeCharacteristicWithoutResponseForService:async()=>assert.fail('expected acknowledged writes')};
 class Manager{async state(){return 'PoweredOn';}async connectToDevice(){return device;}async cancelDeviceConnection(){disconnected=true;}}
 const transport=load('printer-transport.ts',{'react-native':{Platform:{OS:'ios'}},'./print-policy':policy,'react-native-ble-plx':{BleManager:Manager}});
 const bytes=transport.escPosBytes('<C><BOLD>PRUEBA</BOLD></C>\n'+'Producto '.repeat(12),32);assert.equal(bytes[0],27);assert.equal(bytes[1],64);assert(!Buffer.from(bytes).toString().includes('<BOLD>'));
 await transport.writeBleTicket({id:'printer',serviceUUID:'service',characteristicUUID:'char',withResponse:true},bytes);assert(writes.length>1);assert(writes.every(chunk=>chunk.length<=20));assert.equal(disconnected,true);assert.equal(Buffer.concat(writes).toString('base64'),Buffer.from(bytes).toString('base64'));
});

test('network failures distinguish an unreachable printer from an uncertain partial write',async()=>{
 for(const mode of ['connect-failure','write-failure','success']){
  let bytesWritten=null;
  const socket={handlers:{},destroy(){},on(event,fn){this.handlers[event]=fn;return this;},write(bytes,_encoding,cb){bytesWritten=bytes;setTimeout(()=>cb(mode==='write-failure'?new Error('write interrupted'):undefined),0);return true;}};
  const tcp={createConnection(_options,ready){setTimeout(()=>mode==='connect-failure'?socket.handlers.error(new Error('offline')):ready(),0);return socket;}};
  const transport=load('printer-transport.ts',{'react-native':{Platform:{OS:'android'}},'./print-policy':policy,'react-native-tcp-socket':tcp});
  const data=new Uint8Array([27,64,65,10]);
  if(mode==='success'){await transport.writeNetworkTicket('192.168.1.55',9100,data);assert.equal(Buffer.from(bytesWritten).toString('base64'),Buffer.from(data).toString('base64'));}
  else await assert.rejects(transport.writeNetworkTicket('192.168.1.55',9100,data),error=>error.mayHavePrinted===(mode==='write-failure'));
 }
});

const kp1025=JSON.parse(readFileSync(new URL('./fixtures/kp-1025-ble.json',import.meta.url),'utf8'));
const channels=kp1025.channels.map(channel=>({...channel,uuid:channel.characteristicUUID,isWritableWithResponse:channel.write,isWritableWithoutResponse:channel.writeWithoutResponse}));
function bleTransport(platform,device){
 class Manager{async state(){return 'PoweredOn';}async connectToDevice(){return device;}async cancelDeviceConnection(){device.disconnected=true;}}
 return load('printer-transport.ts',{'react-native':{Platform:{OS:platform}},'./print-policy':policy,'react-native-ble-plx':{BleManager:Manager}});
}
for(const platform of ['ios','android'])test(`KP-1025 uses its receipt data channel among multiple writable BLE services on ${platform}`,async()=>{
 const device={disconnected:false,discoverAllServicesAndCharacteristics:async()=>{},services:async()=>[...new Set(channels.map(c=>c.serviceUUID))].reverse().map(service=>({characteristics:async()=>channels.filter(c=>c.serviceUUID===service).reverse()}))};
 const transport=bleTransport(platform,device);
 const selected=await transport.resolveBlePrinter('KP-1025');
 assert.equal(selected.serviceUUID,'18F0');assert.equal(selected.characteristicUUID,'2AF1');assert.equal(selected.withResponse,true);assert.equal(device.disconnected,true);
 // The same GATT topology with expanded lowercase UUIDs must resolve identically.
 const full=id=>(id.length===4?`0000${id}-0000-1000-8000-00805f9b34fb`:id).toLowerCase();
 const expanded=channels.map(c=>({...c,serviceUUID:full(c.serviceUUID),uuid:full(c.uuid)}));
 const match=transport.selectBlePrintChannel(expanded.reverse());assert.equal(match.uuid,full('2AF1'));
});
test('BLE selection matches exact service/data pairs and does not guess between unknown writable channels',async()=>{
 const transport=bleTransport('ios',{});
 const channel=(service,uuid,write=true)=>({serviceUUID:service,uuid,isWritableWithResponse:write,isWritableWithoutResponse:false});
 assert.equal(transport.selectBlePrintChannel([channel('FEE7','FEC7'),channel('49535343-FE7D-4AE5-8FA9-9FAFD205E455','49535343-ACA3-481C-91EC-D85E28A60318')]),null);
 assert.equal(transport.selectBlePrintChannel([channel('FEE7','2AF1'),channel('FF00','FF02')]).uuid,'FF02');
 assert.equal(transport.selectBlePrintChannel([channel('18F0','2AF1',false),channel('FF00','FF02')]).uuid,'FF02');
 assert.equal(transport.selectBlePrintChannel([channel('ABCD','1234')]).uuid,'1234');
 assert.equal(transport.selectBlePrintChannel([]),null);
 const device={disconnected:false,discoverAllServicesAndCharacteristics:async()=>{},services:async()=>[{characteristics:async()=>[channel('ABCD','1234'),channel('ABCD','1235')]}]};
 await assert.rejects(bleTransport('android',device).resolveBlePrinter('unknown'),/varios canales/);assert.equal(device.disconnected,true);
});

test('tickets begin with a real raster logo and use only a short final paper feed',()=>{
 const transport=load('printer-transport.ts',{'react-native':{Platform:{OS:'android'}},'./print-policy':policy});
 const logo=load('printer-logo.ts');assert(logo.yopidoLogo.width>0&&logo.yopidoLogo.height>0);
 for(const width of [32,48]){
  const bytes=transport.escPosBytes('PRUEBA',width);const start=Buffer.from(bytes).indexOf(Buffer.from([29,118,48,0]));assert(start>=0);assert.equal(bytes[start+4],width===32?48:72);assert.equal(bytes[start+6],logo.yopidoLogo.height);assert.equal(Buffer.from(bytes).subarray(-7).toString('hex'),'1b61001b45000a');
  const cut=transport.escPosBytes('PRUEBA',width,{cutPaper:true});assert.equal(Buffer.from(cut).subarray(-4).toString('hex'),'1d564200');
 }
});
test('cash ticket identifies collection at handoff or open-table closure instead of claiming it is paid',()=>{
 const printer=load('pos-printer.ts',{'@react-native-async-storage/async-storage':{},'react-native':{Platform:{OS:'android'},PermissionsAndroid:{}},'./print-policy':policy,'./printer-transport':{}});
 const data={restaurantName:'Pruebas',currency:'BOB',paperWidth:32};
 for(const [type,label]of [['pos','COBRAR ANTES DE ENTREGAR'],['table','COBRAR AL CERRAR LA CUENTA']]){
  const ticket=printer.buildOrderTicket(order({order_type:type,order_number:'QA',total:15,status:'accepted'}),data);assert(ticket.includes('EFECTIVO'));assert(ticket.includes('PENDIENTE'));assert(ticket.includes(label));assert(!ticket.includes('PAGADO'));
 }
});
test('handoff blocks unpaid cash, confirms serving an open table and never changes payment status',async()=>{
 let prompt=null;const handoff=load('cash-handoff.ts',{'react-native':{Platform:{OS:'ios'},Alert:{alert(title,text,buttons){prompt={title,text};buttons.at(-1).onPress?.();}}}});
 const cash=order({order_type:'pos',status:'ready'});assert.equal(handoff.cashHandoffState(cash),'collect');assert.equal(await handoff.confirmCashHandoff(cash),false);assert(prompt.text.includes('cobro'));assert.equal(cash.payment_status,'pending');
 const table={...cash,order_type:'table',table_account_open:true};assert.equal(await handoff.confirmCashHandoff(table),true);assert.equal(table.payment_status,'pending');assert.equal(handoff.cashHandoffState({...table,table_account_open:false}),'collect');assert.equal(await handoff.confirmCashHandoff({...cash,payment_status:'paid'}),true);
});
