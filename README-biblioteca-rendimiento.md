# Shopp — Biblioteca de enlaces: actualización de rendimiento

Base: `shopp-main (31).zip`, con Node.js/Express y PostgreSQL.
El ZIP contiene únicamente los ficheros añadidos o modificados, con rutas
relativas a la raíz del proyecto. No reemplaza la carpeta del proyecto entera.

## Instalación

1. Guarda una copia de tu rama y realiza una copia de seguridad de PostgreSQL
   (incluyendo la tabla `link_libraries`). Exporta también la biblioteca a JSON
   desde Shopp. No borres datos ni reinicies la base de datos.
2. Descomprime este ZIP y copia los ficheros/carpetas sobre la raíz de tu
   proyecto Shopp, conservando el resto de los ficheros.
3. **Prueba primero en local o en una base de datos de pruebas**. Inicia el
   backend Node.js: `runMigrations()` aplicará automáticamente
   `028_link_library_indexed.sql` antes de abrir el puerto. Esta migración
   crea las tablas de consulta y reconstruye su contenido a partir del
   JSON existente; no elimina ni modifica las bibliotecas originales.
4. Comprueba `GET /api/ready` y revisa los logs; debe aparecer
   `Migración aplicada: 028_link_library_indexed`.
5. Despliega primero el backend (Heroku), después el frontend (Netlify).
   La versión anterior del frontend puede seguir usando los endpoints antiguos.
   La versión nueva necesita el backend actualizado.
6. Comprueba la apertura, paginación, búsqueda, favoritos, edición,
   cambio de categoría, archivado, importación y exportación con una cuenta
   de pruebas, también desde otro dispositivo.

## Arquitectura

- `link_libraries` conserva el documento JSONB y la revisión como copia
  compatible con la API anterior y con las operaciones masivas.
- `link_library_links` y `link_library_folders` almacenan una fila por
  registro. Se conservan todos los campos originales en `item`, incluso
  los campos desconocidos. Las posiciones originales conservan el orden y
  evitan pérdidas si se encuentran identificadores duplicados.
- Las columnas generadas e índices permiten consultar por propietario,
  identificador, categoría, fecha y favorito. Búsqueda de subcadenas sin
  acentos ejecutada en PostgreSQL (no necesita extensiones).
- El trigger mantiene las tablas auxiliares al importar/actualizar el JSON
  desde clientes antiguos. En el nuevo PATCH/POST individual se bloquea
  el registro del propietario y se actualizan ambas representaciones dentro
  de la misma transacción; la revisión sube para detectar conflictos con PUT.
- El nuevo cliente obtiene solamente la página de 80 enlaces, 40 en búsqueda
  y 50 en catálogo; fichas y categorías se consultan por separado.
- Caché en memoria por instancia de usuario, 8 segundos, máximo 16 consultas;
  coalescencia de lecturas idénticas concurrentes e invalidación al guardar.
- Favoritos se reflejan inmediatamente al confirmar el PATCH, y se reconcilian
  con una página actualizada. Se conserva la UI y los tamaños de las tarjetas.
- La lista no se desmonta por cambiar de página u orden; los títulos y favicons
  usan React.memo. Se conserva la caché HTTP existente de favicons en web.

## API (todas las rutas requieren autenticación y permiso library)

Prefijo `/api/v1/link-library`:

| Método | Ruta | Uso |
| --- | --- | --- |
| GET | /folders | Categorías |
| GET | /links?page=0&limit=80 | Página filtrada |
| POST | /by-ids | Consultar conjunto de IDs |
| GET | /hashtags | Catálogo de etiquetas |
| POST | /links | Añadir URL |
| PATCH | /links/:id | Modificar, archivar o alternar favorito |
| GET / PUT | / | Compatibilidad y operaciones masivas |

## Pruebas

Desde la raíz del proyecto, con Node.js 22 o superior:

```bash
node --test shopp-node-postgres/server/library-performance.test.mjs
```

Tres pruebas unitarias/mocks han pasado. Para validar el SQL y el backfill en
PostgreSQL real, instala las dependencias del servidor, y usa **una base de
datos dedicada de pruebas** (nunca producción):

```bash
cd shopp-node-postgres/server
npm ci
TEST_DATABASE_URL='postgresql://usuario:clave@localhost:5433/shopp_test' \
  node --test library-performance.test.mjs
```

La prueba SQL utiliza un esquema temporal dentro de una transacción y realiza
ROLLBACK. La prueba necesita privilegios de creación de esquemas.
No se ha ejecutado aquí: no había PostgreSQL activo ni dependencias de Expo
instaladas. No se ha realizado el build completo del frontend ni medido el
servidor Heroku real.

## Límites deliberados y reversión

Esta es una migración gradual, no una eliminación irreversible del JSONB.
El almacenamiento adicional consume espacio; una edición individual todavía
reescribe el JSONB dentro del servidor, pero no lo transfiere al cliente
ni reconstruye el índice completo. Importación, exportación, reparación y
creación de categorías siguen utilizando el documento completo; su coste
no es el de la navegación ordinaria. La búsqueda de texto arbitrario puede
recorrer las filas del usuario (se puede añadir pg_trgm posteriormente).
Las cachés duran como máximo ocho segundos por consulta; no son una
sincronización instantánea entre dispositivos.

Si necesitas revertir, despliega primero el frontend anterior y luego el
backend anterior. El JSONB se mantiene actualizado, no se requiere restaurar
un backup antiguo para volver al protocolo original. Puedes dejar las tablas
y el trigger de la migración presentes (no afectan al contrato anterior).
No elimines la migración ni las tablas manualmente en producción.
