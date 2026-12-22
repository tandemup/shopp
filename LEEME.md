# Shopp · Copias JSON con carátulas

Versión web del flujo local Node. El ZIP contiene cuatro archivos de src y esta guía. Se preparó sobre la copia del proyecto del 20 de diciembre con los cambios de QR para PostgreSQL.

1. Guarda tus cambios de código en Git. Descomprime en una carpeta aparte y compara los cuatro archivos con los de tu rama develop antes de integrarlos, especialmente si hiciste cambios posteriores. Conserva las rutas de src.
2. En la web de Shopp abre Música o Música clásica y exporta primero una sola playlist con «Incluir carátulas en el JSON». Pon un nombre nuevo. La casilla vuelve a desmarcarse en cada exportación. También aparece en «Exportar todo».
3. Comprueba que el fichero está en Descargas. En otro perfil de Chrome, con la misma versión de Shopp y una colección vacía, importa el JSON en la sección correspondiente. Elige añadir y evita reemplazar. Comprueba las imágenes, la letra y la traducción. Conserva los originales.
4. Si todo coincide, repite con el resto de listas. Guarda otra copia del JSON en un lugar privado fuera del navegador.

Usa el navegador, perfil y dirección donde están tus listas para exportarlas. Localhost y Netlify tienen almacenamientos distintos. Evita borrar datos del navegador.

El JSON incluye imágenes locales en Base64 (JPG, PNG o WebP de hasta 2 MB cada una). Los enlaces HTTPS siguen dependiendo del servidor externo. La comprobación previa escribe y lee los Blob en una base IndexedDB aparte y elimina el registro temporal. Requiere espacio libre. Si falla con muchas imágenes, exporta por separado. La comprobación previa no verifica el archivo ya descargado.

No hay migración de las playlists existentes ni cambios del servidor, de los QR publicados o de los límites de publicación.
