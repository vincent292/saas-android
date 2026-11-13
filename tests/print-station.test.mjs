import test from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {readFileSync} from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
const require=createRequire(import.meta.url),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(condition){for(let i=0;i<150;i++){if(condition())return;await sleep(5);}assert.fail('station did not reach expected state');}
function setup(platform='android'){
 const app={currentState:'active'},calls=[],updates=[];let running=false;
 const service={isRunning:()=>running,async start(task,options){calls.push(options);running=true;void Promise.resolve().then(task).then(()=>service.stop());},async stop(){running=false;},async updateNotification(value){updates.push(value);}};
 const exports={};vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/print-station.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,{exports,require:name=>name==='react-native'?{AppState:app,Platform:{OS:platform}}:name==='react-native-background-actions'?service:require(name),setTimeout:(fn,ms)=>setTimeout(fn,ms>=15000?200:Math.min(ms,5)),clearTimeout,console,Date});return{station:exports,app,calls,updates};
}
test('Android station continues its worker while the screen is locked and stops without further work',async()=>{
 const{station,app,calls}=setup();let count=0;const states=[];const unsubscribe=station.subscribePrintStation(state=>states.push(state));
 await station.startPrintStation('restaurant',async current=>{if(current())count++;},()=>true);
 app.currentState='background';await until(()=>count>=3);
 assert.equal(station.printStationState().running,true);assert.equal(calls.length,1);assert.equal(calls[0].foregroundServiceType.join(','),'connectedDevice');assert.equal(calls[0].taskIcon.name,'notification_icon');
 await station.stopPrintStation('other-restaurant');assert.equal(station.printStationState().running,true);
 await station.stopPrintStation('restaurant');const stopped=count;await sleep(25);assert.equal(count,stopped);assert.equal(station.printStationState().running,false);unsubscribe();assert(states.some(state=>state.running));
});
test('background station cannot start from a locked screen or from iOS, and cancelled starts do nothing',async()=>{
 const android=setup();android.app.currentState='background';await assert.rejects(android.station.startPrintStation('restaurant',async()=>{},()=>true),/Abre el POS/);assert.equal(android.calls.length,0);
 const ios=setup('ios');await assert.rejects(ios.station.startPrintStation('restaurant',async()=>{},()=>true),/requiere Android/);assert.equal(ios.calls.length,0);
 await android.station.startPrintStation('restaurant',async()=>assert.fail('cancelled station ran'),()=>false);assert.equal(android.calls.length,0);
});
test('switching stations invalidates an in-flight fetch before it can print and serializes replacement',async()=>{
 const{station}=setup();let unblock,started=false,oldWrites=0,newRuns=0;
 const gate=new Promise(resolve=>{unblock=resolve;});
 await station.startPrintStation('old',async current=>{started=true;await gate;if(current())oldWrites++;},()=>true);await until(()=>started);
 const stop=station.stopPrintStation('old');const start=station.startPrintStation('new',async current=>{if(current())newRuns++;},()=>true);unblock();await stop;await start;await until(()=>newRuns>1);
 assert.equal(oldWrites,0);assert.equal(station.printStationState().owner,'new');assert.equal(station.printStationState().running,true);await station.stopPrintStation();
});
test('temporary disconnection retries, but revoked sessions stop the station',async()=>{
 const{station,updates}=setup();let count=0;
 await station.startPrintStation('restaurant',async()=>{count++;if(count===1)throw Error('offline');if(count===3)throw Object.assign(Error('unauthorized'),{status:401});},()=>true);
 await until(()=>count===3&&!station.printStationState().running);const stopped=count;await sleep(25);assert.equal(count,stopped);assert(updates.some(update=>update.taskDesc.includes('Reintentando')));await station.stopPrintStation();
});
