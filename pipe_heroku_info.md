# Si el PR se fusiona a develop, el cambio queda en develop. Para publicar en Heroku la versión de producción que sale de main, primero integra el cambio en main mediante el PR correspondiente. Después, desde la raíz de shopp, puedes desplegar solo la carpeta del servidor:

git fetch origin
git subtree split --prefix=shopp-node-postgres/server origin/main -b deploy-heroku-shopp
git push heroku-shopp deploy-heroku-shopp:main

# Esto usa la versión de main que está en GitHub, aunque tu main local haya divergido. Si el servidor no ha cambiado desde el último despliegue, verás Everything up-to-date y Heroku no creará una release nueva.

# Ejecuta los comandos en la Terminal integrada de VS Code, desde la raíz del repositorio ~/Developer/shopp. Puedes quedarte en tu rama local develop. El script toma el código de origin/main, así que no necesitas cambiar de rama ni hacer git pull.

# Para comprobar dónde estás, ejecuta:

cd ~/Developer/shopp
git rev-parse --show-toplevel
git branch --show-current

# El primer comando de Git debe mostrar una ruta que termina en /Developer/shopp. Si el segundo muestra develop, puedes ejecutar tu script tal cual.
