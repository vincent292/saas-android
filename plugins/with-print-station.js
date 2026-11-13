const {withAndroidManifest,AndroidConfig}=require('@expo/config-plugins');
module.exports=config=>withAndroidManifest(config,config=>{
 const manifest=config.modResults;
 AndroidConfig.Manifest.ensureToolsAvailable(manifest);
 const application=AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
 application.service??=[];
 const name='com.asterinet.react.bgactions.RNBackgroundActionsTask';
 let service=application.service.find(item=>item.$['android:name']===name);
 if(!service){service={$:{'android:name':name}};application.service.push(service);}
 Object.assign(service.$,{'android:exported':'false','android:foregroundServiceType':'connectedDevice','android:stopWithTask':'false'});
 return config;
});
