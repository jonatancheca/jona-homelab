<p align="center">
  <img src="public/favicon.svg" width="64" height="64" alt="Logo de Jona Homelab">
</p>

<h1 align="center">Jona Homelab</h1>

<p align="center"><strong>Tu homelab, a un clic.</strong></p>
<p align="center">Enciende tus equipos y controla su energía desde un panel web privado.</p>

<p align="center">
  <a href="#capturas">Capturas</a> ·
  <a href="#instalación">Instalación</a> ·
  <a href="companion/README.md">Guía de Companion</a> ·
  <a href="#desarrollo">Desarrollo</a>
</p>

Jona Homelab convierte un Ubuntu siempre encendido en el punto de control de los ordenadores de tu red. Abre el panel desde el móvil o el escritorio, consulta qué equipos responden y despiértalos con Wake-on-LAN. Con **Companion para Windows o CachyOS con KDE Plasma**, también puedes apagarlos, suspenderlos o hibernarlos.

## Capturas

### Tu red en una sola vista

![Panel web de Jona Homelab con equipos, estado de conexión, versión de Companion y acciones de encendido](docs/images/web-dashboard.png)

<table>
  <tr>
    <th>Companion para Windows</th>
    <th>Opciones de energía en la web</th>
  </tr>
  <tr>
    <td valign="top"><img src="docs/images/companion-windows.png" width="620" alt="Ventana nativa de Companion con emparejado, actividad del servidor, actualizaciones y diagnóstico"></td>
    <td valign="top"><img src="docs/images/web-power-options.png" width="400" alt="Confirmación de suspensión desde la web, con opciones de apagado, suspensión e hibernación"></td>
  </tr>
</table>

*Capturas de la aplicación con datos de demostración. Los nombres, direcciones y el código de emparejado son ficticios. La interfaz conserva sus textos actuales en inglés y español.*

## Qué puedes hacer

- **Guardar favoritos:** registra el nombre y la URL HTTP/HTTPS de tus servicios, edita o elimina sus accesos directos y ábrelos en otra pestaña. Puedes ordenarlos y desactivarlos desde «Gestionar favoritos». Cada carga del panel lee [urls.json](docs/urls.md) junto a la base de datos.
- **Despertar tus equipos:** envía Wake-on-LAN desde el navegador, también desde el móvil.
- **Consultar su estado:** comprueba conectividad y disponibilidad del control remoto; consulta cuándo se vio un equipo encendido por última vez.
- **Controlar Windows:** apaga, suspende o hiberna mediante Companion, con confirmación antes de ejecutar la acción.
- **Elegir cómo conectar:** usa Companion, una cuenta SSH restringida o solo Wake-on-LAN, según cada equipo.
- **Mantener Companion al día:** consulta su versión, solicita actualizaciones desde la web y genera diagnósticos desde su ventana.
- **Alojarlo en tu propia red:** panel Nuxt, SQLite integrada en Node y acceso remoto mediante Cloudflare Tunnel y Access.

## Cómo funciona

El navegador accede al dominio protegido por Cloudflare Access. Un Tunnel lo conecta con el panel alojado en Ubuntu; ese servidor envía los paquetes Wake-on-LAN y consulta los equipos dentro de su red local.

**El panel web** guarda dispositivos e historial en SQLite. **Companion** es un servicio para Windows 11 x64 y CachyOS x86_64 con una ventana en la bandeja del sistema: copias su código de emparejado en el panel y queda listo para recibir órdenes autenticadas. El servicio funciona aunque no haya una sesión iniciada.

| Método por equipo | Encender | Consultar estado | Control de energía |
| --- | --- | --- | --- |
| Companion | Wake-on-LAN | Ping y API de Companion | Apagar, suspender e hibernar |
| SSH | Wake-on-LAN | Ping y autenticación SSH | Apagar |
| Solo Wake-on-LAN | Wake-on-LAN | Ping, si guardas una dirección | No disponible |

El encendido depende del hardware y de su configuración. Suspensión e hibernación requieren estados compatibles y habilitados en Windows.

<details>
<summary>Cómo interpretar el estado de los equipos</summary>

**Packet sent** confirma que el sistema operativo aceptó el paquete UDP; no confirma que el equipo haya arrancado. **Online** indica una respuesta positiva de ping, SSH o Companion. **No response** no demuestra que esté apagado.

Si usas arranque dual, registra dos fichas con la misma MAC, por ejemplo **PC Linux** y **PC Windows**. Cada una conserva su configuración remota y su último envío. Wake-on-LAN despierta el mismo ordenador desde ambas y comparte una espera de 5 segundos. El gestor de arranque determina qué sistema se inicia. Si ambas fichas usan la misma IP, el ping puede mostrar ambas como **Online**. Con códigos de Companion distintos, solo el de la instalación arrancada podrá autenticarse.

El dato **Última vez visto encendido** se conserva en SQLite y se actualiza al comprobar el estado: cada 30 segundos mientras el panel está abierto o al refrescar manualmente. No es una monitorización continua en segundo plano. Enviar Wake-on-LAN no actualiza ese dato; cambiar la MAC o la dirección lo reinicia. Si nunca hubo una respuesta positiva, aparece **Sin registros**.

</details>

## Instalación

1. **Instala el panel en Ubuntu** desde un commit de `main`.
2. **Configura el dominio, Tunnel y Access** para acceder al panel de forma privada.
3. **Añade tus equipos** con nombre y MAC. Para controlar Windows, instala Companion y pega su código de emparejado; también puedes elegir SSH o solo Wake-on-LAN.

Para compilar en Ubuntu necesitas Git y Corepack con pnpm. El panel usa Node y SQLite; Companion es un ejecutable Go autocontenido, sin .NET. No se necesitan Docker, un servidor de base de datos independiente, Nginx ni PM2.

### Requisitos

- Ubuntu 26.04, Node **24 LTS ≥24.15**, `openssh-client`, `iputils-ping` y acceso a Internet para Cloudflare.
- Equipos en la misma subred IPv4, conectados por Ethernet, con alimentación y Wake-on-LAN habilitado en BIOS/UEFI y en el sistema operativo. Algunos equipos no despiertan desde apagado completo; revisa las opciones de ahorro de energía e inicio rápido del fabricante.
- Un dominio gestionado por Cloudflare, una aplicación Access y un Tunnel. No hay acceso directo por IP desde la LAN: usa el dominio protegido también desde casa.

<details>
<summary><strong>Instalar el panel en Ubuntu, paso a paso</strong></summary>

### 1. Preparar Node y compilar el panel

Instala Node 24 LTS desde la [distribución oficial de Node](https://nodejs.org/en/download). Comprueba `node --version` y `command -v node`. La unidad incluida usa `/usr/bin/node`; si la ruta difiere, sustituye **solo `ExecStart`** por la ruta absoluta del binario de Node del sistema. Evita instalaciones bajo el directorio personal: el servicio no tiene acceso a `/home`.

Para la **primera instalación**, desde una copia limpia del repositorio en Ubuntu, selecciona el commit de `main` y compila sin sudo. Si el panel ya está instalado, sigue [Actualizaciones y rollback](#actualizaciones-y-rollback).

```sh
set -e
version="main-$(git rev-parse HEAD | cut -c1-12)"
bash deploy/package.sh "$version"
(cd artifacts && sha256sum --check jona-homelab.tar.gz.sha256)
```

### 2. Usuario, archivos y configuración

```sh
umask 077
base="$HOME/.local/share/jona-homelab"
config="$HOME/.config/jona-homelab"
test ! -e "$base" && test ! -e "$config" || exit 1
mkdir -p "$base/releases/$version" "$base/data" "$base/backups" "$config" "$HOME/.config/systemd/user"
tar -xzf artifacts/jona-homelab.tar.gz -C "$base/releases/$version" --no-same-owner --no-same-permissions
ln -s "releases/$version" "$base/current"
install -m 0600 "$base/current/deploy/homelab.env.example" "$config/panel.env"
install -m 0600 "$base/current/deploy/jona-homelab.service" "$HOME/.config/systemd/user/"
nano "$config/panel.env"
loginctl show-user "$USER" -p Linger
```

La unidad se ejecuta en el gestor systemd del usuario que despliega. Comprueba que `Linger=yes` para que arranque sin sesión iniciada. Si hace falta, un administrador puede activarlo con `loginctl enable-linger jona`. La unidad usa espacios de nombres de usuario para exponer solo la versión activa, los archivos SSH configurados y el directorio de datos dentro del perfil.

Usa rutas absolutas en `panel.env`. Ajusta el ejemplo a tu directorio personal. `DB_PATH` debe estar en `~/.local/share/jona-homelab/data/` junto a los favoritos y fuera de las versiones.

`WOL_BROADCAST` vale `255.255.255.255` por defecto. Si el servidor tiene varias interfaces, establece el broadcast correcto de la subred y `WOL_SOURCE_IP` con la IP IPv4 local de la interfaz LAN; puedes consultarlos con `ip -4 addr`. No pongas `eth0` en esa variable. `WOL_PORT` vale `9`. No abras ni reenvíes ese puerto desde Internet.

`SSH_IDENTITY_FILE` y `SSH_KNOWN_HOSTS_FILE` deben ser rutas absolutas y configurarse juntas. Si se omiten, ping sigue disponible, pero SSH y apagado quedan desactivados. El servicio nunca acepta una clave de host desconocida ni usa contraseña.

### 3. Arrancar y comprobar

```sh
systemctl --user daemon-reload
systemctl --user enable --now jona-homelab
systemctl --user status jona-homelab --no-pager
curl --fail http://127.0.0.1:3000/api/health
curl -i http://127.0.0.1:3000/api/devices
journalctl --user -u jona-homelab -n 50 --no-pager
```

La salud debe responder 200 y la consulta directa de equipos, 200 cuando se realiza localmente en el Ubuntu. Comprueba en el navegador que un usuario autorizado entra y otro queda bloqueado por Access. Registra una MAC real y envía un paquete solo cuando quieras despertar ese ordenador.

El servicio funciona sin root, sin capacidades especiales y con el sistema de archivos de solo lectura salvo su estado y directorio temporal. No actives `PrivateNetwork=true`: impediría alcanzar la LAN. No actives `MemoryDenyWriteExecute=true`: impediría el JIT de Node.

</details>

<details>
<summary><strong>Configurar Companion, SSH o solo Wake-on-LAN</strong></summary>

### Opción recomendada: Jona Homelab Companion

**CachyOS con KDE Plasma (x86_64)** dispone de un paquete nativo con servicio systemd y bandeja Qt. Sigue la [guía de instalación y emparejado](companion/cachyos/README.md). Las instrucciones de ZIP y PowerShell de esta sección corresponden a Windows.

Descarga `jona-homelab-companion-win-x64.zip` y su `.sha256` desde la [última publicación de Companion](https://github.com/jonatancheca/jona-homelab/releases/latest). Verifica el checksum, extrae el ZIP y ejecuta `install.ps1` como administrador. El instalador crea el servicio automático, la tarea de bandeja, el firewall del perfil privado (TCP 47654) y el estado protegido en `C:\ProgramData\JonaHomelabCompanion`.

El instalador comprueba la API antes de confirmar éxito. Para investigar problemas, pulsa **Generate diagnostics** en la bandeja o ejecuta `diagnostics.ps1` desde el paquete: genera un ZIP en la subcarpeta `diagnostics` junto a la app con trazas rotativas, estado, firewall y eventos, sin incluir el código de emparejado ni `config.json`. Consulta [la guía del Companion](companion/README.md) para instalar, probar y compartir el diagnóstico.

Abre la bandeja, copia el código `jhcp1_...` y edita el equipo en el panel: selecciona `Companion`, pega el código y guarda. El código no aparece en `GET /api/devices`; para cambiarlo, rota el código en la bandeja y vuelve a pegarlo. La API firma solicitudes y respuestas con HMAC, rechaza nonces repetidos y solo acepta clientes IPv4 privados.

Además del apagado, Companion permite suspender e hibernar cuando Windows admite esos estados; SSH conserva solo el apagado.

Los clientes publicados comprueban versiones de Companion al arrancar y cada 24 horas. Los paquetes locales se actualizan de forma manual. El actualizador de los clientes publicados descarga el ZIP por HTTPS, valida versión, checksum, rutas y archivos requeridos, y hace rollback automático si la versión nueva no supera `/health`. La bandeja muestra el código de emparejado y la última llamada autenticada del servidor; usa `Start-ScheduledTask -TaskName JonaHomelabCompanionTray` para relanzarla sin dejar una consola abierta. Desinstala con `uninstall.ps1`; la configuración queda preservada salvo usar `-PurgeData`. El paquete no tiene firma Authenticode y SmartScreen puede mostrar un aviso.

### Alternativa SSH

Reserva una IPv4 privada para cada PC en DHCP. En Ubuntu crea una clave exclusiva, sin frase de paso, legible solo por el servicio:

```sh
install -d -m 0700 $HOME/.config/jona-homelab/ssh
ssh-keygen -t ed25519 -N '' -f $HOME/.config/jona-homelab/ssh/id_ed25519
cat $HOME/.config/jona-homelab/ssh/id_ed25519.pub
```

En cada Windows 11 Pro o Home, copia juntos `deploy/windows/setup-remote-shutdown.ps1` y `deploy/windows/jona-homelab-command.ps1`. Ejecuta PowerShell como administrador y pega esa clave pública:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\setup-remote-shutdown.ps1 -PublicKey 'ssh-ed25519 AAAA...'
ssh-keygen -lf C:\ProgramData\ssh\ssh_host_ed25519_key.pub
```

El script instala y arranca OpenSSH Server si hace falta, crea `jona-homelab-remote` como cuenta administradora dedicada con contraseña aleatoria no mostrada y limita sus sesiones a tres comandos: estado, apagado seguro y apagado forzado. Desactiva contraseña, TTY y forwarding para esa cuenta. Conserva un backup fechado de `sshd_config` y restaura el original si la validación falla.

Desde Ubuntu recoge claves de host de todos los PC en un temporal. **Compara cada huella con la mostrada localmente en su Windows antes de instalar el archivo**; `ssh-keyscan` por sí solo no autentica el equipo.

```sh
ssh-keyscan -t ed25519 192.168.1.25 192.168.1.26 > /tmp/jona-homelab-known-hosts
ssh-keygen -lf /tmp/jona-homelab-known-hosts
install -m 0600 /tmp/jona-homelab-known-hosts $HOME/.config/jona-homelab/ssh/known_hosts
ssh -T -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$HOME/.config/jona-homelab/ssh/known_hosts -i $HOME/.config/jona-homelab/ssh/id_ed25519 jona-homelab-remote@192.168.1.25 status
```

La última orden debe responder `ready`. Repite la prueba para cada IP. Configura las tres variables SSH en `~/.config/jona-homelab/panel.env`, reinicia servicio y edita cada equipo desde panel para guardar IPv4 y usuario. El apagado seguro ejecuta `shutdown.exe /s /t 0`; el forzado añade `/f` y puede perder trabajo no guardado.

### Solo Wake-on-LAN

Si un PC no tiene Companion ni SSH, selecciona `Wake-on-LAN only` al registrarlo. Solo necesita nombre y MAC; la dirección es opcional. Si guardas una IPv4 privada o nombre de máquina, el panel puede comprobar el ping, pero no habilita apagado remoto. Sin dirección, el equipo sigue disponible para enviarle paquetes Wake-on-LAN, sin comprobación de estado de red.

</details>

## Actualizaciones y rollback

<details>
<summary><strong>Actualizar el panel y recuperar una versión anterior</strong></summary>

Si ya tienes el servicio de sistema antiguo en Ubuntu, ejecuta una sola vez `bash deploy/migrate-user.sh` en la sesión SSH del usuario de destino, desde una copia del repositorio. Usa sudo para acceder a la instalación anterior y detenerla. Mantiene el código activo, copia configuración, claves SSH configuradas, SQLite y favoritos, y valida los datos antes de habilitar la unidad de usuario. Conserva los originales y recupera el servicio anterior si falla la activación. No arranques ambas unidades a la vez.

Los despliegues posteriores usan SSH y `systemctl --user` sin sudo. Un push a `main` no despliega el panel. El servidor necesita Node 24, Corepack y `flock`. Desde una copia limpia de `main`, con SSH configurado para `homelab01`, ejecuta los siguientes comandos.

```sh
pnpm run deploy --check
pnpm run deploy
```

El primer comando prueba el instalador con datos simulados y consulta la versión y la salud del servicio. El segundo envía con `git archive` el commit exacto de `origin/main`, instala las dependencias con el lockfile, ejecuta las validaciones y compila en un directorio temporal de Ubuntu como usuario normal. Si la rama remota avanza durante la compilación, el proceso se detiene antes de instalar.

El instalador `deploy/update.sh` recibe el paquete local, su SHA256 y la versión esperada. Con el bloqueo adquirido verifica el contenido antes de detener el servicio, hace una copia completa de `~/.local/share/jona-homelab/data`, instala en `~/.local/share/jona-homelab/releases/main-<sha>` y cambia el enlace `current` de forma atómica. Conserva la configuración, las versiones anteriores y las copias de seguridad. Tras arrancar comprueba la versión activa y `/api/health`. La carpeta local `releases` mantiene el historial para rollback y no requiere GitHub Releases.

Si la nueva versión no arranca o no supera la comprobación, el instalador detiene intento, conserva datos fallidos bajo `~/.local/share/jona-homelab/backups/failed-data-*`, restaura backup de SQLite y enlace anterior, y comprueba de nuevo servicio antiguo. El comando devuelve error aunque rollback termine correctamente, para que fallo original sea visible.

Para rollback manual, detén servicio, aparta primero directorio de datos actual completo, restaura backup compatible, apunta `current` a release anterior y arranca. No ejecutes versión antigua sobre esquema nuevo. Esta versión rechaza esquemas desconocidos y no los degrada.

</details>

## Copia y restauración

<details>
<summary><strong>Crear y restaurar una copia consistente</strong></summary>

La base usa WAL. No copies solo el archivo principal mientras el servicio está activo. Para una copia sencilla y consistente, detén primero la aplicación:

```sh
umask 077
base="$HOME/.local/share/jona-homelab"
mkdir -p "$base/backups"
systemctl --user stop jona-homelab
tar -czf "$base/backups/copia-$(date +%Y%m%d-%H%M%S).tar.gz" -C "$base" data
systemctl --user start jona-homelab
```

Usa un nombre de copia nuevo cada vez y guarda también `~/.config/jona-homelab/panel.env` mediante un medio privado. La copia incluye los archivos WAL/SHM si existen.

Para restaurar, detén la aplicación. **Aparta primero el directorio de datos actual completo** a una ubicación privada de recuperación; no mezcles una base restaurada con archivos WAL antiguos. Extrae la copia de usuario en `~/.local/share/jona-homelab/` con el usuario del servicio y permisos 0700 para el directorio `data` y 0600 para sus archivos. La copia inicial `before-user-*` contiene los archivos directamente y se extrae dentro de `data/`. Arranca y comprueba los equipos. Conserva los datos apartados hasta confirmar la restauración.

</details>

## Desarrollo

Esta sección reúne el entorno local, las pruebas, la compilación y la API. Para instalar la aplicación en Ubuntu, sigue [Instalación](#instalación).

### Entorno local

Con Node **24 LTS ≥24.15** y pnpm **11.2.0**:

```sh
pnpm install --frozen-lockfile
cp .env.example .env
pnpm dev
```

Abre <http://127.0.0.1:3000>. En PowerShell, usa `Copy-Item .env.example .env` en lugar de `cp` si lo prefieres. No sobrescribas un `.env` existente sin revisarlo.

Durante el desarrollo, el servidor escucha en `127.0.0.1:3000` por defecto. No uses un servidor de desarrollo como origen de un Tunnel.

**El botón Encender en desarrollo envía paquetes reales según `.env`.** Para pruebas sin tocar tu LAN, configura `WOL_BROADCAST=127.0.0.1` y `WOL_SOURCE_IP=127.0.0.1`, o ejecuta los tests aislados.

SQLite usa `node:sqlite`; las actualizaciones de Node deben pasar las pruebas del proyecto. Si ya hay un servidor en el puerto 3000, reutilízalo.

### Pruebas y validación

Comprobaciones habituales:

```sh
pnpm test
pnpm lint
pnpm typecheck
```

Pruebas de navegador, con Chromium instalado:

```sh
pnpm exec playwright install chromium
pnpm test:e2e
```

Los tests unitarios verifican MAC, CRUD, migraciones, estados, comandos SSH, errores y límites. Los E2E levantan una instancia aislada en loopback, con una SQLite temporal, y mandan UDP exclusivamente a loopback. No ejecutan apagados reales. Playwright y las herramientas de desarrollo **no se despliegan** al Ubuntu de producción.

Detén `pnpm dev` antes de ejecutar los E2E: Nuxt no admite dos servidores de desarrollo simultáneos sobre este mismo proyecto. Los tests usan los puertos 3123 (E2E) y 3124 (producción), que deben estar libres.

### Compilar y validar producción

La compilación se ejecuta cuando se quiere preparar o comprobar un artefacto de producción; no es necesaria para arrancar el entorno local.

```sh
pnpm build
pnpm test:production
```

El test de producción arranca el resultado compilado y comprueba el acceso local detrás del Tunnel y el rechazo del bypass.

Para crear el paquete completo en Ubuntu, sigue [Instalación](#instalación).

### Desarrollar Companion

El workflow `Publish Companion` se ejecuta en `main` cuando cambian `companion/`, su prueba de CachyOS o el propio workflow. También admite ejecución manual desde GitHub Actions. Prueba Windows y CachyOS, genera ambos paquetes con sus SHA256 y los publica en GitHub Releases. El panel se despliega por separado mediante SSH.

Con Go instalado, genera el ZIP Windows y su SHA256 sin compilar la web:

```powershell
.\companion\package.ps1
```

Los archivos quedan en `artifacts/`. Las compilaciones locales se instalan manualmente. La ficha de CachyOS permite activar las actualizaciones automáticas instalando el paquete publicado. Consulta la [guía de Companion](companion/README.md#pruebas-sin-apagar-el-pc) para probarlo con apagado, suspensión e hibernación simulados, sin instalar el servicio ni modificar el firewall.

Windows y CachyOS tienen contadores independientes en `companion/VERSION`. El panel y cada Companion comparan la versión instalada con la publicada para ese sistema. Un cambio exclusivo del panel conserva ambas versiones. La etiqueta `main-<commit>` identifica la publicación para descargar, verificar y restaurar los paquetes.

### API

<details>
<summary><strong>Rutas, contratos y errores</strong></summary>

Cloudflare Access debe proteger todas las rutas de negocio. El backend no valida JWT ni cabeceras de origen; las mutaciones requieren `Content-Type: application/json` y un JSON de hasta 4096 bytes. No se habilita CORS. Para `DELETE` y `wake`, envía `{}`.

| Método y ruta | Entrada / resultado |
| --- | --- |
| `GET /api/devices` | Lista de equipos |
| `POST /api/devices` | Nombre, MAC, método `ssh`, `companion` o `none`; `address` privada opcional solo con `none`; `sshUser` o `companionCode` según método; 201 |
| `PATCH /api/devices/:id` | Campos completos; código Companion vacío conserva el existente; 200 |
| `DELETE /api/devices/:id` | `{}`; 204 |
| `POST /api/devices/:id/wake` | `{}`; mensaje de envío, equipo y `retryAfter` |
| `GET /api/devices/status` | `networkReachable`, `remoteReady`, `remoteMethod`, `checkedAt`, `lastSeenAt` y estado de Companion por equipo |
| `POST /api/devices/:id/update` | `{}`; solicita actualizar Companion a la release publicada compatible |
| `POST /api/devices/:id/shutdown` | `{ "force": false }`; aceptación y `retryAfter` |
| `POST /api/devices/:id/power` | `{ "action": "shutdown"/"sleep"/"hibernate", "force": false }`; suspensión e hibernación requieren Companion actualizado, comparten cooldown con apagado |
| `GET /api/session` | Modo `development` o `access`, sin datos de identidad |
| `GET /api/health` | Salud mínima, sin datos privados |

Los equipos contienen `id`, `name`, `mac`, `address`, `sshUser`, `remoteMethod`, `companionConfigured`, `createdAt`, `updatedAt`, `lastSentAt` y `lastSeenAt` (ISO UTC o `null`). `remoteMethod: "none"` significa solo Wake-on-LAN: no ejecuta SSH ni Companion y rechaza apagado remoto. El secreto Companion nunca se serializa. Filas anteriores conservan método SSH hasta editarlas. Los errores usan 400/413/415 para entrada inválida, 404 para equipo inexistente, 409 para conflictos, 429 para enfriamiento, 502 para fallo remoto y 503 cuando el transporte no está configurado. Los 429 incluyen `Retry-After`. La espera de encendido se guarda por MAC y la de apagado por ficha. Durante la espera de encendido, `GET /api/devices` incluye `wakeRetryAfterMs` con los milisegundos restantes en cada ficha afectada. No hay reintentos automáticos.

</details>

### Fuentes técnicas

- [Despliegue Nuxt en Node](https://nuxt.com/docs/4.x/getting-started/deployment).
- [SQLite integrado, Node 24.15](https://nodejs.org/en/blog/release/v24.15.0).
- [Formato Wake-on-LAN en Ubuntu](https://manpages.ubuntu.com/manpages/resolute/man1/wakeonlan.1.html).
- [Configuración de OpenSSH Server en Windows](https://learn.microsoft.com/windows-server/administration/openssh/openssh-server-configuration).
- [Autenticación por clave de OpenSSH en Windows](https://learn.microsoft.com/windows-server/administration/openssh/openssh_keymanagement).
- [Comando `shutdown` de Windows](https://learn.microsoft.com/windows-server/administration/windows-commands/shutdown).
