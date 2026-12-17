# Shopp — conciertos con varios movimientos (17/12/2026)

## Instalación
El ZIP contiene únicamente archivos de actualización y una prueba. Extraer desde la raíz de tu repositorio Shopp, conservando las rutas. Antes, guardar una copia de cambios locales y exportar las colecciones clásicas.

```bash
cd /ruta/a/shopp
unzip -o ~/Downloads/shopp-conciertos-movimientos.zip
node --test tests/classical-concerts.test.mjs
npx expo start --web -c
```

Para Netlify, seguir el flujo habitual develop → main. No hace falta una migración PostgreSQL ni aumentar la versión de IndexedDB: el editor Node/local almacena objetos JavaScript en las colecciones existentes.

## Utilización

1. Abrir **Música clásica → Editar colección clásica**.
2. Para crear un concierto desde cero, pulsar **Concierto · varios vídeos**. Completar el título general y los tres enlaces de YouTube iniciales. Se pueden añadir o quitar movimientos y editar sus nombres y LRC.
3. Para agrupar tres vídeos ya guardados, asegurar que los tres movimientos estén consecutivos; pulsar **Agrupar con los dos movimientos siguientes** en el primero. Revisar el título del grupo.
4. **Reordenar elementos** mueve conciertos completos. Las flechas dentro del concierto reordenan sus movimientos. Desagrupar recupera las pistas independientes, sin borrar datos.
5. La carátula del primer movimiento funciona como carátula común de reproducción para los movimientos sin una carátula propia.
6. Guardar cambios. El contador de la colección considera un concierto como un elemento. El límite de música clásica pasa a 100 elementos lógicos, máximo 1000 vídeos y hasta 100 movimientos por concierto. Música no clásica mantiene 20.
7. En el reproductor la fila de concierto muestra su título y número de movimientos; al seleccionarla se abren los movimientos del concierto activo. Al terminar un movimiento, se reproduce el siguiente. Repeat 1 repite el concierto entero; Play Next controla el salto al siguiente elemento una vez terminado el concierto. El modo aleatorio elige otro elemento al finalizar los movimientos.

## Modelo compatible

En vez de sustituir cada vídeo por un objeto anidado incompatible con los repositorios y letras existentes, se conservan los tracks físicos consecutivos, agregando dos campos opcionales: `concertId` y `concertTitle`. Todas las pistas de un concierto comparten esos campos. `concertGroups` forma la estructura lógica que emplean editor, tarjeta y reproductor. El orden de los movimientos es el orden del array. No se crean playlists externas en YouTube ni se necesita su API Data.

Los respaldos locales JSON v2 conservan los campos mediante el exportador existente y los validan al importar. La importación de una colección ya existente se comporta como antes (detecta duplicados); usar la opción de reemplazo solo tras hacer una copia de seguridad de las colecciones locales. P2P también preserva la agrupación dentro de su límite existente de 100 vídeos por transferencia. El reproductor público de tarjetas QR y los editores Convex antiguos no adquieren la nueva interfaz agrupada en esta actualización.

## Comprobaciones

- Seis pruebas nuevas: conteo, agrupación reversible, reordenación, secuencia de reproducción, round-trip JSON con LRC, JSON antiguo y parseo del editor.
- Pruebas existentes de exportación, carátulas, respaldo y P2P ejecutadas correctamente.
- Cuatro pruebas estáticas antiguas de Convex y reproductor de tarjetas públicas también fallan en la copia original, sin esta actualización.
- No se ha ejecutado Expo completo ni la reproducción real de YouTube en Safari/iPad; verificar en el despliegue de pruebas antes de publicar a producción.
- Base: shopp-main (31).zip, incorporando las versiones de editor y tarjeta de los parches de exportación JSON y ajuste de carátula del 17/12/2026. Si se han realizado más cambios sobre esos archivos, integrarlos antes de reemplazarlos.
