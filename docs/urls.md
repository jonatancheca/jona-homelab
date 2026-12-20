# Cómo cambiar las URLs del homelab

En **Favoritos**, pulsa **Añadir favorito** para crear un enlace. En **Gestionar favoritos** puedes editarlo, cambiar el orden, desmarcar **Activo** para ocultarlo o eliminarlo. Pulsa **Terminar** para ver solo los activos. Los cambios afectan a todos los navegadores.

## Edición manual

Cada vez que abres la página, el panel lee `urls.json` del directorio de `DB_PATH`. La primera vez que se consulta la lista, si no hay fichero ni copia, importa los favoritos existentes de SQLite. Los cambios posteriores se guardan en JSON. No hace falta publicar otra versión ni reiniciar el servicio.

1. Abre el panel una vez para crear el fichero. En desarrollo suele estar en `data/urls.json`. En el servidor con la instalación estándar puedes editarlo así.

   ```sh
   sudo -u jona-homelab nano /var/lib/jona-homelab/urls.json
   ```

2. Edita la lista en UTF-8. Conserva los demás enlaces y evita editar desde el panel al mismo tiempo. Para añadir un enlace, inserta un objeto separado por una coma. Ejemplo de lista completa con dos servicios.

   ```json
   [
     { "name": "Proxmox", "url": "https://proxmox.local:8006/", "order": 10, "active": true },
     { "name": "NAS", "url": "http://nas.local/", "order": 20, "active": false }
   ]
   ```

3. Guarda y vuelve a abrir la página. En el ejemplo, NAS solo aparece en **Gestionar favoritos**.

| Campo | Regla |
| --- | --- |
| `name` | Obligatorio, de 1 a 80 caracteres. |
| `url` | Obligatoria, HTTP o HTTPS, hasta 2048 caracteres. Sin credenciales ni duplicados. Evita tokens y otros secretos. |
| `order` | Entero no negativo. Por defecto 0. Menor primero y, en caso de empate, por nombre. |
| `active` | `true` por defecto. Usa `false` para ocultarlo sin borrarlo. |

Conserva `id`, `createdAt` y `updatedAt` en los registros existentes. Omítelos al crear uno a mano. Para quitar un enlace, elimina su objeto y ajusta las comas. Para vaciar la lista, guarda `[]`.

## Recuperación

Si el fichero falta o contiene errores, el panel muestra un aviso y la última lista válida de `urls.json.bak` en modo de solo lectura. Sin copia válida, muestra el error. Corrige el original y abre la página de nuevo. Si prefieres restaurar la copia, guarda primero el original dañado con otro nombre y ejecuta en el servidor lo siguiente.

```sh
sudo -u jona-homelab cp /var/lib/jona-homelab/urls.json.bak /var/lib/jona-homelab/urls.json
```

La copia se actualiza al leer una lista válida o guardar desde el panel. Para deshacer cambios válidos necesitas una copia anterior propia. Mantén ambos ficheros privados y fuera del directorio de versiones.
