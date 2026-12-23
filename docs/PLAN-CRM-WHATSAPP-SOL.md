# Yopido · Plan para acelerar WhatsApp y el CRM

Preparado con Astra el 23 de diciembre de 2026. Implementado y comprobado localmente con Sol el mismo día. Quedan pendientes la validación del piloto alojado y el despliegue.

**Objetivo**. Acortar la espera del cliente en WhatsApp y hacer que el equipo vea cada mensaje enseguida en la web y en el POS. Mantener Spark durante la primera comparación. El piloto sigue limitado al restaurante y teléfono de prueba configurados.

## Evidencia y metas

En los 30 días revisados hubo una conversación con respuestas del piloto. Para cada salida se tomó la entrada inmediatamente anterior del mismo chat, con un máximo de cinco minutos entre ambas. Se midió desde la recepción en el webhook hasta la marca de salida que se crea después de que Meta acepta el envío.

| Etiqueta de salida | Pares | Mediana | Promedio | Última muestra |
| --- | ---: | ---: | ---: | --- |
| Bot | 28 | 5,77 s | 5,36 s | 18 dic |
| Muse Spark | 5 | 7,34 s | 7,68 s | 3 dic |

Los mensajes y las fechas difieren. Una respuesta etiquetada como bot también puede proceder de una ruta de respaldo. La diferencia entre promedios no permite aislar la inferencia. Los cinco casos de Spark promediaron 9,42 s desde la marca de WhatsApp hasta la aceptación de Meta. La entrega al teléfono queda fuera de esta medición. Faltan trazas por etapa. El token de gestión devolvió 401 y la API de datos permitió consultar los tiempos.

La web comprueba cambios cada 15 s y el móvil cada 30 s en primer plano. Esos intervalos afectan lo que ve el operador. El límite de 5 s de la llamada al modelo solo se alcanzó en una simulación de proveedor bloqueado.

**Metas propuestas para el piloto**. Medir por separado el tiempo del webhook y el tiempo de pantalla. Usar la misma versión de los datos, red, dispositivo y escenario al comparar. Mostrar mediana, p95, máximo, tamaño de muestra y errores.

| Desde → hasta | Mediana objetivo | p95 objetivo |
| --- | ---: | ---: |
| Webhook → aceptación de Meta, menú simple | ≤ 2 s | ≤ 4 s |
| Webhook → aceptación de Meta, consulta con IA | ≤ 4 s | ≤ 7 s |
| Mensaje guardado y vinculado → visible en CRM activo, por plataforma | ≤ 1 s | ≤ 2 s |

## Secuencia de ejecución para Sol

Trabajar en dos repositorios. El backend y la web están en `~/Desktop/carpeta sin título/saas-food`. El POS está en `~/Desktop/yopido pos/saas-android`. Leer el AGENTS.md de cada uno, activar el proyecto correspondiente en Serena y consultar la documentación de Expo SDK 57 antes de tocar el móvil. Revisar los cambios locales existentes y mantenerlos fuera de los commits del plan. Preparar cada etapa en un cambio reversible y validar primero en un entorno aislado.

### 1. Medir el recorrido de cada mensaje

- En `saas-food/supabase/functions/whatsapp-webhook/index.ts`, instrumentar recepción, resolución del canal, deduplicación, cliente y conversación, permisos y borrador, historial, catálogo, envío a Meta y persistencia. Usar un reloj monotónico para duraciones y un identificador opaco por entrada. Contar las consultas y distinguir tiempo total de trabajo en paralelo.
- En `supabase/functions/_shared/whatsapp-catalog-pilot.ts`, registrar duración, modelo, resultado y motivo del respaldo. Distinguir omisión, falta de clave, límite de tiempo, HTTP 429/5xx y respuesta inválida. Conservar las reglas de privacidad, el límite inicial de 5 s y la respuesta de respaldo. Excluir textos, teléfonos, credenciales y cargas de Meta de las trazas.
- Medir aparte la lectura de la bandeja, su tamaño y el renderizado. Para medir entre equipos, usar relojes sincronizados o una prueba controlada con reloj común. Verificar que se puede reconstruir un caso lento y uno normal sin leer conversaciones. Recuperar acceso de lectura a registros antes de afirmar resultados de producción.

### 2. Reducir la espera antes de enviar la respuesta

- Revisar `receiveWhatsAppWebhook`, `ensureWhatsAppConversation`, `handleIncomingWhatsAppMessage` y `answerPilotMessage`. Priorizar las etapas más lentas de las trazas. Reutilizar durante una misma entrada las lecturas repetidas de restaurante, ajustes y borrador. Invalidar el valor al modificarlo. Probar en paralelo solo lecturas independientes con el canal ya validado.
- Resolver solicitudes inequívocas como «ver menú» con reglas y datos vigentes si la respuesta conserva las opciones actuales. Derivar al modelo las consultas ambiguas o relacionadas con el historial, como «¿y la de pollo?». Mantener las comprobaciones de atención humana, bot pausado, pedidos y pagos antes de elegir la ruta. Validar que un pedido activo conserve su paso y selección.
- Mantener la deduplicación por mensaje y el orden por conversación. Probar eventos duplicados, dos entradas rápidas y fallo de Meta después de guardar la entrada. Evitar reenvíos ciegos cuando la aceptación sea incierta. Verificar que el procesamiento concurrente no sobrescribe el último mensaje ni duplica pedidos.

### 3. Cargar primero las conversaciones

- Extraer una lectura operativa común de `src/lib/services/whatsapp-crm.service.ts`. Hoy `getWorkspace` espera las estadísticas de Meta y solicita hasta 20.000 filas del mes antes de leer el chat seleccionado. La ruta móvil descarta parte de ese trabajo.
- Dar prioridad a la lista y al chat elegido. Cargar métricas y consumo por separado para los roles autorizados. Conservar la atribución de campañas que hoy usa el historial mensual mediante una consulta acotada. Verificar etiquetas, borradores, pedidos, ventanas de respuesta y compatibilidad con clientes móviles anteriores.
- Usar la lectura ligera en `src/app/api/mobile/whatsapp/route.ts` y en la actualización web con autorización por restaurante. Simular una demora de 5 s en estadísticas y comprobar que el operador ya puede leer y contestar. Evitar que una petición antigua sustituya la conversación recién seleccionada.

### 4. Avisar a la web y al POS cuando haya cambios

- Seguir el patrón de canales privados de `supabase/migrations/20261215230000_live_checkout.sql`. Emitir una señal mínima de cambio por restaurante cuando el mensaje quede vinculado a la conversación. Cubrir la entrada que se inserta inicialmente sin conversación, la salida del bot, la humana y el cambio de responsable. Comprobar que un fallo del aviso permite guardar los mensajes.
- Autorizar la suscripción con los mismos permisos de la bandeja. Mantener privadas las tablas y el contenido. Probar con dos restaurantes, un usuario sin permiso y una sesión vencida. Verificar también el canal central cuando se asigna o cambia el restaurante.
- En `src/components/whatsapp/WhatsAppCrmClient.tsx`, reutilizar `src/lib/client/use-realtime-broadcast.ts` con canal privado. En `saas-android/src/hooks/use-whatsapp-inbox.ts`, usar la sesión ya autenticada. Agrupar avisos cercanos, permitir una lectura simultánea por vista y ejecutar una lectura pendiente si llega otro aviso. Conservar selección, texto escrito y posición del chat.
- Sincronizar al recuperar foco, red o suscripción. Mantener los intervalos actuales como respaldo durante desconexiones y una reconciliación espaciada para detectar avisos perdidos. Limpiar canales y temporizadores al cambiar de restaurante, cerrar sesión o salir de la bandeja.

### 5. Validar y decidir el despliegue

1. Ejecutar en web los tests de `whatsapp-catalog-pilot`, `whatsapp-webhook`, `whatsapp-connections` y `mobile-whatsapp`. En móvil ejecutar `npm run typecheck`, `npm run test:unit` y los casos pertinentes de `tests/pos.spec.ts`. Añadir cobertura de los fallos detectados y comprobar visualmente web y Android.
2. Repetir en pruebas al menos 30 veces por escenario y versión, de una en una. Comparar menú, pregunta contextual y actualización de pantalla con caché fría y caliente identificadas. Usar datos sintéticos y distinguir servicios simulados de mediciones reales. Comprobar precios, disponibilidad, fallos, respuestas duplicadas y uso de respaldo. Probar pérdida de conexión y cambio rápido de chat.
3. Entregar una tabla antes/después por etapa con consultas, tiempos y errores. Si la llamada al modelo domina el tiempo restante, comparar Spark, Gemini y Luna con las mismas preguntas, modelo disponible y presupuesto autorizado. Evaluar exactitud, aclaraciones correctas, latencia, costo y fallos. Conservar Spark mientras la evidencia sea insuficiente.
4. Proponer activación gradual en el piloto, primero servidor compatible, después web y móvil. Habilitar cada mejora por separado. Revertir la etapa si empeoran los tiempos o aparecen errores de aislamiento, duplicados, pérdida de mensajes o cambios indebidos en pedidos y pagos. Conservar la lectura periódica como vía de recuperación.

**Entrega esperada de Sol**. Cambios revisables por repositorio, resultados reproducibles y lista de objetivos cumplidos o pendientes. Distinguir lo probado en local, lo validado en el piloto y lo desplegado.

## Ejecución de Sol · 23 de diciembre de 2026

### Cambios implementados

- Backend de WhatsApp. Trazas correlacionadas de cada mensaje con duración por etapa, número y duración acumulada de consultas, aceptación de Meta, almacenamiento de la salida y resultado de IA. Las llamadas concurrentes a la base suman sus duraciones en `dbMs`, mientras `totalMs` expresa tiempo transcurrido. `batchMs` registra el trabajo compartido previo a procesar las entradas. `firstAcceptedMs` registra la primera aceptación desde que comienza el procesamiento individual. El análisis debe contemplar ambas etapas de lote y mensaje.
- Ruta directa de menú con el catálogo real. Preguntas contextuales continúan con Spark y mantienen el límite de 5 s y el respaldo. El modelo configurado y el alcance del piloto se conservan. Se eliminó la consulta al historial para un menú inequívoco y se reutilizó la lectura del borrador en el piloto. La validación del restaurante y la lectura de cliente y conversación aprovechan operaciones independientes.
- La bandeja ligera evita las consultas de consumo y los conteos de facturación. Lee el chat seleccionado en paralelo con el resto de la bandeja. La atribución mensual se obtiene mediante la función acotada de la migración, con compatibilidad si aún no se ha aplicado. La web solicita el resumen de consumo por una ruta independiente y autorizada para gerentes.
- La migración `20261223090000_whatsapp_crm_realtime.sql` publica avisos privados por restaurante para mensajes, conversaciones, borradores y estados de pedidos. Conserva el guardado si falla Realtime. La web y el POS escuchan los avisos con respaldo periódico y reconciliación. Android agrupa avisos y evita que una lectura de un chat anterior sustituya el chat seleccionado.

### Medición local reproducible

Se comparó el código anterior del backend en `b15d38aa900464c27455ec56794292ac4717a9fb` con los cambios locales, usando una demora simulada de 100 ms del proveedor de IA y de estadísticas de Meta, y 10 ms por consulta de base de datos simulada. En cada medición de bandeja se reinició la caché y se utilizaron 600 mensajes sintéticos. Todas las comparaciones fueron secuenciales y tuvieron 30 muestras por condición.

| Operación medida | Antes, mediana | Después, mediana | Después, p95 | Después, máximo |
| --- | ---: | ---: | ---: | ---: |
| Clasificación de menú | 101,69 ms | 0,01 ms | 0,14 ms | 0,35 ms |
| Clasificación contextual | 101,73 ms | 101,72 ms | 102,01 ms | 102,56 ms |
| Lectura de bandeja | 129,34 ms | 24,63 ms | 26,21 ms | 26,40 ms |
| Aviso de Realtime → mensaje visible en Expo web | Hasta 30 s de intervalo anterior | 303 ms | 313 ms | 321 ms |

Las consultas de menú pasaron de 30 llamadas al modelo a cero. Las preguntas contextuales conservaron las 30 llamadas. La bandeja pasó de 14 a 12 consultas por lectura y las llamadas a estadísticas de Meta pasaron de 30 a cero en la ruta operativa. No hubo errores en las muestras sintéticas. La última fila se obtuvo de 30 avisos reales del navegador con WebSocket simulado y un único lector de bandeja. El intervalo anterior procede del código previo y no de una medición de pantalla equivalente.

El benchmark está en `scripts/benchmark-whatsapp-crm.mjs`. Ejecutarlo desde el POS con la ruta del repositorio web y el identificador del commit de referencia como argumentos.

### Validación y pendientes

| Validación | Resultado |
| --- | --- |
| TypeScript de web y POS | Pasó en ambos |
| Backend, CRM, piloto y QR | 87 pruebas de WhatsApp pasaron |
| POS, unidades | 43 pruebas pasaron |
| POS en navegador local | 3 pruebas de WhatsApp pasaron, incluyendo aviso privado, mensajes nuevos, agrupación de avisos y cambio de chat |
| Migración de Realtime y atribución | Pasó en PGlite con permisos y transporte simulados |
| Dispositivo Android nativo | Pendiente, ADB no encontró ningún dispositivo |
| Supabase alojado y CRM web con cuenta real | Pendiente de validar el piloto en un ambiente autorizado |

Los objetivos de producción se conservan como metas. Los tiempos medidos localmente no establecen todavía el tiempo real del proveedor ni el del webhook alojado. El token de gestión de Supabase rechazó la consulta de registros previa al trabajo. También falta comprobar la política con sesiones reales y el comportamiento ante entregas simultáneas al mismo chat en distintas instancias de la función Edge. La prueba nueva cubre el orden dentro de un lote y la repetición del mismo webhook.

### Activación propuesta

Aplicar primero la migración en una rama o proyecto de prueba de Supabase. Verificar suscripción autenticada de una sucursal y rechazo desde otra, junto con el guardado de mensajes al perder la conexión. Publicar la función Edge en ese entorno y medir los tiempos por etapa en el piloto con las mismas preguntas. Publicar después la web y la actualización del POS; el respaldo de lectura sigue disponible durante el cambio. Revisar los 30 casos reales antes de plantear un cambio de proveedor o extender el piloto.
