# Tarjetas públicas de Shopp

Actualización para shopp-main (3)(20261220-193416).zip. Extrae el ZIP en la raíz del proyecto conservando las rutas. No hay dependencias nuevas. No contiene claves ni datos reales.

## Orden de instalación

1. Actualiza el servidor en shopp-node-postgres/server. En Docker reconstruye la API con el procedimiento habitual. En Heroku despliega el servidor incluyendo migrations. Al arrancar, runMigrations aplica 045_public_music_cards.sql. Comprueba el registro de inicio y /api/ready.
2. Actualiza el frontend de Expo. Comprueba EXPO_PUBLIC_BACKEND_PROVIDER=node, EXPO_PUBLIC_API_URL y los orígenes permitidos en el servidor. Despliega la web en ramworks.netlify.app. Conserva la configuración de Convex para las tarjetas antiguas que todavía la utilizan.
3. En Música o Música clásica abre Crear tarjeta con una cuenta autorizada. Prueba primero Elegir canción con una pista que tenga una letra guardada. En Destino del código QR selecciona QR completo y marca las opciones de letras y carátula que quieras publicar. Revisa los datos y pulsa Publicar o actualizar QR. Comprueba el número de letras y carátulas antes de confirmar.
4. Si trabajas en localhost, utiliza Probar ficha en este entorno. El QR de impresión siempre apunta a la web de producción. Una ficha publicada en una base local no se copia automáticamente a Heroku. Para imprimir, publica desde la web de producción y comprueba su QR en una ventana privada o con el móvil antes de imprimir toda la hoja.

## Qué se comparte

QR básico conserva los enlaces existentes y sigue siendo el predeterminado. QR completo crea una copia pública con un UUID aleatorio. Cualquiera que reciba el enlace puede acceder y compartirlo. El servicio QuickChart que utiliza la impresión recibe la URL del QR. No uses datos confidenciales. La fuente privada y las credenciales se excluyen del contenido público.

Cada ficha admite de 1 a 20 pistas, una carátula local por tarjeta, redimensionada hasta 512 px, y hasta 90000 caracteres de letra por pista. Una publicación admite hasta 20 tarjetas y 12 MB en total. Las imágenes externas deben cargarse primero como imagen local. El reproductor de Shopp muestra las letras disponibles. Abrir en YouTube dirige a la pista actual o a su lista de YouTube.

Para cambiar título, letra o imagen, vuelve a publicar con la misma cuenta, colección, playlist y selección ordenada de vídeos. La actualización sustituye todos los campos, también los opcionales desmarcados. Una playlist completa conserva el enlace aunque cambien sus pistas. Cambiar la selección individual o el orden de un grupo crea otra ficha. No se sincronizan los cambios locales automáticamente.

Mis fichas publicadas permite abrir o retirar una ficha. Retirarla invalida su QR y volver a publicarla crea otro identificador. Borrar la playlist local no retira una ficha. Los QR impresos antes de esta actualización siguen abriendo sus destinos originales. Para pasar un QR básico a completo hay que sustituir el código impreso.

## Comprobaciones

Desde la raíz, ejecuta `node --test tests/qr-postgres.mjs tests/musicQr.mjs` con Node 22. Para probar una API local en localhost, puerto 3001, configura SHOPP_TEST_TOKEN solo en tu terminal con un token temporal de una cuenta local con permiso de Música y ejecuta `node tests/check-public-card-local.mjs`. Esta prueba crea una ficha ficticia, verifica lectura anónima, actualización y retirada, e intenta limpiarla al terminar. No uses una sesión de producción. Elimina la variable después.

La prueba local con PostgreSQL, el despliegue y la reproducción en iPhone quedan pendientes. En el entorno de preparación se comprobó la sintaxis, se ejecutaron pruebas unitarias y se simularon las consultas del servidor. En el conjunto ampliado hubo 46 pruebas correctas y 10 fallos ya presentes en impresión, calibración, QR y controles.
