#!/usr/bin/env bash
# Ejecutar una vez como propietario del servicio de usuario, desde una sesión SSH interactiva.
set -Eeuo pipefail
umask 077
service=jona-homelab.service
base="$HOME/.local/share/jona-homelab"
config="$HOME/.config/jona-homelab"
unit="$HOME/.config/systemd/user/$service"
old=/opt/jona-homelab/current
source_unit="$(dirname -- "$(realpath "$0")")/$service"
health=http://127.0.0.1:3000/api/health

fail() { printf '%s\n' "$*" >&2; exit 1; }
healthy() {
  for _ in {1..30}; do
    if curl -fs --max-time 2 "$health" | grep -Eq '"status" *: *"ok"'; then return 0; fi
    sleep 1
  done
  return 1
}

[[ $EUID != 0 && -f "$source_unit" ]] || fail 'Ejecuta el script sin sudo junto a la unidad.'
exec 9>"${XDG_RUNTIME_DIR:?}/jona-homelab-migrate.lock"
flock -n 9 || fail 'Ya hay una migración en curso.'
[[ $(loginctl show-user "$USER" -p Linger --value) == yes ]] || fail 'Activa linger antes de migrar.'
systemctl is-active --quiet "$service"
systemctl is-enabled --quiet "$service"
[[ $(systemctl --user show "$service" -p LoadState --value) == not-found ]] || fail 'Ya existe una unidad de usuario.'
for path in "$base" "$config" "$unit"; do
  [[ ! -e "$path" && ! -L "$path" ]] || fail "Ya existe $path. Revisa antes de migrar."
done
version=$(cat "$old/RELEASE_VERSION")
[[ "$version" =~ ^main-[0-9a-f]{12}$ && -f "$old/server/index.mjs" ]] || fail 'Instalación anterior no válida.'
healthy || fail 'El panel anterior no responde.'
echo "Migrando $version. sudo solo se necesita para la instalación antigua."
sudo -v
db=$(sudo -n sed -n 's/^DB_PATH=//p' /etc/jona-homelab.env | tr -d '"\r')
[[ "$db" =~ ^/var/lib/jona-homelab/[a-zA-Z0-9_.-]+$ ]] ||
  fail 'Ruta SQLite diferente de la prevista. No se ha detenido el servicio.'
sudo -n test -s "$db"
stage=$(mktemp -d "$HOME/.jona-migration.XXXXXXXX")
switching=0
cleanup() {
  local status=$?
  trap - EXIT INT TERM
  set +e
  if (( status != 0 )); then
    if (( switching )); then
      systemctl --user disable --now "$service" 2>/dev/null
      if systemctl --user is-active --quiet "$service"; then
        echo 'No se pudo detener el servicio nuevo. Comprueba ambos servicios.' >&2
        exit 1
      fi
      sudo -n systemctl enable --now "$service" && healthy ||
        { echo 'Comprueba el servicio de sistema. Falló la recuperación.' >&2; exit 1; }
      echo 'Servicio anterior restaurado.'
      [[ ! -f "$unit" ]] || mv "$unit" "$stage/"
      systemctl --user daemon-reload
    fi
    [[ ! -d "$base" ]] || mv "$base" "$stage/installation"
    [[ ! -d "$config" ]] || mv "$config" "$stage/config"
    echo "Migración interrumpida. Copia privada en $stage" >&2
  else
    rmdir "$stage"
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -p "$(dirname "$unit")" "$(dirname "$base")"
mkdir -m 700 "$base" "$config"
mkdir -p "$base/releases/$version" "$base/data" "$base/backups"
cp -R "$old/." "$base/releases/$version/"
ln -s "releases/$version" "$base/current"
sudo -n cat /etc/jona-homelab.env > "$config/panel.env"
for key in SSH_IDENTITY_FILE SSH_KNOWN_HOSTS_FILE; do
  path=$(sed -n "s/^$key=//p" "$config/panel.env")
  [[ -n "$path" ]] || continue
  [[ "$path" =~ ^/etc/jona-homelab/ssh/[a-zA-Z0-9_.-]+$ ]] || fail "Ruta de $key no estándar."
  mkdir -p "$config/ssh"
  sudo -n cat -- "$path" > "$config/ssh/${path##*/}"
done
sed -i -e "s|^DB_PATH=.*|DB_PATH=$base/data/${db##*/}|" \
  -e "s|=/etc/jona-homelab/ssh/|=$config/ssh/|" "$config/panel.env"
[[ $(cat "$old/RELEASE_VERSION") == "$version" ]] || fail 'Cambió la instalación de origen.'
switching=1
sudo -n systemctl disable --now "$service"
if systemctl is-active --quiet "$service"; then fail 'El servicio anterior sigue activo.'; fi
backup="$base/backups/before-user-$version.tar.gz"
sudo -n tar -czf - -C /var/lib/jona-homelab . > "$backup"
tar -xzf "$backup" --no-same-owner --no-same-permissions -C "$base/data"
[[ -s "$base/data/${db##*/}" ]]
if sudo -n test -f /var/lib/jona-homelab/urls.json; then
  sudo -n cat /var/lib/jona-homelab/urls.json | cmp -s - "$base/data/urls.json"
fi
sudo -n cat "$db" | cmp -s - "$base/data/${db##*/}"
python3 - "$base/data/${db##*/}" <<'PY'
import sqlite3, sys
with sqlite3.connect("file:" + sys.argv[1] + "?mode=ro", uri=True) as db:
    if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
        raise SystemExit("SQLite no supera quick_check.")
PY
install -m 600 "$source_unit" "$unit"
systemctl --user daemon-reload
systemctl --user enable --now "$service"
healthy
systemctl --user is-active --quiet "$service"
systemctl --user is-enabled --quiet "$service"
echo "Migración completada: $version. Sistema anterior desactivado. Datos originales conservados."
