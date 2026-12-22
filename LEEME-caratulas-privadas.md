# Shopp · Carátulas privadas

Actualización incremental sobre Shopp con exportación individual y arrastre manual. Revisa los cambios locales de los ficheros que vas a sustituir, especialmente app.js. Conserva la estructura de directorios. No requiere instalar paquetes.

## Prueba local

1. Desde la raíz de Shopp ejecuta `node --test tests/private-artwork.test.mjs`. Las pruebas usan dobles de la API y de PostgreSQL.
2. En `shopp-node-postgres` ejecuta `docker compose up -d --build api` y revisa `docker compose logs --tail=60 api`. El servidor aplica las migraciones pendientes al arrancar, incluida 045_music_artworks.sql. Comprueba las pendientes antes de desplegar.
3. En la raíz de Shopp, con EXPO_PUBLIC_API_URL=http://localhost:3001, inicia Expo con `npx expo start --web --clear`. Abre Música, selecciona una lista con carátulas y pulsa Exportar JSON → URL privada. Las imágenes se suben al exportar. No se suben las letras, las traducciones ni el título de la lista a esta API.
4. Abre el JSON y comprueba artworkStorage y artworkUrl. Repite la exportación y consulta el número y el tamaño de las imágenes desde shopp-node-postgres.

```sh
docker compose exec db psql -U shopp_app -d shopp -c "SELECT count(*), coalesce(sum(size_bytes),0) AS bytes FROM music_artworks;"
```

5. Prueba la importación en otro perfil de navegador con la misma cuenta y API. Usa una colección vacía o Combinar para evitar sobrescribir las listas. Las listas duplicadas se omiten. Con otra cuenta la API debe denegar la lectura.
6. Si una subida web falla por falta de red, las imágenes preparadas pendientes se guardan en IndexedDB si hay espacio y el navegador admite la operación. Abre Música con conexión para reintentarlo y vuelve a exportar el fichero. Las imágenes externas necesitan conexión para poder convertirse a Base64. Para uso offline elige Base64 con imágenes locales.

## Producción

Despliega primero la API con la migración en Heroku y después la PWA con EXPO_PUBLIC_API_URL apuntando al servidor HTTPS definitivo. Las URL de localhost no se trasladan a Heroku. Para migrar usa Base64 y vuelve a exportar desde producción.

La URL requiere autorización de la cuenta en Shopp. No funciona como enlace público. Base64 sirve como copia independiente. Las imágenes importadas quedan también en la colección local del navegador, que puede ser compartida por distintas cuentas en el mismo perfil. Utiliza perfiles separados en equipos compartidos.

Cada imagen se limita a 512 × 512 y 2 MiB. Se deduplica por cuenta. Borrar una playlist local no borra sus imágenes del servidor porque los JSON anteriores pueden seguir utilizándolas. Supervisa el espacio de PostgreSQL. La eliminación de la cuenta en app_users elimina sus imágenes mediante la clave externa.
