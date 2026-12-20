<script setup lang="ts">
import type { Favorite, FavoriteList } from '../../shared/types/favorite'

const favorites = ref<Favorite[]>([])
const warning = ref('')
const managing = ref(false)
const visible = computed(() => favorites.value.filter(item => managing.value || item.active))
const loading = ref(true)
const loadError = ref('')
const formDialog = ref<HTMLDialogElement>()
const deleteDialog = ref<HTMLDialogElement>()
const editing = ref<Favorite | null>(null)
const deleting = ref<Favorite | null>(null)
const form = reactive({ name: '', url: '', order: 0, active: true })
const formError = ref('')
const deleteError = ref('')
const saving = ref(false)
const removing = ref(false)
const announcement = ref('')

function errorMessage(error: unknown): string {
  const failure = error as { data?: { data?: { message?: string }, message?: string } }
  return failure.data?.data?.message || failure.data?.message || 'No se pudo completar la operación. Comprueba la conexión e inténtalo de nuevo.'
}

async function loadFavorites() {
  loading.value = true
  loadError.value = ''
  try {
    const list = await $fetch<FavoriteList>('/api/favorites', { cache: 'no-store' })
    favorites.value = list.items
    warning.value = list.warning
  }
  catch (error) { loadError.value = errorMessage(error) }
  finally { loading.value = false }
}

function openForm(favorite: Favorite | null = null) {
  editing.value = favorite
  form.name = favorite?.name || ''
  form.url = favorite?.url || ''
  form.order = favorite?.order ?? 0
  form.active = favorite?.active ?? true
  formError.value = ''
  announcement.value = ''
  formDialog.value?.showModal()
}

function closeForm() { if (!saving.value) formDialog.value?.close() }
function closeDelete() { if (!removing.value) deleteDialog.value?.close() }

async function saveFavorite() {
  if (saving.value) return
  saving.value = true
  formError.value = ''
  try {
    await $fetch<Favorite>(editing.value ? `/api/favorites/${editing.value.id}` : '/api/favorites', {
      method: editing.value ? 'PATCH' : 'POST', body: { ...form },
    })
    if (!form.active) managing.value = true
    await loadFavorites()
    formDialog.value?.close()
    announcement.value = editing.value ? 'Favorito actualizado.' : 'Favorito guardado.'
  }
  catch (error) { formError.value = errorMessage(error) }
  finally { saving.value = false }
}

function confirmDelete(favorite: Favorite) {
  deleting.value = favorite
  deleteError.value = ''
  announcement.value = ''
  deleteDialog.value?.showModal()
}

async function removeFavorite() {
  if (!deleting.value || removing.value) return
  removing.value = true
  deleteError.value = ''
  try {
    await $fetch(`/api/favorites/${deleting.value.id}`, { method: 'DELETE', body: {} })
    await loadFavorites()
    deleteDialog.value?.close()
    announcement.value = 'Favorito eliminado.'
  }
  catch (error) { deleteError.value = errorMessage(error) }
  finally { removing.value = false }
}

onMounted(loadFavorites)
</script>

<template>
  <section class="favorites-section" aria-labelledby="favorites-heading" lang="es">
    <div class="section-heading">
      <div>
        <div class="section-title"><h2 id="favorites-heading"><AppIcon name="star" /> Favoritos</h2><span class="count">{{ visible.length }}</span></div>
        <p class="favorites-intro">{{ managing ? 'Edita tus accesos, incluidos los desactivados.' : 'Tus servicios del homelab, a un clic.' }}</p>
      </div>
      <div class="section-actions">
        <button class="button secondary" :aria-pressed="managing" @click="managing = !managing">{{ managing ? 'Terminar' : 'Gestionar favoritos' }}</button>
        <button class="button primary add-button" :disabled="loading || !!loadError || !!warning" @click="openForm()"><AppIcon name="plus" /> Añadir favorito</button>
      </div>
    </div>

    <p v-if="warning" class="favorites-notice" role="alert">{{ warning }}</p>
    <p v-if="loading" class="favorites-notice" role="status">Cargando favoritos…</p>
    <p v-else-if="loadError" class="favorites-notice" role="alert">{{ loadError }}</p>
    <p v-else-if="!favorites.length" class="favorites-notice">Guarda las URLs de tus servicios para abrirlos desde este panel.</p>
    <p v-else-if="!visible.length" class="favorites-notice">No hay favoritos activos. Puedes activarlos en «Gestionar favoritos».</p>
    <div v-else class="favorites-grid">
      <article v-for="favorite in visible" :key="favorite.id" class="favorite-card" :aria-label="favorite.name">
        <a class="favorite-link" :href="favorite.active ? favorite.url : undefined" target="_blank" rel="noopener noreferrer" :aria-label="favorite.active ? `Abrir ${favorite.name} (nueva pestaña)` : favorite.name">
          <span class="device-symbol"><AppIcon name="link" /></span>
          <span class="favorite-details"><strong>{{ favorite.name }}</strong><span>{{ favorite.url }}</span><span v-if="managing">Orden {{ favorite.order }} · {{ favorite.active ? 'Activo' : 'Desactivado' }}</span></span>
          <AppIcon v-if="favorite.active" name="external" />
        </a>
        <div v-if="managing && !warning" class="favorite-tools">
          <button class="icon-button" :aria-label="`Editar favorito ${favorite.name}`" :title="`Editar ${favorite.name}`" @click="openForm(favorite)"><AppIcon name="edit" /></button>
          <button class="icon-button danger-hover" :aria-label="`Eliminar favorito ${favorite.name}`" :title="`Eliminar ${favorite.name}`" @click="confirmDelete(favorite)"><AppIcon name="trash" /></button>
        </div>
      </article>
    </div>
    <p v-if="announcement" class="favorite-announcement" role="status">{{ announcement }}</p>

    <dialog ref="formDialog" class="modal favorite-form" aria-labelledby="favorite-form-title" @cancel.prevent="closeForm()">
      <form @submit.prevent="saveFavorite()">
        <div class="modal-heading"><span class="device-symbol"><AppIcon name="star" /></span><button type="button" class="icon-button" aria-label="Cerrar formulario de favorito" :disabled="saving" @click="closeForm()"><AppIcon name="close" /></button></div>
        <h2 id="favorite-form-title">{{ editing ? 'Editar favorito' : 'Añadir favorito' }}</h2>
        <p class="modal-intro">Guarda un acceso directo a cualquier servicio de tu homelab.</p>
        <label class="field">Nombre<input v-model="form.name" name="favorite-name" placeholder="Ej. Proxmox" maxlength="80" required autofocus autocomplete="off" :disabled="saving" /></label>
        <label class="field">URL<input v-model="form.url" name="favorite-url" type="url" placeholder="https://proxmox.local:8006" maxlength="2048" required autocomplete="off" autocapitalize="none" spellcheck="false" :disabled="saving" aria-describedby="favorite-url-help" /><span id="favorite-url-help">Incluye http:// o https://. Se abrirá en una nueva pestaña.</span></label>
        <label class="field">Orden<input v-model.number="form.order" name="favorite-order" type="number" min="0" step="1" required :disabled="saving" /><span>Primero los números más bajos. En caso de empate, por nombre.</span></label>
        <label class="favorite-active"><input v-model="form.active" type="checkbox" :disabled="saving" /> Activo</label>
        <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
        <div class="modal-actions"><button type="button" class="button secondary" :disabled="saving" @click="closeForm()">Cancelar</button><button class="button primary" :disabled="saving">{{ saving ? 'Guardando…' : 'Guardar favorito' }}</button></div>
      </form>
    </dialog>

    <dialog ref="deleteDialog" class="modal" aria-labelledby="favorite-delete-title" @cancel.prevent="closeDelete()">
      <form @submit.prevent="removeFavorite()">
        <div class="modal-heading"><span class="device-symbol delete-symbol"><AppIcon name="trash" /></span><button type="button" class="icon-button" aria-label="Cerrar confirmación" :disabled="removing" @click="closeDelete()"><AppIcon name="close" /></button></div>
        <h2 id="favorite-delete-title">¿Eliminar favorito?</h2>
        <p class="modal-intro">Se eliminará el acceso directo a <strong>{{ deleting?.name }}</strong>. El servicio seguirá disponible en su URL.</p>
        <p v-if="deleteError" class="form-error" role="alert">{{ deleteError }}</p>
        <div class="modal-actions"><button type="button" class="button secondary" :disabled="removing" @click="closeDelete()">Cancelar</button><button class="button danger" :disabled="removing">{{ removing ? 'Eliminando…' : 'Eliminar favorito' }}</button></div>
      </form>
    </dialog>
  </section>
</template>
