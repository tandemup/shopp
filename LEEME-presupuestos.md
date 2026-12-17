# Shopp · Presupuestos sincronizados

## Instalación

1. Guarda tus cambios locales y descomprime el ZIP en la raíz de Shopp conservando las rutas. Incluye el análisis de compras anterior.
2. Actualiza primero la API de shopp-node-postgres/server. Si has editado src/app.js del servidor desde la actualización de tráfico, integra únicamente la importación de budgetsRouter y su app.use antes del router de compras.
3. En desarrollo, desde shopp-node-postgres ejecuta `docker compose up -d --build api` y revisa `docker compose logs --tail=80 api`. En producción despliega el servidor por tu procedimiento habitual. El arranque de Node ejecuta 031_monthly_budgets.sql. No reinicies ni borres la base de datos.
4. Reinicia Expo con `npx expo start -c` desde la raíz o publica la web actualizada. No hay dependencias nuevas.

## Prueba

- Abre Compras → Análisis de compras con la misma cuenta y moneda en dos dispositivos. Si ya tenías un límite, abre primero el dispositivo cuyo importe prefieras.
- Fija 400 € en A. Comprueba que indica «Sincronizado con tu cuenta». En B pulsa «Sincronizar ahora».
- Con la pantalla abierta, desconecta B, guarda 450 € y espera el aviso local. En A guarda 420 €. Reconecta B y sincroniza. Debe permitir elegir entre ambos importes. Comprueba en A la cifra elegida.
- Prueba «Quitar límite» y vuelve a sincronizar. Otra cuenta debe conservar sus propios datos.

## Alcance

Se sincroniza un límite mensual recurrente por ID de usuario y moneda. Los límites antiguos se migran al abrir el panel. Las bajas conservan la versión en PostgreSQL con importe nulo para impedir restauraciones accidentales. Los cambios pendientes residen en IndexedDB en web o AsyncStorage en móvil. No borres los datos locales antes de sincronizar.

La pantalla consulta al abrirse, al volver a primer plano y aproximadamente cada minuto mientras está montada y sin editar. También hay reintento al recuperar conexión en web. Si sales, vuelve a abrir el panel de esa moneda. Requiere una sesión válida. La aplicación completa y el historial de compras no se han adaptado para arrancar sin conexión.
