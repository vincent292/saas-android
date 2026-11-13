import { AppState, Platform } from "react-native";
import type BackgroundActions from "react-native-background-actions";
export type PrintStationState={owner:string|null;running:boolean;detail:string};
type Work=(current:()=>boolean)=>Promise<void>;
let state:PrintStationState={owner:null,running:false,detail:""};
const listeners=new Set<(state:PrintStationState)=>void>();
let service:typeof BackgroundActions|null=null,commands=Promise.resolve(),epoch=0;
let taskDone:Promise<void>|null=null,wake:(()=>void)|null=null;
const delay=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
function publish(next:PrintStationState){state=next;for(const listener of listeners)listener({...state});}
export function printStationState(){return {...state};}
export function subscribePrintStation(listener:(state:PrintStationState)=>void){listeners.add(listener);listener({...state});return()=>{listeners.delete(listener);};}
function command(work:()=>Promise<void>){const next=commands.then(work,work);commands=next.catch(()=>{});return next;}
async function nativeService(){if(!service)service=(await import("react-native-background-actions")).default;return service;}
async function stopNow(){
  epoch++;wake?.();wake=null;
  const done=taskDone;taskDone=null;
  publish({owner:null,running:false,detail:"Estación detenida."});
  if(!service)return;
  await service.stop();
  if(done){await done;await delay(0);await service.stop();}
}
export function stopPrintStation(owner?:string){
  if(!owner||state.owner===owner){epoch++;wake?.();}
  return command(async()=>{if(!owner||state.owner===owner)await stopNow();});
}
export function startPrintStation(owner:string,work:Work,valid:()=>boolean){
  return command(async()=>{
    if(!valid())return;
    if(Platform.OS!=="android")throw new Error("La estación con pantalla apagada requiere Android.");
    if(state.owner===owner&&service?.isRunning())return;
    await stopNow();
    if(!valid())return;
    if(AppState.currentState!=="active")throw new Error("Abre el POS para iniciar la estación de impresión.");
    const native=await nativeService(),generation=++epoch;
    publish({owner,running:false,detail:"Iniciando estación…"});
    const current=()=>epoch===generation&&state.owner===owner&&valid();
    let ready!:()=>void,started!:()=>void,finished!:()=>void;
    const taskReady=new Promise<void>(resolve=>{ready=resolve;});
    const nativeStarted=new Promise<void>(resolve=>{started=resolve;});
    taskDone=new Promise<void>(resolve=>{finished=resolve;});
    try{
      await native.start(async()=>{
        ready();await nativeStarted;
        try{
          while(current()&&native.isRunning()){
            try{
              await work(current);
              if(current()){
                const detail="Escuchando pedidos · Pantalla apagada permitida";
                if(state.detail!==detail){publish({owner,running:true,detail});await native.updateNotification({taskDesc:detail});}
              }
            }catch(cause){
              if(!current())break;
              const status=(cause as {status?:number})?.status;
              if(status===401||status===403){void stopPrintStation(owner);break;}
              const detail="Reintentando conexión · Revisa el POS";
              publish({owner,running:true,detail});await native.updateNotification({taskDesc:detail}).catch(()=>{});
            }
            if(current())await new Promise<void>(resolve=>{const timer=setTimeout(()=>{wake=null;resolve();},2000);wake=()=>{clearTimeout(timer);wake=null;resolve();};});
          }
        }finally{finished();}
      },{taskName:"YopidoPrintStation",taskTitle:"Yopido · Estación de impresión",taskDesc:"Impresión activa · Puedes apagar la pantalla",taskIcon:{name:"notification_icon",type:"drawable"},color:"#173B60",foregroundServiceType:["connectedDevice"],linkingURI:"yopidoposmobile://"});
      started();
      let timer:ReturnType<typeof setTimeout>|undefined;
      try{await Promise.race([taskReady,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error("No pudimos iniciar el servicio de impresión. Abre el POS y vuelve a intentarlo.")),15000);})]);}finally{clearTimeout(timer);}
      if(!current()){await stopNow();return;}
      publish({owner,running:true,detail:"Estación activa · Puedes apagar la pantalla"});
    }catch(cause){started();finished();await stopNow();throw cause;}
  });
}
