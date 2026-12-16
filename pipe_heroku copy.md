# 2. Publicar el backend en Heroku

# Si también cambiaste el servidor, confirma primero esos cambios en el repositorio shopp-backend-eu. El comando git push publica los commits de su rama main.

cd ~/Developer/shopp/shopp-backend-eu
git switch main
git status --short
git remote get-url heroku
git push heroku main

curl -i https://shopp-backend-eu-9ea672946be0.herokuapp.com/api/ready
curl -i https://shopp-backend-eu-9ea672946be0.herokuapp.com/api/v1/link-library

# El remoto debe apuntar a https://git.heroku.com/shopp-backend-eu.git. En las comprobaciones, espera 200 en /api/ready y 401 en /api/v1/link-library al consultar sin iniciar sesión.

# (memory $0 259 32768)

# (export "memory" (memory $0))

# (export "__wasm_call_ctors" (func $0))

# (export "__main_argc_argv" (func $39))

# (export "__indirect_function_table" (table $0))
