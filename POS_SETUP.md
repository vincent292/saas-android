# Yopido POS — Android, iPhone y iPad

El proyecto de caja y meseros está en `/Users/vincentariassaavedra/Desktop/yopido pos/saas-android`. El proyecto `app mobile/yopiod-mobile` es la app de clientes y no se modifica en esta entrega.

## Estado de la app

React Native con Expo SDK 57. Incluye inicio de sesión, selección de sucursal por membresía, cambio obligatorio de contraseña inicial, caja, ventas de mostrador y para llevar, pedidos, cobros, anulaciones auditadas, mesas, turnos de meseros, variantes/opciones/notas, llamadas de clientes y bandeja de WhatsApp para cajeros.

Los meseros trabajan con turno abierto y las mesas autorizadas. Pueden tomar pedidos en efectivo pendiente de caja o mostrar el QR bancario de una comanda. El permiso para cobrar, cerrar caja o cambiar de sucursal se valida en el servidor.

## QR dinámico y datos de la web

La app usa `/api/mobile/pos` y `/api/mobile/pos/bank-qr` con la sesión del empleado. Se verificó que las configuraciones locales, preview y production apuntan a `https://www.yopido.shop` y al mismo proyecto Supabase de la web.

- La disponibilidad bancaria, cuenta de cobro, importe y estado vienen del servidor. No se configuran cuentas bancarias ni se copian credenciales bancarias al teléfono.
- Cada pedido QR se crea pendiente. La app genera o recupera su QR de importe exacto. No usa un QR estático, comprobantes ni un botón manual para declarar el pago.
- «Pago recibido · Confirmando pedido» significa que el banco recibió el dinero pero el pedido aún no está activado. Solo se completa cuando el servidor devuelve un pedido aceptado, en preparación, listo o entregado, sin retención ni revisión.
- Se consulta por Realtime, al volver a primer plano, mediante «Verificar pago» y con respaldo cada cinco segundos mientras no esté completado.
- Los accesos a cobros se guardan por usuario y sucursal antes de limpiar el intento original. Si la operación se interrumpe, el basurero de cobros sin finalizar permite revisar el mismo pedido; no emite automáticamente otro QR al revisar un pendiente. Solo se guardan identificadores de pedido, no el QR ni una afirmación local de pago.
- La anulación de un QR consulta al banco primero. Un pago recibido no presenta un botón para anularlo ni se cobra de nuevo. Anular el QR no cancela la comanda ni realiza un reembolso.

## Android e iOS

La configuración conserva `com.yopido.pos` y el esquema `yopidoposmobile`. iOS habilita iPhone y iPad. Se activa `ios.enableSceneSupport` en `expo-build-properties`, la [opción oficial para arrancar con iOS 27 y Xcode 27](https://docs.expo.dev/versions/v57.0.0/sdk/build-properties/). Expo SDK 57 requiere iOS 16.4 o posterior: [referencia oficial](https://docs.expo.dev/versions/v57.0.0/).

Android conserva la impresión térmica Bluetooth/Wi-Fi. iOS utiliza [Expo Print / AirPrint](https://docs.expo.dev/versions/v57.0.0/sdk/print/) con selección de impresora y diálogo del sistema. El controlador térmico heredado queda excluido del enlace nativo iOS. Esto no convierte una impresora Bluetooth exclusiva de Android en una impresora compatible con Apple.

La notificación de iOS incluye `pos_order.wav`, convertido del sonido existente (26,4 segundos). El backend elige este recurso para registros con plataforma `ios`; Android conserva su canal y sonido anteriores. El ajuste debe publicarse también en el SaaS (`src/lib/services/mobile-push.service.ts` y `src/lib/mobile-pos-notification.ts`). La reproducción en primer plano conserva el sonido existente. El simulador no registra un token push físico.

## Desarrollo y compilación

La configuración pública se conserva en los archivos `.env` ignorados por Git. Variables necesarias: `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_SUPABASE_URL` y `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` o `EXPO_PUBLIC_SUPABASE_ANON_KEY`. No añadir service-role ni credenciales bancarias.

```sh
npm run typecheck
npm run test:unit
npm run web -- --localhost --port 8084
# En otra terminal, con la vista web local iniciada:
PLAYWRIGHT_BASE_URL=http://localhost:8084 npm test

npm run export:android
npm run export:ios
npm run ios
```

El proyecto nativo generado se abre con `ios/YopidoPOS.xcworkspace`. Las carpetas `ios/` y `android/` se generan y están ignoradas por Git. El plugin `plugins/with-ios-build-compat.js` conserva el modo Swift compatible y conecta `scripts/ios-app-config.sh`, que genera el manifiesto de Expo con rutas correctamente entrecomilladas. Esto permite trabajar desde la carpeta `yopido pos`. No se modifican dependencias vendorizadas; la corrección se regenera con el proyecto.

Perfiles de `eas.json`: `preview` para APK interno, `development` para cliente de desarrollo, `simulator` para simulador iOS, `testflight` y `production` para distribución de tienda. Para instalar en un iPhone físico mediante TestFlight hay que generar y firmar la compilación con una cuenta Apple Developer; esta entrega no envía nada a App Store ni TestFlight.

## Validación del 5 de noviembre de 2026

- TypeScript de la app y sus pruebas aprobado.
- 7 pruebas unitarias nuevas: activación posterior al pago, disponibilidad explícita, recuperación aislada/concurrente, fallo de almacenamiento, datos corruptos, escape del ticket AirPrint y generación del manifiesto en rutas con espacios.
- 20 pruebas visuales aprobadas de caja, meseros y QR, incluyendo reinicio de la app, recuperación del mismo QR y espera de la activación. Vistas de 320, 360 y 450 px y tablet. Los servicios están simulados.
- 40 pruebas dirigidas del backend aprobadas: API POS, roles, turnos, mesas, notificación por plataforma y pago bancario SQL. Se actualizó un mock bancario faltante y una expectativa antigua de ETA: los cambios de tiempo permanecen en el seguimiento y no generan mensajes de WhatsApp con costo.
- Exportaciones Android e iOS aprobadas.
- Compilación nativa Release para iOS 27.2 completada con Xcode 27.2. Instalación y pantalla de acceso verificadas en los simuladores de iPhone 17 e iPad (A16). La compilación de simulador lleva la firma local de Xcode, necesaria para SecureStore/Keychain; no utiliza certificados de distribución ni una cuenta Apple Developer.

La compilación está en `dist/ios/YopidoPOS-simulator.zip` y las capturas en `dist/ios/YopidoPOS-iPhone.png` y `dist/ios/YopidoPOS-iPad.png`. El ZIP es para el simulador de un Mac Apple Silicon; no es un IPA instalable en un iPhone físico. Las carpetas `dist/` y `ios/` están ignoradas por Git. No se publicó la app ni se modificó el proyecto de clientes.

## Instalación en iPhone físico del 5 de noviembre de 2026

Se compiló Release para `iphoneos`, se verificó la firma y se instaló `com.yopido.pos` versión 1.0.0 en el iPhone 17 Pro Max del propietario por Wi-Fi. Se abrió y se verificó visualmente la pantalla de acceso. No se inició sesión ni se realizaron cobros.

La instalación utiliza el Personal Team configurado en Xcode. El perfil incluye este iPhone y vence el 13 de noviembre de 2026 a las 01:00 UTC (12 de noviembre a las 21:00 de Bolivia). Esta compilación temporal utiliza un archivo de entitlements vacío pasado mediante `CODE_SIGN_ENTITLEMENTS`, fuera del repositorio, porque el equipo personal no permite APNs. La configuración normal del proyecto conserva su entitlement de notificaciones push para una futura firma con Apple Developer Program. Esta instalación no permite recibir push con la app cerrada.

El resultado firmado está en `/private/tmp/yopido-pos-device-build-20261105/Build/Products/Release-iphoneos/YopidoPOS.app`. Los registros de compilación e instalación están en `/private/tmp/yopido-pos-iphone-install-20261105/`. La captura verificada se conserva en `dist/ios/YopidoPOS-iPhone-fisico.png`. No se envió a TestFlight ni App Store. Al vencer el perfil se deberá volver a firmar e instalar.

## Corrección QR del 7 de noviembre de 2026

Los QR nuevos de mostrador y meseros permanecen como reservas privadas, fuera del listado de pedidos y cocina hasta la confirmación bancaria y activación. El botón muestra «Generar QR y esperar pago». Una recepción bancaria aún pendiente de activar no completa el cobro en la interfaz. Solo el servidor puede confirmar el pago; una captura o un estado local no lo sustituyen.

La protección se implementó en el backend compartido y en las migraciones 0141 y 0142 del SaaS. Los pedidos futuros pagados conservan el seguimiento del cliente, pero el bloqueo de programación impide que lleguen a cocina antes de su hora. La recuperación mantiene el mismo identificador y vuelve a validar turno y mesa del mesero. No se abre una visita de mesa al generar el QR.

Pasaron TypeScript, las 7 pruebas unitarias de la app y las 20 pruebas de interfaz de caja, meseros, QR y recuperación. La versión Release corregida se compiló e instaló sobre el POS existente en el iPhone del propietario, sin desinstalarlo. Continúa siendo una firma Personal Team sin APNs. No se efectuaron cobros reales durante estas pruebas.

## Revisión de uso del 7 de noviembre de 2026

Se observó la pantalla real del iPhone con la sesión existente. Duplicación del iPhone permitió ver la pantalla pero devolvió `noWindowsAvailable` al intentar pulsar controles; los recorridos completos se verificaron en la copia local con cuentas y servicios simulados, sin crear pedidos ni movimientos en producción.

Mejoras incorporadas:

- Seleccionar una mesa tocando su tarjeta, conservando el escáner como alternativa. La lista sigue siendo la que autoriza el servidor para ese mesero.
- Mantener visible la mesa o mostrador de destino junto al total. Si el carrito tiene productos, cambiar de mesa o pasar de mostrador a mesa requiere confirmar el traslado; cancelar conserva el pedido y el destino anterior.
- Mostrar en las mesas si hay pedidos listos para servir. Se retiraron identificadores internos del usuario de la cuenta visible; la atribución original del pedido no cambia.
- Sumar productos simples directamente desde el catálogo y agrupar sus cantidades. Los productos con variantes u opciones siguen pasando por la configuración correspondiente; también se conserva el acceso a notas.
- Buscar nombres y categorías sin distinguir tildes y limpiar la búsqueda con un botón.
- Aceptar la coma decimal en efectivo de mostrador y cierre de mesa, mediante el mismo validador de importes existente. Los valores inválidos no habilitan el cobro.
- Plegar los datos opcionales del cliente y los adjuntos de efectivo para priorizar importe y cambio. Esos datos siguen disponibles; QR continúa sin comprobantes ni aprobación manual.

Pasaron 27 pruebas de interfaz (incluyendo 320, 390 y 1024 px), las 7 unitarias existentes, TypeScript, la exportación Android y la compilación Release nativa para iPhone. Las pruebas verifican la conservación del borrador al recargar, el traslado explícito sin enviar un pedido, variantes obligatorias, un cobro simulado con `100,50` y la regresión QR. Capturas de datos ficticios: `dist/ux/mesas-390.png` y `dist/ux/cobro-efectivo.png`.

La actualización se instaló sobre el POS del iPhone sin desinstalarlo. El código móvil continúa local; esta revisión no cambió el backend ni publicó una versión en tiendas.

## Descarte de QR sin pagar

Se retiró la lista fija de «Retomar cobro QR». En mostrador, cerrar una pantalla de QR sin pagar ofrece descartarla: se consulta y anula el QR con el banco y solo después se descarta la reserva. Si el banco ya recibió el dinero o no confirma la anulación, la app no borra el acceso ni declara que se descartó. Tras una conexión interrumpida se puede salir para revisar después, conservando únicamente la referencia necesaria para no cobrar dos veces.

Las mesas pueden mantener su cuenta abierta. El basurero de la cabecera reúne cobros sin finalizar con destino, número e importe; cada reserva sin pagar tiene su descarte individual. Caja también puede revisar las reservas de mesa desde «Llamadas y pagos de mesas», aunque se hayan creado en otro dispositivo. Se mantienen los permisos de sucursal, turno y mesa, y las comandas ya operativas no se descartan desde este flujo. Los accesos de pagos completados y cancelaciones confirmadas se limpian automáticamente. Revisar una reserva no emite automáticamente otro QR.

El backend admite `action: discard` en `/api/mobile/pos/bank-qr`, publicado en main con `0d762b9`. Reutiliza la anulación y reserva privadas existentes; no requiere migración. La web aplica el mismo descarte al salir de un cobro de mostrador sin pagar y ofrece un basurero visible.

Validación: 31 casos de interfaz de la app comprobados (suite base y reejecución dirigida de los recorridos modificados), 8 unitarias, 17 de servicio/API/acciones/permisos, dos SQL sobre cancelación bancaria y carreras con pagos, TypeScript, ESLint del backend y prueba visual web. Se exportó Android y se compiló Release para iPhone. La actualización se instaló sobre el POS existente del iPhone. El código móvil permanece local. No se descartaron pedidos reales ni se efectuaron anulaciones bancarias reales durante estas pruebas.

## Piloto pendiente

Las pruebas de interfaz usan respuestas controladas y no certifican una transacción bancaria real. Antes de distribuir: instalar las compilaciones nuevas, probar cámara, cambio/renovación de sesión, impresora compatible, regreso desde el banco, app cerrada durante el pago, recepción push y flujo completo de una mesa. Comprobar una sola activación, un movimiento de caja y una aplicación de inventario. No se realizaron pagos reales ni se cambiaron cuentas bancarias durante esta revisión.


## Variantes opcionales y límites de modales · 8 de noviembre de 2026

La configuración comienza sin variante, incluso cuando solo existe una. «Sin variante» conserva el precio base; se puede elegir una variante, volver al precio base o tocar de nuevo la variante para quitarla. Los grupos y extras mantienen sus mínimos, máximos y obligatoriedad del catálogo. Las cantidades monetarias se redondean a dos decimales: producto de Bs 0,50 con suplemento de Bs 0,10 = Bs 0,60 únicamente cuando se selecciona.

Todos los Sheet del POS y el visor de comprobantes comparten ModalFrame: área segura medida dentro de la ventana nativa, margen de 12 puntos, ancho máximo de 900 puntos, contenido desplazable, cabecera/cierre y acciones fuera del desplazamiento principal, ajuste ante teclado y rotación. El visor dimensiona la imagen con el espacio de contenido real. Se conservan el cierre Android y los gestos del comprobante.

El backend compartido publicó c000c8b (saas-food/main). La migración 0143 se aplicó de forma transaccional al proyecto enlazado: quita únicamente la condición que exigía una variante en las funciones de precios efectivo/QR; conserva ACL, validación de variantes seleccionadas, grupos requeridos y bloqueo bancario antes de cocina. El menú web, mesas y POS web ofrecen igualmente el precio base.

Validación: TypeScript de app y pruebas; 8 unitarias; 36 pruebas de interfaz con servicios simulados, incluidos Bs 0,50/Bs 0,60, selección/deselección, grupos requeridos y opcionales, 320×568, 390×844 y giro a 844×390; exportación Android; compilación Release iPhone; firma verificada e instalación sobre com.yopido.pos sin desinstalar. Pantalla real y sesión del POS verificadas mediante Duplicación del iPhone. Esa herramienta no permite pulsar controles (noWindowsAvailable), por lo que la inspección interactiva usa la suite de interfaz. No se realizaron cobros, pedidos ni anulaciones reales.

API y precios públicos: 23 pruebas aprobadas. SQL/PGlite: 21 pruebas aprobadas, incluidas variantes opcionales para efectivo/QR y regresión de pago antes de cocina. ESLint y tipado de src del SaaS aprobados. La prueba estructural antigua «catalog availability days do not turn an empty form value into Sunday-only products» falla en la comprobación /time-order/ de admin/actions.ts; ese archivo no cambió en esta entrega y la misma expresión falta en HEAD anterior. Se sustituyó la antigua expectativa de variantes obligatorias por pruebas ejecutables del resolver de catálogo.

Registros y paquete Android: /private/tmp/yopido-pos-options-20261108/. Se mantiene la firma Personal Team existente y su limitación de APNs; no se publicó en tiendas. El código móvil continúa local, con los cambios anteriores conservados.


## Versión compartida 1.0.1: QR y pedidos impresos

Android e iOS usan los mismos componentes de POS, estados de pago y reglas de impresión en `src/`. Un cambio funcional se implementa una sola vez y se compila para ambas plataformas. La actualización de una app instalada requiere instalar su nueva compilación.

La estación automática debe ser caja/administrador, permanecer con el POS abierto y tener una impresora seleccionada. QR se imprime después de la confirmación bancaria y activación; efectivo después de la aprobación. Las mesas con cobro diferido pueden imprimir su comanda aprobada como PAGO PENDIENTE. No se imprime una reserva QR privada o programada ni un pedido rechazado.

Conexiones preparadas: ESC/POS por TCP/Wi-Fi en Android/iOS; BLE con característica compatible en ambos; Bluetooth clásico y USB OTG en Android. iOS no ofrece un controlador universal para USB genérico o Bluetooth clásico; esos modelos requieren soporte del fabricante/MFi. AirPrint conserva confirmación manual y no se ofrece como automático.

Usar papel 58 mm (32 columnas) o 80 mm (48). Validar un ticket real al conectar la impresora. La aceptación de bytes por un controlador no prueba que haya papel ni garantiza una salida física. Si una transferencia se interrumpe, revisar el ticket antes de reimprimir. La cola mantiene comprobantes de envío locales y un reclamo de servidor para evitar reenvíos automáticos ante respuestas perdidas.

## KP-1025: varios canales BLE · 12 de noviembre de 2026

Se inspeccionó una KP-1025 física desde macOS: expone simultáneamente 18F0/2AF1, FF00/FF02, Gprinter y Microchip ISSC, además de características de control/configuración. El selector anterior rechazaba varios canales de impresión reconocidos como si implicaran un protocolo desconocido. Ahora compara pares exactos servicio/característica, normaliza UUID cortos/completos y elige primero 18F0/2AF1, independientemente del orden de descubrimiento. No escribe en canales de configuración ni prueba varios canales enviando el mismo ticket.

La misma corrección en src/lib/printer-transport.ts se compila para Android e iOS como versión 1.0.2, compilación 3. Pruebas con el mapa GATT real, en ambas plataformas simuladas, cubren selección estable, UUID expandidos, propiedades de escritura y desconexión ante errores. TypeScript y 18 pruebas unitarias aprobados.

Validación física: un ticket de 178 bytes generado con escPosBytes de la app se envió por BLE desde macOS, en bloques de 20 bytes con respuesta, a 18F0/2AF1. La impresora confirmó todos los bloques y el usuario confirmó que el ticket «YOPIDO POS / PRUEBA KP-1025» salió correctamente. También se instaló y abrió la versión 1.0.2 en el iPhone; el usuario confirmó que desde el POS actualizado se conecta y sale el ticket de prueba. La impresión física en Android se validó después en el Huawei, también con la pantalla apagada; ver la sección de estación Android. No se crearon pedidos ni cobros para esta comprobación.

## Estación Android con pantalla apagada · 12 de noviembre de 2026

Yopido POS Android 1.0.3 (código 4) utiliza react-native-background-actions 4.1.0 y un servicio foreground de tipo connectedDevice. Muestra una notificación permanente, conserva un bloqueo parcial de CPU y consulta la API autenticada cada 10 segundos, aunque el POS pase a segundo plano. No requiere mantener iluminada la pantalla. El inicio se realiza con el POS visible y una cuenta de caja/administrador; no se intenta iniciar un servicio desde el fondo ni eludir las restricciones de Android. El módulo está excluido del autolinking de iOS y se importa de forma diferida solo en Android; iOS conserva su funcionamiento con el POS activo.

El mismo coordinador de impresión mantiene la cola serial, los reclamos del servidor y el registro duradero de envíos. El trabajo se invalida al cambiar la configuración/restaurante o desmontar la sesión, antes de nuevos envíos físicos. Desactivar la impresión detiene el servicio; una respuesta 401/403 lo detiene también. Los errores temporales de conexión se reintentan y aparecen en la notificación. QR confirmado y activado no necesita una segunda aprobación en el Huawei; efectivo pendiente mantiene su aprobación habitual. El servicio no modifica pagos ni aprueba pedidos.

Configuración de prueba: Huawei DUB-LX3, Android 8.1/API 27, caja del restaurante Pruebas, impresora KP-1025 BLE y papel 58 mm. Android 8 requiere el permiso de ubicación para el escaneo BLE, concedido durante la configuración. Yopido se agregó a la excepción de batería de Android (sin cambiar la gestión de otras aplicaciones).

Validación: TypeScript, 22 pruebas unitarias (incluidas 4 del servicio: pantalla bloqueada, inicio permitido, cambio/cancelación de estación, desconexión y sesión revocada), 3 recorridos responsive de configuración, compilación Release y manifiesto fusionado con connectedDevice/no exportado/WAKE_LOCK verificados. Se instaló sobre el POS existente, conservando datos. El usuario confirmó que el ticket programado desde la app salió con la pantalla del Huawei apagada. ADB registró Asleep y pantalla OFF a los 3,11, 9,09 y 12,09 segundos; el servicio siguió isForeground=true. No se crearon pedidos ni cobros reales para la validación.

Operación: dejar la impresión automática activa en una estación elegida. El teléfono debe seguir encendido, con Internet/Bluetooth y la impresora disponible. Tras reiniciar o forzar la detención, abrir el POS. En Huawei mantener autorizado el inicio y la ejecución en segundo plano de Yopido en los ajustes de batería; la excepción Doze de Android no sustituye todas las reglas propias del fabricante. No se promete ejecución después de apagar el teléfono o forzar su detención.


## Flujo de pedidos 1.0.4

- La presentación se puede omitir: se conserva el precio base. Los grupos de extras configurados como obligatorios siguen validándose.
- Con QR bancario se conserva la reserva privada hasta la confirmación real del banco. La app consulta automáticamente, sin verificación manual de comprobantes, y espera la activación del pedido antes de anunciar el envío a cocina.
- Con cocina activa, los pedidos aceptados ya están en cocina. Cocina marca listo y caja confirma la entrega.
- Un pedido en efectivo pendiente de mostrador o recojo exige registrar el cobro antes de entregarlo. Una mesa con cuenta abierta permite servir con confirmación y cobrar después al cerrar su visita.
- Los tickets incluyen el logo Yopido.shop, el medio de pago y el estado PAGADO/PENDIENTE. El efectivo pendiente indica cuándo cobrar.
- Los transportes ESC/POS comparten el mismo raster y avance final corto. El corte es configurable y se desactiva por defecto en 58 mm.
- El Huawei conserva el servicio de estación de impresión Android con pantalla apagada. iOS imprime con la app activa; la estación Android permanece como receptor continuo.

Backend: requiere las migraciones 0145 y 0146 de saas-food. Validación de esta versión: 26 pruebas unitarias, 44 pruebas de interfaz y compilaciones Release Android/iOS. La prueba de interfaz usa respuestas simuladas; no simula un cobro real en producción.
