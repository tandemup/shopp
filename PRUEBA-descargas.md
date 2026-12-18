# Prueba local de descargas en Shopp

Aplica el ZIP en la raíz de tu copia de desarrollo, conservando las rutas. Incluye cinco archivos JavaScript y una migración nueva. No sustituye las pantallas de importación y deshacer. Revisa antes si has editado alguno de los mismos archivos.

## Arranque

Desde la raíz del proyecto, con el .env local ya configurado, ejecuta en una terminal

```bash
cd shopp-node-postgres
docker compose up -d --build api
docker compose logs --tail=80 api
```

La API aplica 041_chat_playlist_downloads.sql al arrancar. Si hay errores de migración, comprueba los logs antes de abrir el cliente. No borres los volúmenes. En otra terminal, desde la raíz, inicia Expo con el proveedor Node y tu API local configurados.

```bash
npx expo start --web -c
```

## Dos cuentas con permiso de chat

1. En un perfil de Chrome, con la cuenta A, comparte una lista de Música y otra de Música clásica en la sala Música. Verifica «Compartida por ti» y cero descargas en ambas. La papelera sigue disponible.
2. En otro perfil con la cuenta B pulsa «Guardar en este dispositivo» y cancela. El contador debe seguir en cero. Repite y acepta. Comprueba «Ya guardada en este dispositivo» y una descarga. Recarga y comprueba que la lista está en la sección correcta. Repite con la otra lista.
3. En otro navegador con la cuenta B, guarda otra vez una de las listas. El contador público debe seguir en uno. Con A en cualquier navegador, la descarga sigue bloqueada. Una tercera cuenta que guarde la lista eleva el contador a dos.
4. Si ya tenías una copia anterior sin referencia al mensaje, Shopp puede detectar el duplicado solo al intentar guardarla. El duplicado no suma. Elimina una copia local de prueba y vuelve a entrar en la sala para volver a guardarla.
5. Con DBeaver, en la base local, comprueba los registros con esta consulta.

```sql
SELECT m.id, m.shared_playlist ->> 'title' AS titulo,
       count(DISTINCT d.user_id) AS cuentas,
       count(d.device_id) AS registros,
       count(*) FILTER (WHERE d.user_id = m.user_id) AS autodescargas
FROM chat_messages m LEFT JOIN playlist_downloads d ON d.share_id = m.id
WHERE m.shared_playlist IS NOT NULL AND m.room = 'musica'
GROUP BY m.id ORDER BY m.id DESC;
```

Autodescargas debe ser cero. Los registros corresponden a pares de cuenta e instalación por publicación. El UUID aleatorio se guarda por cuenta en el almacenamiento local. Al eliminar físicamente una publicación se eliminan sus registros. La caducidad impide nuevas descargas. El contador depende de la confirmación del cliente y no audita descargas anteriores. Si falla la red al confirmar, la copia local se conserva y el contador puede quedar por debajo del total real.
