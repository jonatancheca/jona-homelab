#!/usr/bin/env bash

set -Eeuo pipefail
IFS=$'\n\t'

INSTALL_ROOT="$HOME/.local/share/jona-homelab"
DATA_ROOT="$INSTALL_ROOT/data"
BACKUP_ROOT="$INSTALL_ROOT/backups"
SERVICE='jona-homelab'
HEALTH_URL='http://127.0.0.1:3000/api/health'
PACKAGE_DIR=''
VERSION=''

ARCHIVE_NAME='jona-homelab.tar.gz'
CHECKSUM_NAME='jona-homelab.tar.gz.sha256'

TEMP_DIRECTORY=''
OLD_RELEASE=''
NEW_RELEASE=''
BACKUP_FILE=''
FAILED_DATA_DIRECTORY=''
SERVICE_STOPPED=0
LINK_SWITCHED=0
NEW_SERVICE_ATTEMPTED=0
UPDATE_SUCCEEDED=0

usage() {
  cat <<'EOF'
Uso: update.sh --package-dir RUTA --version main-<sha> [opciones]

Opciones:
  --install-root RUTA  Instalación (por defecto: ~/.local/share/jona-homelab)
  --data-root RUTA     Datos persistentes (por defecto: ~/.local/share/jona-homelab/data)
  --backup-root RUTA   Backups (por defecto: ~/.local/share/jona-homelab/backups)
  --service NOMBRE     Unidad systemd (por defecto: jona-homelab)
  --health-url URL     Health check (por defecto: http://127.0.0.1:3000/api/health)
  --package-dir RUTA   Directorio local del paquete y su SHA256
  --version VERSION    Identificador exacto del commit que se va a instalar
  --help               Mostrar ayuda
EOF
}

fail() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

require_value() {
  local option=$1
  local value=${2-}
  [[ -n "$value" ]] || fail "$option requiere un valor."
}

parse_arguments() {
  while (($#)); do
    case "$1" in
      --install-root)
        require_value "$1" "${2-}"
        INSTALL_ROOT=$2
        shift 2
        ;;
      --data-root)
        require_value "$1" "${2-}"
        DATA_ROOT=$2
        shift 2
        ;;
      --backup-root)
        require_value "$1" "${2-}"
        BACKUP_ROOT=$2
        shift 2
        ;;
      --service)
        require_value "$1" "${2-}"
        SERVICE=$2
        shift 2
        ;;
      --health-url)
        require_value "$1" "${2-}"
        HEALTH_URL=$2
        shift 2
        ;;
      --package-dir)
        require_value "$1" "${2-}"
        PACKAGE_DIR=$2
        shift 2
        ;;
      --version)
        require_value "$1" "${2-}"
        VERSION=$2
        shift 2
        ;;
      --help|-h)
        usage
        exit 0
        ;;
      *) fail "Opción desconocida: $1" ;;
    esac
  done
}

require_commands() {
  local command
  for command in awk basename cat chmod curl date dirname find flock grep install ln mkdir mktemp mv readlink rm sha256sum sleep systemctl tar; do
    command -v "$command" >/dev/null 2>&1 || fail "Falta comando requerido: $command"
  done
}

canonical_existing_directory() {
  local path=$1
  [[ "$path" == /* ]] || fail "Ruta debe ser absoluta: $path"
  [[ -d "$path" ]] || fail "No existe directorio: $path"
  [[ ! -L "$path" ]] || fail "No se admite enlace como directorio raíz: $path"
  readlink -f -- "$path"
}

assert_direct_child() {
  local child=$1
  local parent=$2
  [[ "$(dirname -- "$child")" == "$parent" ]] || fail "Ruta fuera de directorio permitido: $child"
}

validate_archive() {
  local archive=$1
  local checksum=$2
  local version=$3
  local entries_file=$4
  local normalized_file=$5
  local details_file=$6
  local expected_hash actual_hash entry clean type

  expected_hash=$(awk 'NR == 1 { print toupper($1) }' "$checksum")
  [[ "$expected_hash" =~ ^[A-F0-9]{64}$ ]] || fail 'Checksum local no válido.'
  actual_hash=$(sha256sum "$archive" | awk '{ print toupper($1) }')
  [[ "$actual_hash" == "$expected_hash" ]] || fail "Checksum de $ARCHIVE_NAME no coincide."

  tar -tzf "$archive" > "$entries_file"
  : > "$normalized_file"
  while IFS= read -r entry; do
    clean=${entry#./}
    [[ -z "$clean" ]] && continue
    [[ "$clean" != /* ]] || fail "Ruta absoluta dentro del artefacto: $entry"
    [[ "/$clean/" != *'/../'* ]] || fail "Ruta fuera del artefacto: $entry"
    printf '%s\n' "$clean" >> "$normalized_file"
  done < "$entries_file"

  LC_ALL=C tar -tzvf "$archive" > "$details_file"
  while IFS= read -r entry; do
    type=${entry:0:1}
    [[ "$type" == '-' || "$type" == 'd' ]] || fail 'Artefacto contiene enlaces o entradas especiales.'
  done < "$details_file"

  local required
  for required in \
    RELEASE_VERSION \
    server/index.mjs \
    README.md \
    deploy/homelab.env.example \
    deploy/jona-homelab.service; do
    grep -Fxq "$required" "$normalized_file" || fail "Artefacto no contiene $required."
  done

  mkdir -m 0755 "$TEMP_DIRECTORY/extracted"
  tar -xzf "$archive" --directory "$TEMP_DIRECTORY/extracted" --no-same-owner --no-same-permissions
  [[ -z "$(find "$TEMP_DIRECTORY/extracted" -type l -print -quit)" ]] || fail 'Artefacto extraído contiene enlaces.'
  [[ "$(cat "$TEMP_DIRECTORY/extracted/RELEASE_VERSION")" == "$version" ]] || fail 'RELEASE_VERSION no coincide con el commit solicitado.'
  chmod -R a+rX "$TEMP_DIRECTORY/extracted"
}

wait_for_health() {
  local response attempt
  for ((attempt = 1; attempt <= 120; attempt++)); do
    if response=$(curl --fail --silent --show-error --max-time 3 "$HEALTH_URL" 2>/dev/null) \
      && [[ "$response" =~ \"status\"[[:space:]]*:[[:space:]]*\"ok\" ]]; then
      return 0
    fi
    sleep 0.5
  done
  return 1
}

switch_current_link() {
  local target=$1
  local pending_link="$INSTALL_ROOT/.current-$OPERATION_ID"
  assert_direct_child "$pending_link" "$INSTALL_ROOT"
  [[ ! -e "$pending_link" && ! -L "$pending_link" ]] || fail "Enlace temporal ya existe: $pending_link"
  ln -s -- "$target" "$pending_link"
  if ! mv -Tf -- "$pending_link" "$INSTALL_ROOT/current"; then
    rm -f -- "$pending_link"
    return 1
  fi
}

restore_after_failure() {
  local restored=0
  set +e
  printf 'Actualización falló; iniciando rollback.\n' >&2

  if ((NEW_SERVICE_ATTEMPTED)); then
    if ! systemctl --user stop "$SERVICE" >/dev/null 2>&1 \
      || systemctl --user is-active --quiet "$SERVICE"; then
      printf 'Rollback: servicio nuevo no se pudo detener; datos no modificados.\n' >&2
      return 1
    fi
  fi

  if ((NEW_SERVICE_ATTEMPTED)) && [[ -n "$BACKUP_FILE" && -f "$BACKUP_FILE" ]]; then
    if [[ -d "$DATA_ROOT" ]]; then
      if ! mv -- "$DATA_ROOT" "$FAILED_DATA_DIRECTORY"; then
        printf 'Rollback: no se pudo conservar datos fallidos en %s.\n' "$FAILED_DATA_DIRECTORY" >&2
        return 1
      fi
    fi
    if ! tar -xzf "$BACKUP_FILE" --directory "$(dirname -- "$DATA_ROOT")" --no-same-owner; then
      printf 'Rollback: no se pudo restaurar backup %s.\n' "$BACKUP_FILE" >&2
      return 1
    fi
  fi

  if ((LINK_SWITCHED)); then
    if ! switch_current_link "$OLD_RELEASE"; then
      printf 'Rollback: no se pudo restaurar enlace current.\n' >&2
      return 1
    fi
  fi

  if ((SERVICE_STOPPED)); then
    if systemctl --user start "$SERVICE" && wait_for_health; then
      restored=1
    fi
  else
    restored=1
  fi

  if ((restored)); then
    printf 'Rollback completado. Backup: %s\n' "${BACKUP_FILE:-no creado}" >&2
    [[ -n "$FAILED_DATA_DIRECTORY" && -d "$FAILED_DATA_DIRECTORY" ]] \
      && printf 'Datos fallidos conservados: %s\n' "$FAILED_DATA_DIRECTORY" >&2
    return 0
  fi

  printf 'Rollback incompleto; servicio anterior no superó health check.\n' >&2
  return 1
}

cleanup() {
  local status=$?
  trap - EXIT INT TERM

  if ((status != 0 && UPDATE_SUCCEEDED == 0 && SERVICE_STOPPED == 1)); then
    restore_after_failure || true
  fi

  if [[ -n "$TEMP_DIRECTORY" && -d "$TEMP_DIRECTORY" ]]; then
    if [[ "$(dirname -- "$TEMP_DIRECTORY")" == "$INSTALL_ROOT" && "$(basename -- "$TEMP_DIRECTORY")" == .update-* ]]; then
      rm -rf --one-file-system -- "$TEMP_DIRECTORY"
    else
      printf 'No se limpia ruta temporal inesperada: %s\n' "$TEMP_DIRECTORY" >&2
    fi
  fi
  exit "$status"
}

main() {
  parse_arguments "$@"
  [[ $EUID -ne 0 ]] || fail 'Ejecuta el instalador como usuario, sin sudo.'
  umask 077
  require_commands
  local version=$VERSION
  [[ "$version" =~ ^main-[0-9a-f]{12}$ ]] || fail 'Versión de despliegue no válida.'
  PACKAGE_DIR=$(canonical_existing_directory "$PACKAGE_DIR")

  [[ "$SERVICE" =~ ^[A-Za-z0-9_.@-]+$ ]] || fail 'Nombre de servicio no válido.'
  if [[ "$HEALTH_URL" =~ ^http://(127\.0\.0\.1|localhost):([0-9]{1,5})(/[^[:space:]]*)?$ ]]; then
    local health_port=${BASH_REMATCH[2]}
    ((health_port >= 1 && health_port <= 65535)) || fail 'Puerto de health-url no válido.'
  else
    fail 'health-url debe usar HTTP sobre loopback.'
  fi

  INSTALL_ROOT=$(canonical_existing_directory "$INSTALL_ROOT")
  DATA_ROOT=$(canonical_existing_directory "$DATA_ROOT")
  [[ "$INSTALL_ROOT" != '/' && "$DATA_ROOT" != '/' ]] || fail 'No se admite raíz del sistema.'

  [[ "$BACKUP_ROOT" == /* && "$BACKUP_ROOT" != '/' ]] || fail 'backup-root debe ser ruta absoluta concreta.'
  [[ ! -L "$BACKUP_ROOT" ]] || fail "No se admite enlace como backup-root: $BACKUP_ROOT"
  install -d -m 0700 -- "$BACKUP_ROOT"
  BACKUP_ROOT=$(canonical_existing_directory "$BACKUP_ROOT")
  [[ "$BACKUP_ROOT" != "$DATA_ROOT" && "$BACKUP_ROOT" != "$DATA_ROOT"/* ]] \
    || fail 'backup-root no puede estar dentro de data-root.'

  exec 9>"$INSTALL_ROOT/.deploy.lock"
  flock --wait 900 9 || fail 'Hay otro despliegue en curso.'

  local releases_root="$INSTALL_ROOT/releases"
  releases_root=$(canonical_existing_directory "$releases_root")
  [[ -L "$INSTALL_ROOT/current" ]] || fail 'current debe ser un enlace simbólico.'
  OLD_RELEASE=$(readlink -f -- "$INSTALL_ROOT/current")
  [[ -d "$OLD_RELEASE" ]] || fail 'current no apunta a una release válida.'
  assert_direct_child "$OLD_RELEASE" "$releases_root"

  systemctl --user is-active --quiet "$SERVICE" || fail "Servicio no está activo: $SERVICE"

  trap cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  TEMP_DIRECTORY=$(mktemp -d "$INSTALL_ROOT/.update-XXXXXXXX")
  assert_direct_child "$TEMP_DIRECTORY" "$INSTALL_ROOT"
  local current_version=''
  [[ -f "$OLD_RELEASE/RELEASE_VERSION" ]] && current_version=$(cat "$OLD_RELEASE/RELEASE_VERSION")
  if [[ "$current_version" == "$version" ]]; then
    printf 'Ya está instalada la versión solicitada: %s\n' "$version"
    UPDATE_SUCCEEDED=1
    return 0
  fi

  NEW_RELEASE="$releases_root/$version"
  assert_direct_child "$NEW_RELEASE" "$releases_root"
  [[ ! -e "$NEW_RELEASE" ]] || fail "Release ya existe y no está activa: $NEW_RELEASE"

  local archive="$TEMP_DIRECTORY/$ARCHIVE_NAME"
  local checksum="$TEMP_DIRECTORY/$CHECKSUM_NAME"
  install -m 0600 -- "$PACKAGE_DIR/$ARCHIVE_NAME" "$archive"
  install -m 0600 -- "$PACKAGE_DIR/$CHECKSUM_NAME" "$checksum"
  validate_archive "$archive" "$checksum" "$version" \
    "$TEMP_DIRECTORY/archive.entries" "$TEMP_DIRECTORY/archive.normalized" "$TEMP_DIRECTORY/archive.details"

  printf 'Deteniendo %s y creando backup...\n' "$SERVICE"
  SERVICE_STOPPED=1
  systemctl --user stop "$SERVICE"
  systemctl --user is-active --quiet "$SERVICE" && fail "Servicio no se detuvo: $SERVICE"

  local timestamp data_parent data_name
  timestamp=$(date -u +%Y%m%dT%H%M%SZ)
  data_parent=$(dirname -- "$DATA_ROOT")
  data_name=$(basename -- "$DATA_ROOT")
  BACKUP_FILE="$BACKUP_ROOT/${version}-${timestamp}-${OPERATION_ID}.tar.gz"
  FAILED_DATA_DIRECTORY="$BACKUP_ROOT/failed-data-${version}-${timestamp}-${OPERATION_ID}"
  assert_direct_child "$BACKUP_FILE" "$BACKUP_ROOT"
  assert_direct_child "$FAILED_DATA_DIRECTORY" "$BACKUP_ROOT"
  tar -czf "$BACKUP_FILE" --directory "$data_parent" "$data_name"
  chmod 0600 "$BACKUP_FILE"

  mv -- "$TEMP_DIRECTORY/extracted" "$NEW_RELEASE"
  switch_current_link "$NEW_RELEASE"
  LINK_SWITCHED=1
  NEW_SERVICE_ATTEMPTED=1
  printf 'Arrancando nueva versión y aplicando migraciones de base de datos...\n'
  systemctl --user start "$SERVICE"
  wait_for_health || fail "Nueva versión no respondió correctamente en $HEALTH_URL"

  [[ "$(cat "$INSTALL_ROOT/current/RELEASE_VERSION")" == "$version" ]] || fail 'Versión activa inesperada.'
  UPDATE_SUCCEEDED=1
  SERVICE_STOPPED=0
  printf 'Actualización completada: %s\n' "$version"
  printf 'Backup conservado: %s\n' "$BACKUP_FILE"
}

OPERATION_ID="$(date -u +%Y%m%d%H%M%S)-$$-$RANDOM"
main "$@"
