# Archivo del chat de Shopp

Descomprime en la raíz de Shopp. La API Node aplica la migración 025 durante su arranque. Comprueba antes que la carpeta de migraciones del servidor que despliegas incluye el archivo. En Docker local, desde el Mac, ejecuta

```bash
cd ~/Developer/shopp/shopp-node-postgres
docker compose up -d --build --wait api
docker compose logs --tail=50 api
docker compose exec -T db sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < server/scripts/test-chat-archive.sql
```

La prueba necesita un usuario existente. Crea un mensaje temporal de prueba y revierte los cambios. Busca el aviso OK y ROLLBACK. El archivo SQL de prueba también se puede ejecutar como script completo en DBeaver, en una conexión nueva.

## Consulta en DBeaver

```sql
SELECT message_id, room, archived_at, deleted_at,
       snapshot->>'text' AS texto,
       snapshot->'shared_playlist' AS playlist,
       snapshot->'details' AS detalles
FROM public.chat_message_archive
ORDER BY archived_at DESC LIMIT 100;
```

El primer archivado fija archived_at. Al ocultar un mensaje se guarda la fila anterior. Al eliminarlo físicamente se actualiza esa misma copia con la última versión y se rellena deleted_at. El archivo se escribe en la transacción original. Un error de escritura impide el borrado, incluso si se trata de un lote. La tarea horaria sigue siendo la responsable de eliminar mensajes caducados. TRUNCATE no ejecuta estos disparadores.

Se conserva toda la fila, incluidos correo, identificadores y datos JSON. Los binarios de chat_attachments quedan fuera. El archivo persiste incluso si se elimina la cuenta o la sala. No se publica ninguna ruta HTTP de consulta. La API debe utilizar el rol de la migración o tener permisos de lectura, inserción y actualización sobre el archivo.

Antes de producción, informa a los usuarios, limita los accesos y define un plazo de purga. Por defecto el archivo permanece hasta que se elimine expresamente. Revisa el espacio disponible. Mantén además copias externas de PostgreSQL para poder recuperar la base de datos si se pierde.
