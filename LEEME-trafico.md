# Shopp · Prueba local de tráfico

Actualización parcial para shopp-main (35). Descomprime en la raíz del proyecto conservando las rutas. Si has editado los ficheros del backend desde esa versión, revisa las diferencias antes de reemplazarlos. Usa tu configuración local habitual.

Desde la raíz de Shopp ejecuta

```sh
cd shopp-node-postgres
docker compose up -d --build api
docker compose logs --tail=40 api
docker compose port api 3000
sh server/tests/traffic-docker.sh
```

Espera al mensaje de API escuchando antes de ejecutar la prueba. La migración 030 crea api_traffic_daily al arrancar. La prueba comprueba dos respuestas 401 sin credenciales y espera un incremento de tráfico sin identificar en PostgreSQL. Quedará registrado un error de prueba en admin. No necesitas borrar datos ni modificar el frontend.

Abre http://localhost:3001/dashboard/ si Compose indica el puerto 3001. Si devuelve otro puerto, utiliza ese. Entra como administrador y despliega «Tráfico de datos · API». Abre la gestión de usuarios o usa el chat de Shopp conectado a la API local. Espera al menos cinco segundos y pulsa «Actualizar tráfico». Selecciona «Usuario y servicio» para ver el desglose. La vista se actualiza también con el panel cada 30 segundos.

El test independiente con Node 22 se ejecuta desde shopp-node-postgres con `node --test server/tests/traffic.test.mjs`. Usa HTTP local y simula PostgreSQL.

## Alcance

Solo recopila recuentos diarios UTC de peticiones, errores, bytes de entrada y salida por servicio y cuenta autenticada. El correo se consulta en app_users para mostrarlo al administrador. Las peticiones que no pasan por autenticación, incluido el login, se agrupan como «Sin identificar». Los errores incluyen respuestas 4xx, 5xx y cortes. El contador mide cuerpos HTTP procesados, no cabeceras, TLS ni consumo facturable. Las conexiones largas cuentan al cerrarse. No incluye OPTIONS, consultas de métricas, WebSockets, Netlify, YouTube ni tráfico externo. No hay cuotas ni bloqueos.

Los lotes pendientes en memoria pueden perderse tras un cierre abrupto o al superar 10 000 grupos pendientes. La tabla conserva el histórico sin purga automática. Los filtros de 1, 7 y 30 días solo afectan a la consulta. Para retirar la prueba restaura los archivos anteriores del servidor y reconstruye la API. La tabla y la migración aplicada permanecen en la base de datos.
