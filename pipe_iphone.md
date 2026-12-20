# Shopp · Pruebas en iPhone y despliegue desde el Mac

**Para probar la cámara antes de abrir una PR**, sube los cambios a `develop`, espera a que Netlify termine y abre [Shopp de pruebas](https://develop--ramworks.netlify.app) en Safari. Si prefieres probar sin subir código a GitHub, utiliza el túnel HTTPS del apartado 4.

> **Antes de publicar una tarjeta o modificar datos**, comprueba a qué API apunta la web. Si `develop` y `main` usan la misma API y base de datos, las operaciones de prueba también afectan a producción.

## 1. Elegir el entorno

| Objetivo | Procedimiento | Dirección |
|---|---|---|
| Revisar la interfaz en el Mac | Expo web | [localhost:8081](http://localhost:8081) |
| Probar Node.js y PostgreSQL locales | `pipe_docker.md` | Puerto publicado por Docker |
| Probar la cámara sin subir cambios | Expo y Cloudflare Tunnel | URL HTTPS temporal |
| Probar el iPhone antes de la PR | `pipe_develop.md` y Netlify | [develop](https://develop--ramworks.netlify.app) |
| Publicar la web | Fusionar la PR de `develop` a `main` | [Producción](https://ramworks.netlify.app) |
| Publicar cambios del servidor | `pipe_heroku.md` | [Estado de la API](https://shopp-backend-eu-9ea672946be0.herokuapp.com/api/ready) |

**¿Hay que reconstruir Docker en cada PR?** Solo si quieres probar localmente cambios del servidor que se copian a la imagen. Si has cambiado botones, estilos o pantallas de Expo, basta con probar la web. Docker local, GitHub, Netlify y Heroku se actualizan por separado.

### Por qué la cámara necesita HTTPS

En el iPhone, `localhost` apunta al propio teléfono. Una dirección como `http://192.168.1.25:8081` puede mostrar la web del Mac en la misma red, pero Safari normalmente bloqueará el acceso a la cámara porque la conexión usa HTTP. La excepción de seguridad de `localhost` solo se aplica en el dispositivo donde se abre la página.

La cámara integrada en Shopp necesita una página HTTPS y permiso del usuario. La app Cámara del iPhone también puede leer un QR impreso directamente, sin dar permiso de cámara a Shopp.

## 2. Probar en el Mac con Docker y Expo

### Terminal 1 · API y PostgreSQL

Abre Docker Desktop. Si has modificado el servidor, sus dependencias o las migraciones, ejecuta desde el Mac lo siguiente.

```bash
cd ~/Developer/shopp/shopp-node-postgres
docker compose up -d --build api
docker compose ps
docker compose port api 3000
```

- `up -d` arranca los servicios en segundo plano.
- `--build` reconstruye la imagen de la API. El servidor aplica las migraciones pendientes al arrancar.
- `ps` muestra el estado de los contenedores.
- `port api 3000` muestra el puerto del Mac asociado al puerto interno 3000. Si aparece `0.0.0.0:3001`, usa 3001. El proyecto permite configurarlo mediante `API_PORT`.

Si ya tienes la imagen actualizada y solo quieres arrancarla, usa `docker compose up -d api`. No necesitas borrar los volúmenes de PostgreSQL.

Comprueba la conexión. Los ejemplos siguientes suponen que Docker publica el puerto 3001. Sustitúyelo si tu salida indica otro.

```bash
curl -i http://localhost:3001/api/ready
docker compose logs -f api
```

Espera HTTP 200 y `{"status":"ready","database":"connected"}`. Pulsa **Ctrl + C** para salir del seguimiento de los registros. Los contenedores seguirán funcionando.

### Terminal 2 · Expo web

```bash
cd ~/Developer/shopp
EXPO_PUBLIC_BACKEND_PROVIDER=node EXPO_PUBLIC_API_URL=http://localhost:3001 npx expo start --web --port 8081
```

Abre [Shopp local](http://localhost:8081) en el Mac. Estas variables se aplican al comando actual. Si las guardas en `.env.local`, evita subir ese fichero al repositorio. Los valores `EXPO_PUBLIC_*` son visibles en el cliente y nunca deben contener contraseñas, tokens ni claves privadas.

## 3. Probar en el iPhone con Netlify develop

### Configuración inicial

1. Comprueba en Netlify que el sitio `ramworks` permite desplegar la rama `develop` mediante **Branch deploys**.
2. En el entorno de esa rama, configura `EXPO_PUBLIC_BACKEND_PROVIDER=node` y `EXPO_PUBLIC_API_URL` con la URL HTTPS de la API de pruebas, accesible desde el teléfono.
3. En el servidor, incluye `https://develop--ramworks.netlify.app` en `CORS_ORIGINS`. Conserva los demás orígenes necesarios. Usa el origen exacto, sin barra final.
4. Si modificas las variables de Expo en Netlify, vuelve a desplegar la rama. Si cambias la configuración del servidor, reinicia o recrea la API según el entorno.

### Cada vez que quieras probar cambios

Desde la raíz del proyecto, comprueba los ficheros antes de confirmar el commit.

```bash
cd ~/Developer/shopp
git switch develop
git status
git add -p
git diff --cached --stat
```

Para añadir ficheros nuevos, usa `git add ruta/del/fichero` con las rutas correspondientes. Revisa lo que vas a publicar.

```bash
git diff --cached
git commit -m "Pruebas de cámara y QR"
git push origin develop
```

Espera al despliegue correcto del último commit en Netlify. Abre [develop en el iPhone](https://develop--ramworks.netlify.app). Puedes repetir este ciclo tantas veces como necesites antes de abrir la PR.

### Comprobar la cámara y el reproductor

- [ ] Abre Safari en el iPhone y comprueba que la dirección empieza por HTTPS.
- [ ] En Shopp, entra en **Música → Más opciones → Escanear tarjeta musical**. En una pantalla ancha, el botón puede aparecer directamente en la barra.
- [ ] Pulsa **Permitir** cuando Safari solicite acceso a la cámara. Si lo denegaste, revisa los permisos de cámara del sitio en el menú de página de Safari y recarga.
- [ ] Enfoca un QR que tengas impreso o en la pantalla del Mac. Comprueba también un código EAN-13 desde la utilidad **Escáner**.
- [ ] Si pruebas geolocalización, concede el permiso de ubicación por separado.
- [ ] Comprueba el selector Shopp/YouTube, el vídeo, el minirreproductor y la barra de progreso. En el iPhone puede ser necesario pulsar Play.
- [ ] Para un QR completo, verifica la carátula y las letras LRC publicadas. Una letra guardada solo en el Mac no estará disponible en el teléfono.
- [ ] Para simular una primera visita, usa una sesión privada nueva sin preferencias guardadas.

**Atención al destino del QR.** La cámara del iPhone abre la dirección impresa. El editor actual genera enlaces a `ramworks.netlify.app`, incluso si preparas la tarjeta en local. Para probar una ficha de desarrollo, usa **Probar ficha en este entorno** cuando esté disponible y abre el enlace correspondiente en el iPhone. Una ficha de PostgreSQL local no se copia automáticamente a Heroku.

## 4. Probar sin subir cambios a GitHub

Necesitas `cloudflared` instalado en el Mac. Compruébalo con `cloudflared --version`. Mantén abiertas las terminales de los túneles mientras dure la prueba.

> Los túneles rápidos generan direcciones públicas temporales. Utiliza datos de prueba, evita compartir las URL y cierra los túneles al terminar. No expongas directamente el puerto de PostgreSQL.

### Si ya tienes una API HTTPS de pruebas

Arranca Expo con la URL de esa API y abre el túnel web indicado a continuación. Autoriza el origen HTTPS temporal en el CORS de la API. Puedes omitir el túnel de la API local.

### Si quieres usar también la API de Docker

**Terminal 1.** Con Docker en marcha y el puerto confirmado, abre el túnel de la API.

```bash
cloudflared tunnel --url http://localhost:3001
```

Copia la URL HTTPS que devuelve Cloudflare. Comprueba que responde al añadir `/api/ready`. En el ejemplo siguiente, sustituye `api-ejemplo` por el subdominio real.

**Terminal 2.** Detén cualquier Expo anterior que use el puerto 8081 y arráncalo con la API pública temporal.

```bash
cd ~/Developer/shopp
EXPO_PUBLIC_BACKEND_PROVIDER=node EXPO_PUBLIC_API_URL=https://api-ejemplo.trycloudflare.com npx expo start --web --port 8081 --clear
```

**Terminal 3.** Abre otro túnel para la web de Expo.

```bash
cloudflared tunnel --url http://localhost:8081
```

Copia esta segunda URL. Es la que debes abrir en Safari. La primera sirve para las peticiones de la API.

**Terminal 4.** Autoriza el origen de la web temporal en Docker. Sustituye `web-ejemplo` por el subdominio de la terminal 3. Añade también cualquier otro origen que necesites conservar.

```bash
cd ~/Developer/shopp/shopp-node-postgres
CORS_ORIGINS="http://localhost:8081,http://127.0.0.1:8081,https://web-ejemplo.trycloudflare.com" docker compose up -d --force-recreate api
docker compose ps
```

Abre la URL HTTPS de la **terminal 3** en el iPhone y repite las comprobaciones del apartado 3. Si reinicias los túneles y cambian sus direcciones, actualiza Expo y CORS.

**Al terminar**, pulsa Ctrl + C en las terminales de los túneles y de Expo. Para restaurar los orígenes habituales definidos en Docker Compose y su fichero de entorno, ejecuta lo siguiente.

```bash
cd ~/Developer/shopp/shopp-node-postgres
docker compose up -d --force-recreate api
```

## 5. Publicar en producción

Cuando las pruebas sean satisfactorias, abre la PR de `develop` a `main`, revisa los cambios y fusiónala. Si `main` es la rama de producción y el despliegue automático está activo, Netlify actualizará [Shopp](https://ramworks.netlify.app).

Si la web necesita rutas nuevas, coordina ambos despliegues para que la API compatible esté disponible antes de utilizar esas funciones. Una PR de la web por sí sola no ejecuta los comandos de Heroku de tu proyecto.

### Heroku · Elige un solo procedimiento

**Opción A.** Si el servidor actualizado está en `shopp-node-postgres/server` dentro del repositorio principal y los cambios ya están en `origin/main`, usa el flujo de `pipe_heroku.md`.

```bash
cd ~/Developer/shopp
git fetch origin
git remote get-url heroku-shopp
git log -1 --oneline origin/main -- shopp-node-postgres/server
```

Verifica el commit y que el remoto corresponde a `shopp-backend-eu`. Genera y publica el subárbol sin tener que crear una rama local permanente.

```bash
backend_commit=$(git subtree split --prefix=shopp-node-postgres/server origin/main) &&
git push heroku-shopp "${backend_commit}:refs/heads/main"
```

**Opción B.** Si mantienes el servidor en el repositorio independiente `shopp-backend-eu`, comprueba que ya has sincronizado y confirmado allí los cambios del servidor.

```bash
cd ~/Developer/shopp/shopp-backend-eu
git switch main
git status --short
git log -1 --oneline
git remote get-url heroku
```

Comprueba que el remoto apunta a `https://git.heroku.com/shopp-backend-eu.git` o al remoto equivalente de esa aplicación. Si el commit es el correcto, ejecuta lo siguiente.

```bash
git push heroku main
```

Si Git rechaza el envío por divergencia de historial, detente y revisa qué repositorio alimenta Heroku. Evita forzar el envío.

### Verificación posterior

```bash
API=https://shopp-backend-eu-9ea672946be0.herokuapp.com
curl -i "$API/api/ready"
curl -i "$API/api/v1/link-library"
curl -i "$API/api/v1/public-music-cards/status/limits"
```

| Ruta | Resultado esperado |
|---|---|
| `/api/ready` | HTTP 200 y conexión a PostgreSQL confirmada |
| `/api/v1/link-library` | HTTP 401 al consultar sin iniciar sesión |
| `/api/v1/public-music-cards/status/limits` | Con la actualización QR-413, HTTP 200 y `{"maxBytes":12582912}` |

## 6. Diagnóstico rápido

| Síntoma | Qué revisar |
|---|---|
| La página abre, pero la cámara no se activa | HTTPS, permisos de Safari y que otra aplicación no esté utilizando la cámara |
| Funciona en el Mac, pero falla el inicio de sesión en el iPhone | Comprueba que la URL de la API sea HTTPS, accesible desde el teléfono y distinta de localhost |
| HTTP 403 con `origin_not_allowed` | Añade el origen exacto de la web a `CORS_ORIGINS` y aplica la configuración |
| HTTP 404 en la ruta de límites | Verifica la URL de la API y el commit desplegado. Esa ruta se añadió con QR-413 |
| HTTP 413 al publicar | Compara el tamaño del envío y el límite indicado. Comprueba si la API activa incluye la ruta específica para tarjetas |
| La ficha funciona en local y falla al escanear el QR impreso | Comprueba el dominio de destino y en qué base de datos publicaste la ficha |
| El QR antiguo abre el vídeo sin letras | Comprueba si el enlace contiene una ficha pública o solo el identificador de vídeo |
| La web muestra una versión anterior | Comprueba la rama, el último commit desplegado y vuelve a abrir la URL en una pestaña privada |

## Referencias

- [MDN · Acceso a la cámara y contextos seguros](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)
- [Apple · Acceso al hardware del iPhone](https://support.apple.com/es-es/guide/iphone/iph168c4bbd5/ios)
- [Netlify · Despliegues por rama](https://docs.netlify.com/deploy/deploy-types/branch-deploys/)
- [Expo · Variables de entorno](https://docs.expo.dev/guides/environment-variables/)
- [Cloudflare · Túneles rápidos](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)
- [Heroku · Despliegue con Git](https://devcenter.heroku.com/articles/git)
