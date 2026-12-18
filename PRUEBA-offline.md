# Shopp · Prueba offline para Node y PostgreSQL

Descomprime en una copia de desarrollo, desde la raíz de Shopp. Este paquete incluye la actualización de descargas con las migraciones 041 y 042. Conserva las rutas y compara los cambios propios antes de sobrescribir. No requiere borrar datos. Los respaldos JSON pueden omitir carátulas.

## Servidor y web

Arranca primero el servidor con el entorno PostgreSQL de pruebas ya configurado.

```bash
cd shopp-node-postgres
docker compose up -d --build api
docker compose logs --tail=80 api
cd ..
node --test tests/chat-outbox.test.mjs
npm run build
python3 -m http.server 8082 --directory dist
```

Usa el proveedor Node y revisa que CORS del servidor permita http://localhost:8082. El puerto cambia el almacenamiento del navegador. Las listas de localhost:8081 seguirán en ese origen. Para una prueba independiente crea una lista nueva en el puerto de pruebas. Para probar con las listas de 8081 detén Expo y sirve dist en el puerto 8081 utilizando el mismo navegador y perfil. Se recomienda probar primero en 8082 para evitar mezclar el Service Worker de producción con Metro. No borres los datos del sitio.

## Prueba

1. Abre http://localhost:8082 con red, inicia sesión y espera que el Service Worker esté activo. Recarga una vez. Marca Compartir en una lista propia.
2. En Chat → Música, activa Offline en la pestaña Network de Chrome. Pulsa Compartir playlist local y elige esa lista. Comprueba el aviso de operación pendiente. Si cancelas antes de enviar no se publicará. Cancelar no retira un envío ya iniciado.
3. Recupera la conexión con la aplicación abierta. Comprueba que se publique una sola vez. Si el chat no se actualiza, vuelve a entrar en Música. Prueba también editar o desmarcar la lista antes de reconectar. El envío debe quedar detenido.
4. Si recargas sin red y falla la comprobación de sesión, pulsa Consultar música sin conexión. La vista de lectura muestra títulos y pistas locales propios o sin propietario para las secciones habilitadas en la última sesión verificada y aún vigente. Al volver la red pulsa Reintentar conexión. Para una sesión vencida vuelve a iniciar sesión con la misma cuenta.
5. Con otra cuenta guarda una playlist del chat. Si falla la confirmación, comprueba los reintentos. Se necesita conexión para obtener la playlist del chat y para reproducir YouTube.

## Límites

La cola se guarda por cuenta y servidor en IndexedDB en web y AsyncStorage en móvil. Incluye la copia que se va a publicar. No guarda el token de sesión en las operaciones. Los reintentos se ejecutan con la app abierta y la cuenta activa, al iniciar sesión, recuperar la conexión, volver al primer plano o cada minuto. El plazo de envío es de 24 horas desde la solicitud. Las operaciones rechazadas o vencidas quedan para descartar. La publicación dura otras 24 horas desde que la acepta el servidor. La migración 042 registra identificadores de solicitudes para deduplicar reintentos. Los registros de más de 48 horas se purgan en el siguiente envío con identificador.

La confirmación local y su incorporación a la cola son dos escrituras. Un cierre entre ambas puede dejar una descarga sin contabilizar. Si al reconectar la publicación ya ha caducado, se conserva la copia local. La cola cubre publicaciones de playlists y confirmaciones de descarga, no mensajes normales ni sincronización completa de la biblioteca.
