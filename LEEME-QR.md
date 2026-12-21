# Shopp · QR públicos en Heroku

Actualización del editor web Node basada en la versión QR-413 del 20 de diciembre. Requiere el flujo de tarjetas PostgreSQL ya instalado, con MusicCardPrintEditor, publicationToken, musicQr y SafeAlert. No modifica .env, tablas, playlists ni el reproductor. El QR básico sigue disponible.

## Instalación en el Mac

Guarda los cambios en Git. Descomprime en una carpeta temporal. Compara los archivos con tu rama, especialmente si editaste PrintMusicCardScreen.js después del 20 de diciembre. Integra src y scripts en ~/Developer/shopp conservando las rutas. Ejecuta los comandos desde esa raíz.

## Primero recupera los QR antiguos

No pulses Publicar o actualizar QR para estas selecciones antes de copiarlas. Podrías crear otra ficha con la misma clave y un identificador nuevo. Necesitas Docker con db en marcha, Python 3, Node 22, Heroku CLI con acceso de administración a shopp-backend-eu y psql. El servidor local del proyecto debe incluir src/publicCardData.js. Comprueba primero sin escribir.

```bash
cd ~/Developer/shopp
python3 scripts/copiar-qr.py sporting
python3 scripts/copiar-qr.py calles
```

El script solo acepta Sporting y Calles de Gijón I. Revisa título, correo y contenido. Si indica ausente y quieres publicar la ficha con sus letras e imagen, ejecuta por separado y confirma con el correo mostrado.

```bash
python3 scripts/copiar-qr.py sporting --publicar
python3 scripts/copiar-qr.py calles --publicar
```

La copia usa acceso administrativo directo a PostgreSQL mediante heroku pg:psql. Ejecútala solo en un Mac de confianza. Requiere una cuenta activa verificada con el mismo correo en ambos entornos y permiso de música o rol administrador en producción. Conserva UUID y clave de origen. El INSERT se cancela ante un conflicto de identificador o selección. No actualiza ni borra registros. Si hay un error, vuelve a consultar sin --publicar. Una desconexión después del COMMIT puede dejar la ficha ya publicada. Una ficha idéntica no se vuelve a copiar. Si es distinta o hay un conflicto de selección, detente y revisa el propietario y las claves antes de continuar.

Comprueba los QR impresos en una ventana privada o desde el iPhone con datos móviles.

- [Sporting](https://ramworks.netlify.app/?shoppCard=1&pg=e85b8136-9d10-4df7-8ef3-88641e23f518)
- [Calles de Gijón I](https://ramworks.netlify.app/?shoppCard=1&pg=b50e62b4-6b20-4a26-9821-2dba748fa29a)

## Publicaciones futuras

1. Reinicia Expo con `npx expo start --web -c`. Entra por http://localhost:8081 en el perfil donde están las playlists y accede como propietario local.
2. En Crear tarjeta elige QR completo. Si usas Docker, entra además con tu cuenta de Heroku en el panel de producción. Esta sesión se mantiene en memoria. Ciérrala con el botón del panel al terminar. En una aplicación configurada directamente con la URL de Heroku se reutiliza la sesión de Shopp.
3. Revisa las opciones de letras y carátula. SafeAlert pide confirmación. Actualizar sustituye la ficha de esa selección y elimina de ella los campos omitidos. Mis fichas y Retirar también operan sobre producción.
4. La impresión requiere una lectura pública correcta de cada ficha tras publicar. Comprueba también el enlace de Netlify antes de imprimir. Si falla la verificación, revisa Mis fichas antes de repetir. La escritura podría haber tenido éxito.

El backend debe admitir el origen exacto de localhost en CORS_ORIGINS. Conserva los demás orígenes permitidos. Netlify debe usar https://shopp-backend-eu-9ea672946be0.herokuapp.com como EXPO_PUBLIC_API_URL. Si se rechaza una carga grande, revisa el despliegue de QR-413. Este ZIP no despliega el backend. Para distribuir los cambios web usa tu flujo habitual develop → PR → main → Netlify.
