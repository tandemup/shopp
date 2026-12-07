#!/usr/bin/env bash
set -euo pipefail

app_dir="${SHOPP_DIR:-$HOME/Developer/shopp}"
backend_dir="$app_dir/shopp-backend-eu"
backend_remote_url="https://git.heroku.com/shopp-backend-eu.git"
api_url="https://shopp-backend-eu-9ea672946be0.herokuapp.com"

fail() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat <<'HELP'
Uso: actualizar-shopp.sh app | heroku | todo
  app     Publica los commits de develop en origin/develop.
  heroku  Despliega los commits de shopp-backend-eu/main en Heroku.
  todo    Ejecuta ambos pasos en ese orden.
Prepara y confirma los cambios en cada repositorio antes de ejecutar.
SHOPP_DIR permite indicar la ruta de Shopp si está instalada en otro sitio.
HELP
}

check_repo() {
  local directory="$1" branch="$2" root current status
  root="$(git -C "$directory" rev-parse --show-toplevel)" ||
    fail "No se encontró el repositorio $directory."
  [[ "$root" -ef "$directory" ]] ||
    fail "$directory debe ser la raíz de su propio repositorio."
  current="$(git -C "$directory" symbolic-ref --quiet --short HEAD)" ||
    fail "$directory no tiene una rama activa."
  [[ "$current" == "$branch" ]] ||
    fail "En $directory estás en $current. Se esperaba $branch."
  status="$(git -C "$directory" status --porcelain --untracked-files=normal)"
  if [[ -n "$status" ]]; then
    printf '%s\n' "$status" >&2
    fail "Revisa y confirma los cambios de $directory antes de publicar."
  fi
}

check_app() {
  check_repo "$app_dir" develop
  git -C "$app_dir" remote get-url origin >/dev/null ||
    fail "Falta el remoto origin de Shopp."
}

check_backend() {
  local push_url
  check_repo "$backend_dir" main
  push_url="$(git -C "$backend_dir" remote get-url --push heroku)" ||
    fail "Falta el remoto heroku del backend."
  [[ "$push_url" == "$backend_remote_url" ]] ||
    fail "El remoto heroku no apunta a shopp-backend-eu."
  git -C "$backend_dir" cat-file -e HEAD:Procfile ||
    fail "Falta Procfile en el commit del servidor."
  git -C "$backend_dir" cat-file -e HEAD:package.json ||
    fail "Falta package.json en el commit del servidor."
  command -v curl >/dev/null || fail "Se necesita curl para verificar el despliegue."
}

publish_app() {
  printf '\nPublicando Shopp en origin/develop…\n'
  git -C "$app_dir" push origin refs/heads/develop:refs/heads/develop
}

verify_endpoint() {
  local path="$1" expected="$2" attempt status
  for attempt in 1 2 3 4 5; do
    status="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 "$api_url$path")" || status=000
    if [[ "$status" == "$expected" ]]; then
      printf '%s → %s\n' "$path" "$status"
      return
    fi
    if [[ "$attempt" != 5 ]]; then sleep 3; fi
  done
  fail "Heroku respondió $status en $path. Esperaba $expected. Revisa: heroku logs --num 80 -a shopp-backend-eu"
}

publish_backend() {
  printf '\nDesplegando shopp-backend-eu/main en Heroku…\n'
  git -C "$backend_dir" push heroku refs/heads/main:refs/heads/main
  verify_endpoint /api/ready 200
  if git -C "$backend_dir" cat-file -e HEAD:src/routes/linkLibrary.js 2>/dev/null; then
    verify_endpoint /api/v1/link-library 401
  fi
}

case "${1:-}" in
  app) check_app; publish_app ;;
  heroku) check_backend; publish_backend ;;
  todo) check_app; check_backend; publish_app; publish_backend ;;
  -h|--help) usage ;;
  *) usage >&2; exit 2 ;;
esac
