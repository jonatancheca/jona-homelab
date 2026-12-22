# Instrucciones del repositorio

- Sé muy escueto.
- Usa siempre la skill `/caveman`.
- Pregunta solo dudas que cambien materialmente el alcance.
- "Haz la issue N" autoriza inspección, implementación, validación, commit, push y cierre; no pidas confirmación adicional.
- Trabaja siempre en la rama actual. Crea o cambia de rama solo cuando se pida expresamente.
- Tras validar cualquier cambio realizado, haz siempre commit y push a la rama actual. Incluye solo los cambios de la tarea.
- Al modificar Companion, incrementa una vez por sesión el contador de cada plataforma afectada en `companion/VERSION` (`1.99` pasa a `1.100`), aunque no hagas commit. Un cambio compartido incrementa ambos. Un cambio exclusivo del panel conserva ambos. Este archivo es la fuente única de versiones visibles. Usa `main-<commit>` para identificar el paquete durante la instalación y el rollback.


## Validación

- No ejecutes `pnpm build` salvo petición explícita del usuario, si has de ejecutarlo hazlo en una sesión controlada con timeout amplio (mínimo 15 minutos). Nunca les apliques el límite de 60 segundos del arranque web ni los canceles por falta temporal de salida.
- Tras cambios de código, ejecuta `pnpm lint`. 
- Si `pnpm lint` supera 60 segundos, déjalo continuar y revisa después si existen directorios raíz inesperados o artefactos generados que ESLint esté recorriendo.
- Para validar la aplicación, usa `pnpm dev` y comprobaciones reales en navegador.
- Antes de arrancar, comprueba si `http://localhost:3000` ya responde y reutiliza ese servidor.
- Si no responde, ejecuta siempre `pnpm dev` directamente en una sesión persistente controlada. No uses `Start-Process` ni otro lanzador en segundo plano: puede quedar bloqueado por política.
- Ejecuta exactamente `pnpm dev`; no añadas `-- --port 3000`, porque el script ya configura el servidor y esos argumentos pueden interpretarse como un directorio raíz.
- Espera HTTP 200 durante un máximo de 60 segundos. Este límite solo corresponde a la comprobación de arranque web.
- No esperes a que `pnpm dev` termine: es un servidor persistente, no un comando de validación finito.
- No permitas que Nuxt cambie silenciosamente al puerto 3001.
- Detén únicamente procesos iniciados durante la tarea.
- Para cambios responsive del editor, valida 320 px y 390 px sin overflow horizontal.

## Actualizar producción en `homelab01`

1. Comprueba `gh auth status --active`. Si la sesión ha caducado, para y pide renovarla. Consulta la versión instalada con `ssh homelab01 'cat /opt/jona-homelab/current/RELEASE_VERSION'`.
2. Para publicar cambios del panel, valida y sube solo los cambios solicitados a `origin/main`. El push activa `Release app` (`.github/workflows/release.yml`). Si el commit ya está en `main`, reutiliza su ejecución. Si hace falta lanzarla de nuevo, usa `gh workflow run release.yml --ref main`.
3. Localiza la ejecución con `gh run list --workflow release.yml --commit <SHA-completo>` y espera con `gh run watch <id> --exit-status`. Tras publicar la release, el job `Deploy to homelab01` arranca `homelab-deploy-homelab.service` en el runner del servidor. La unidad ejecuta el actualizador con bloqueo y copia previa de SQLite.
4. Verifica desde el host con `ssh homelab01 'cat /opt/jona-homelab/current/RELEASE_VERSION && systemctl is-active jona-homelab.service && curl -fsS --max-time 10 http://127.0.0.1:3000/api/health'`. Deben coincidir `main-<primeros 12 caracteres del SHA>`, `active` y `{"status":"ok"}`.
5. Si falla, revisa `gh run view <id> --log-failed` y comprueba qué versión quedó activa. Para recuperar datos o una release anterior, sigue «Actualizaciones y rollback» en `README.md`.

## Prueba manual opcional

- Con autorización del usuario para contactar hardware local, `haleycheca10` es nombre de máquina de prueba para ping: `ping.exe -n 1 -w 2000 haleycheca10`.
- Para un dispositivo `Wake-on-LAN only` con dirección `haleycheca10`, confirma ping/`Online`, sin SSH, Companion ni apagado remoto. Un fallo ICMP no confirma apagado.
