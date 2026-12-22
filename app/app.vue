<script setup lang="ts">
import type { Device, DeviceStatus, PowerAction, ShutdownResult, WakeResult } from '../shared/types/device'

const devices = ref<Device[]>([])
const loading = ref(true)
const loadError = ref('')
const search = ref('')
const formDialog = ref<HTMLDialogElement>()
const deleteDialog = ref<HTMLDialogElement>()
const shutdownDialog = ref<HTMLDialogElement>()
const editing = ref<Device | null>(null)
const deleting = ref<Device | null>(null)
const shutdownTarget = ref<Device | null>(null)
const form = reactive({ name: '', mac: '', address: '', remoteMethod: 'ssh' as 'ssh' | 'companion' | 'none', sshUser: '', companionCode: '' })
const formError = ref('')
const deleteError = ref('')
const shutdownError = ref('')
const saving = ref(false)
const removing = ref(false)
const shuttingDown = ref(false)
const wakingDisplay = ref(false)
const forceShutdown = ref(false)
const powerAction = ref<PowerAction>('shutdown')
const sending = ref(new Set<string>())
const cooldowns = ref<Record<string, number>>({})
const feedback = ref<Record<string, { message: string, error: boolean } | undefined>>({})
const statuses = ref<Record<string, DeviceStatus>>({})
const canWakeDisplay = computed(() => {
  if (shutdownTarget.value?.remoteMethod !== 'companion') return false
  const status = statuses.value[shutdownTarget.value.id]
  return status?.remoteReady === true && status.companion?.wakeDisplay === true
})
const refreshingStatus = ref(false)
const statusError = ref('')
const now = ref(Date.now())
const toast = ref('')
let timer: ReturnType<typeof setInterval> | undefined
let statusTimer: ReturnType<typeof setInterval> | undefined
let toastTimer: ReturnType<typeof setTimeout> | undefined
let postShutdownTimer: ReturnType<typeof setTimeout> | undefined

const filtered = computed(() => devices.value.filter(device => `${device.name} ${device.mac} ${device.address || ''} ${device.sshUser || ''} ${device.remoteMethod}`.toLocaleLowerCase('en').includes(search.value.toLocaleLowerCase('en').trim())))

function errorMessage(error: unknown): string {
  const failure = error as { data?: { data?: { message?: string }, message?: string }, statusCode?: number }
  return failure.data?.data?.message || failure.data?.message || 'The request could not be completed. Check your connection or sign in again.'
}

async function loadDevices() {
  loading.value = true
  loadError.value = ''
  try {
    devices.value = await $fetch<Device[]>('/api/devices')
    now.value = Date.now()
    for (const device of devices.value) {
      if (device.wakeRetryAfterMs) cooldowns.value[device.mac] = now.value + device.wakeRetryAfterMs
    }
  }
  catch (error) { loadError.value = errorMessage(error) }
  finally { loading.value = false }
}

async function refreshStatuses() {
  if (refreshingStatus.value || !devices.value.length) return
  refreshingStatus.value = true
  statusError.value = ''
  try {
    const result = await $fetch<DeviceStatus[]>('/api/devices/status')
    statuses.value = Object.fromEntries(result.map(status => [status.deviceId, status]))
  }
  catch (error) { statusError.value = errorMessage(error) }
  finally { refreshingStatus.value = false }
}

function notify(message: string) {
  toast.value = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = '' }, 4500)
}

function openForm(device: Device | null = null) {
  editing.value = device
  form.name = device?.name || ''
  form.mac = device?.mac || ''
  form.address = device?.address || ''
  form.remoteMethod = device?.remoteMethod || 'ssh'
  form.sshUser = device?.sshUser || ''
  form.companionCode = ''
  formError.value = ''
  formDialog.value?.showModal()
}

function closeForm() { if (!saving.value) formDialog.value?.close() }
function closeDelete() { if (!removing.value) deleteDialog.value?.close() }
function closeShutdown() { if (!shuttingDown.value && !wakingDisplay.value) shutdownDialog.value?.close() }

async function saveDevice() {
  saving.value = true
  formError.value = ''
  try {
    const device = await $fetch<Device>(editing.value ? `/api/devices/${editing.value.id}` : '/api/devices', {
      method: editing.value ? 'PATCH' : 'POST', body: { ...form },
    })
    devices.value = [...devices.value.filter(item => item.id !== device.id), device].sort((a, b) => a.name.localeCompare(b.name, 'en'))
    statuses.value = Object.fromEntries(Object.entries(statuses.value).filter(([id]) => id !== device.id))
    formDialog.value?.close()
    notify(editing.value ? 'Device updated' : 'Device registered')
    void refreshStatuses()
  }
  catch (error) { formError.value = errorMessage(error) }
  finally { saving.value = false }
}

function confirmDelete(device: Device) {
  deleting.value = device
  deleteError.value = ''
  deleteDialog.value?.showModal()
}

async function removeDevice() {
  if (!deleting.value) return
  removing.value = true
  deleteError.value = ''
  try {
    await $fetch(`/api/devices/${deleting.value.id}`, { method: 'DELETE', body: {} })
    devices.value = devices.value.filter(device => device.id !== deleting.value!.id)
    statuses.value = Object.fromEntries(Object.entries(statuses.value).filter(([id]) => id !== deleting.value!.id))
    deleteDialog.value?.close()
    notify('Device removed from registry')
  }
  catch (error) { deleteError.value = errorMessage(error) }
  finally { removing.value = false }
}

function confirmShutdown(device: Device) {
  shutdownTarget.value = device
  powerAction.value = 'shutdown'
  forceShutdown.value = false
  shutdownError.value = ''
  shutdownDialog.value?.showModal()
}

async function requestShutdown() {
  if (!shutdownTarget.value || shuttingDown.value || wakingDisplay.value) return
  shuttingDown.value = true
  shutdownError.value = ''
  try {
    const result = await $fetch<ShutdownResult>(`/api/devices/${shutdownTarget.value.id}/${powerAction.value === 'shutdown' ? 'shutdown' : 'power'}`, {
      method: 'POST', body: powerAction.value === 'shutdown' ? { force: forceShutdown.value } : { action: powerAction.value, force: false },
    })
    shutdownDialog.value?.close()
    notify(result.message)
    clearTimeout(postShutdownTimer)
    postShutdownTimer = setTimeout(() => { void refreshStatuses() }, 3000)
  }
  catch (error) { shutdownError.value = errorMessage(error) }
  finally { shuttingDown.value = false }
}

async function requestWakeDisplay() {
  if (!shutdownTarget.value || !canWakeDisplay.value || shuttingDown.value || wakingDisplay.value) return
  wakingDisplay.value = true
  shutdownError.value = ''
  try {
    const result = await $fetch<{ message: string }>(`/api/devices/${shutdownTarget.value.id}/wake-display`, { method: 'POST', body: {} })
    shutdownDialog.value?.close()
    notify(result.message)
  }
  catch (error) { shutdownError.value = errorMessage(error) }
  finally { wakingDisplay.value = false }
}

function remaining(mac: string): number { return Math.max(0, Math.ceil(((cooldowns.value[mac] || 0) - now.value) / 1000)) }

async function wake(device: Device) {
  if (sending.value.has(device.mac) || remaining(device.mac)) return
  sending.value.add(device.mac)
  feedback.value[device.id] = undefined
  try {
    const result = await $fetch<WakeResult>(`/api/devices/${device.id}/wake`, { method: 'POST', body: {} })
    devices.value = devices.value.map(item => item.id === device.id ? result.device : item)
    feedback.value[device.id] = { message: result.message, error: false }
    cooldowns.value[device.mac] = Date.now() + result.retryAfter * 1000
  }
  catch (error) {
    feedback.value[device.id] = { message: errorMessage(error), error: true }
    const failure = error as { data?: { data?: { retryAfter?: number } } }
    cooldowns.value[device.mac] = Date.now() + (failure.data?.data?.retryAfter || 5) * 1000
  }
  finally {
    now.value = Date.now()
    sending.value.delete(device.mac)
  }
}

function dateLabel(value: string | null | undefined): string {
  return value ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)) : 'No packet sent yet'
}

function remoteLabel(method: Device['remoteMethod']): string {
  return method === 'companion' ? 'Companion' : method === 'none' ? 'Wake-on-LAN' : 'SSH'
}
function deviceOnline(id: string): boolean { return Boolean(statuses.value[id]?.networkReachable || statuses.value[id]?.remoteReady) }
function statusLabel(id: string): string {
  if (refreshingStatus.value && !statuses.value[id]) return 'Checking…'
  const device = devices.value.find(item => item.id === id)
  if (device?.remoteMethod === 'none' && !device.address) return 'Not checked'
  return statuses.value[id] ? (deviceOnline(id) ? 'Online' : 'No response') : 'Not checked'
}
function remoteReadyLabel(id: string): string {
  const status = statuses.value[id]
  if (!status) return 'Remote not checked'
  return status.remoteMethod === 'none' ? 'Wake-on-LAN only' : `${remoteLabel(status.remoteMethod)} ${status.remoteReady ? 'ready' : 'unavailable'}`
}
function shutdownDescription(device: Device | null): string {
  return device?.remoteMethod === 'companion'
    ? 'This sends a restricted command over the Jona Homelab Companion API. The panel will keep checking status, but command acceptance does not prove the computer has shut down.'
    : 'This sends a restricted command over SSH. The panel will keep checking status, but command acceptance does not prove the computer has shut down.'
}

onMounted(() => {
  void loadDevices().then(() => refreshStatuses())
  timer = setInterval(() => { now.value = Date.now() }, 500)
  statusTimer = setInterval(() => { void refreshStatuses() }, 30000)
})
onUnmounted(() => {
  clearInterval(timer)
  clearInterval(statusTimer)
  clearTimeout(toastTimer)
  clearTimeout(postShutdownTimer)
})
</script>

<template>
  <div class="shell">
    <a class="skip-link" href="#main">Skip to content</a>
    <div class="workspace">
      <main id="main">
        <section aria-labelledby="devices-heading">
          <div class="section-heading devices-heading">
            <div class="section-title"><h1 id="devices-heading">My devices</h1><span class="count">{{ devices.length }}</span></div>
            <div class="section-actions">
              <button class="button secondary refresh-button" :disabled="refreshingStatus || !devices.length" @click="refreshStatuses()"><span v-if="refreshingStatus" class="spinner small"></span><AppIcon v-else name="refresh" /> Refresh status</button>
              <label class="search"><AppIcon name="search" /><input v-model="search" type="search" aria-label="Search devices" placeholder="Search name, MAC or address…" /></label>
              <button class="button primary add-button" @click="openForm()"><AppIcon name="plus" /> Add device</button>
            </div>
          </div>
          <p v-if="statusError" class="status-error" role="alert">Status refresh failed: {{ statusError }}</p>

          <div v-if="loadError" class="empty-state error-state" role="alert"><AppIcon name="info" /><h3>We couldn't load your devices</h3><p>{{ loadError }}</p><button class="button secondary" @click="loadDevices()"><AppIcon name="refresh" /> Retry</button></div>
          <div v-else-if="loading" class="empty-state" role="status"><span class="spinner"></span><p>Loading devices…</p></div>
          <div v-else-if="!devices.length" class="empty-state"><div class="empty-illustration"><AppIcon name="server" /><span><AppIcon name="plus" /></span></div><h3>Your first device starts here</h3><p>Add a name and its MAC address.<br />We'll handle the packet.</p><button class="button secondary" @click="openForm()"><AppIcon name="plus" /> Register my first device</button></div>
          <div v-else-if="!filtered.length" class="empty-state compact"><AppIcon name="search" /><h3>No matches</h3><p>Try another name or MAC address.</p><button class="button secondary" @click="search = ''">Clear search</button></div>
          <div v-else class="device-grid">
            <article v-for="device in filtered" :key="device.id" class="device-card" :aria-label="device.name">
              <div class="card-top"><span class="device-symbol"><AppIcon name="server" /></span><strong class="device-name">{{ device.name }}</strong><div class="card-tools"><button class="icon-button" :aria-label="`Edit ${device.name}`" :disabled="sending.has(device.mac)" @click="openForm(device)"><AppIcon name="edit" /></button><button class="icon-button danger-hover" :aria-label="`Delete ${device.name}`" :disabled="sending.has(device.mac)" @click="confirmDelete(device)"><AppIcon name="trash" /></button></div></div>
              <div v-if="device.remoteMethod !== 'none' || device.address" class="device-status" :aria-label="`Status: ${statusLabel(device.id)}`">
                <span class="status-pill" :class="{ online: deviceOnline(device.id), offline: statuses[device.id] && !deviceOnline(device.id) }"><span class="status-dot"></span>{{ statusLabel(device.id) }}</span>
                <span class="status-pill ssh-status" :class="{ online: statuses[device.id]?.remoteReady }"><AppIcon name="network" />{{ remoteReadyLabel(device.id) }}</span>
                <p v-if="statuses[device.id] && !deviceOnline(device.id)" class="last-seen">Última vez visto encendido: <time v-if="statuses[device.id]?.lastSeenAt" :datetime="statuses[device.id]?.lastSeenAt || undefined">{{ dateLabel(statuses[device.id]?.lastSeenAt) }}</time><span v-else>Sin registros</span></p>
              </div>
              <p class="mac-label">MAC ADDRESS</p><code class="mac">{{ device.mac }}</code>
              <p v-if="device.remoteMethod === 'none' && device.address" class="remote-target">Ping · {{ device.address }}</p>
              <p v-else-if="device.address && (device.remoteMethod === 'companion' ? device.companionConfigured : device.sshUser)" class="remote-target">{{ device.remoteMethod === 'companion' ? `Companion · ${device.address}` : `${device.sshUser}@${device.address}` }}</p>
              <p v-else-if="device.remoteMethod !== 'none'" class="remote-target missing">Edit this device to configure status and shutdown.</p>
              <CompanionUpdate v-if="device.remoteMethod === 'companion'" :device-id="device.id" :status="statuses[device.id]" @refresh="refreshStatuses" />
              <div class="last-sent"><AppIcon name="clock" /><span>{{ device.lastSentAt ? `Last sent: ${dateLabel(device.lastSentAt)}` : 'No packets sent' }}</span></div>
              <div class="power-actions">
                <button class="button wake-button" :disabled="sending.has(device.mac) || remaining(device.mac) > 0" @click="wake(device)"><span v-if="sending.has(device.mac)" class="spinner small"></span><AppIcon v-else name="power" />{{ sending.has(device.mac) ? 'Sending…' : remaining(device.mac) ? `Wait ${remaining(device.mac)} s` : 'Wake' }}</button>
                <button v-if="device.remoteMethod !== 'none'" class="button shutdown-button" :disabled="!statuses[device.id]?.remoteReady || shuttingDown" @click="confirmShutdown(device)"><AppIcon name="power" /> {{ device.remoteMethod === 'companion' ? 'Power options' : 'Shut down' }}</button>
              </div>
              <p v-if="feedback[device.id]" class="card-feedback" :class="{ failure: feedback[device.id]!.error }" :role="feedback[device.id]!.error ? 'alert' : 'status'"><AppIcon :name="feedback[device.id]!.error ? 'info' : 'check'" />{{ feedback[device.id]!.message }}</p>
            </article>
            <button class="add-card" @click="openForm()"><span><AppIcon name="plus" /></span><strong>Add another device</strong><small>A name. A MAC. Done.</small></button>
          </div>
        </section>

        <aside class="info-banner"><span class="info-symbol"><AppIcon name="info" /></span><div><p>The device must have Wake-on-LAN enabled and be connected via Ethernet. “Packet sent” confirms the packet was sent, not that the device has started.</p></div><span class="lan-label">ON YOUR LOCAL NETWORK</span></aside>
        <FavoritesPanel />
      </main>
    </div>

    <dialog ref="formDialog" class="modal device-form" aria-labelledby="form-title" @cancel.prevent="closeForm()">
      <form @submit.prevent="saveDevice()">
        <div class="modal-heading"><span class="device-symbol"><AppIcon name="server" /></span><button type="button" class="icon-button" aria-label="Close form" :disabled="saving" @click="closeForm()"><AppIcon name="close" /></button></div>
        <h2 id="form-title">{{ editing ? 'Edit device' : 'Add device' }}</h2><p class="modal-intro">Add its name, Ethernet MAC address and optional remote shutdown method.</p>
        <div class="device-fields">
          <label class="field">Device name<input v-model="form.name" name="name" placeholder="e.g. Living room server" maxlength="80" required autofocus autocomplete="off" :disabled="saving" /></label>
          <label class="field">MAC address<input v-model="form.mac" name="mac" class="mac-input" placeholder="AA:BB:CC:DD:EE:FF" maxlength="17" minlength="12" required autocomplete="off" spellcheck="false" :disabled="saving" /><span>Dashes or all 12 digits are also accepted.</span></label>
          <label class="field">{{ form.remoteMethod === 'none' ? 'Private IPv4 or machine name (optional)' : 'Private IPv4 or machine name' }}<input v-model="form.address" name="address" class="mac-input" placeholder="192.168.1.25 or MY-PC" maxlength="253" autocomplete="off" spellcheck="false" :required="form.remoteMethod !== 'none'" :disabled="saving" /><span>{{ form.remoteMethod === 'none' ? 'Optional. Used only to check ping status.' : 'Use a DHCP reservation or a local DNS/Windows machine name.' }}</span></label>
          <label v-if="form.remoteMethod === 'ssh'" class="field">SSH user<input v-model="form.sshUser" name="sshUser" placeholder="jona-homelab-remote" maxlength="32" required autocomplete="off" spellcheck="false" :disabled="saving" /><span>Dedicated Windows account configured for restricted remote commands.</span></label>
          <label v-else-if="form.remoteMethod === 'companion'" class="field">Companion pairing code<input v-model="form.companionCode" name="companionCode" class="mac-input" placeholder="jhcp1_…" maxlength="49" :required="!editing || editing.remoteMethod !== 'companion'" autocomplete="off" spellcheck="false" :disabled="saving" /><span>{{ editing?.remoteMethod === 'companion' && editing.companionConfigured ? 'Already paired. Leave blank to keep the current code.' : 'Copy this code from the Companion tray app.' }}</span></label>
          <fieldset class="remote-method" :disabled="saving">
            <legend>Remote method</legend>
            <label><input v-model="form.remoteMethod" type="radio" value="ssh" /><span><strong>SSH</strong><small>Use the restricted OpenSSH account already configured on Windows.</small></span></label>
            <label><input v-model="form.remoteMethod" type="radio" value="companion" /><span><strong>Companion</strong><small>Use Companion on Windows or CachyOS with KDE Plasma.</small></span></label>
            <label><input v-model="form.remoteMethod" type="radio" value="none" /><span><strong>Wake-on-LAN only</strong><small>No Companion or SSH. An address enables ping status; remote shutdown stays unavailable.</small></span></label>
          </fieldset>
        </div>
        <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
        <div class="modal-actions"><button type="button" class="button secondary" :disabled="saving" @click="closeForm()">Cancel</button><button type="submit" class="button primary" :disabled="saving">{{ saving ? 'Saving…' : editing ? 'Save changes' : 'Add device' }}</button></div>
      </form>
    </dialog>

    <dialog ref="deleteDialog" class="modal" aria-labelledby="delete-title" @cancel.prevent="closeDelete()">
      <div class="modal-heading"><span class="device-symbol delete-symbol"><AppIcon name="trash" /></span><button class="icon-button" aria-label="Close confirmation" :disabled="removing" @click="closeDelete()"><AppIcon name="close" /></button></div>
      <h2 id="delete-title">Delete device?</h2><p class="modal-intro">This will remove <strong>{{ deleting?.name }}</strong> from the registry. It will not shut down or modify the computer. Other devices with the same MAC keep their settings.</p><p v-if="deleteError" class="form-error" role="alert">{{ deleteError }}</p>
      <div class="modal-actions"><button class="button secondary" :disabled="removing" @click="closeDelete()">Cancel</button><button class="button danger" :disabled="removing" @click="removeDevice()">{{ removing ? 'Deleting…' : 'Delete device' }}</button></div>
    </dialog>
    <dialog ref="shutdownDialog" class="modal power-dialog" aria-labelledby="shutdown-title" @cancel.prevent="closeShutdown()">
      <form @submit.prevent="requestShutdown()">
        <div class="modal-heading"><span class="device-symbol shutdown-symbol"><AppIcon name="power" /></span><button type="button" class="icon-button" aria-label="Close power options" :disabled="shuttingDown || wakingDisplay" @click="closeShutdown()"><AppIcon name="close" /></button></div>
        <h2 id="shutdown-title">{{ powerAction === 'sleep' ? 'Sleep' : powerAction === 'hibernate' ? 'Hibernate' : 'Shut down' }} {{ shutdownTarget?.name }}?</h2>
        <fieldset v-if="shutdownTarget?.remoteMethod === 'companion'" class="shutdown-options power-choices" :disabled="shuttingDown || wakingDisplay">
          <legend>Power action</legend>
          <label><input v-model="powerAction" type="radio" value="shutdown" /><span><strong>Shut down</strong><small>Shut down the operating system and turn off the PC.</small></span></label>
          <label><input v-model="powerAction" type="radio" value="sleep" /><span><strong>Sleep</strong><small>Keep your session in memory. Requires sleep support on this PC.</small></span></label>
          <label><input v-model="powerAction" type="radio" value="hibernate" /><span><strong>Hibernate</strong><small>Save your session to disk. Requires hibernation enabled on this PC.</small></span></label>
        </fieldset>
        <p class="modal-intro">{{ powerAction === 'shutdown' ? shutdownDescription(shutdownTarget) : 'Companion will schedule this action. Check its logs if the system rejects it. Wake-on-LAN availability depends on your PC settings.' }}</p>
        <fieldset v-if="powerAction === 'shutdown'" class="shutdown-options" :disabled="shuttingDown || wakingDisplay">
          <legend>Shutdown mode</legend>
          <label><input v-model="forceShutdown" type="radio" :value="false" /><span><strong>Safe shutdown</strong><small>Does not force applications to close. An application may block shutdown.</small></span></label>
          <label><input v-model="forceShutdown" type="radio" :value="true" /><span><strong>Force shutdown</strong><small>Closes applications immediately. Unsaved work can be lost.</small></span></label>
        </fieldset>
        <p v-if="powerAction === 'shutdown' && forceShutdown" class="force-warning"><AppIcon name="info" />Forced shutdown can permanently lose unsaved work.</p>
        <p v-if="shutdownError" class="form-error" role="alert">{{ shutdownError }}</p>
        <div class="modal-actions power-dialog-actions">
          <button v-if="canWakeDisplay" type="button" class="button secondary" :disabled="shuttingDown || wakingDisplay" @click="requestWakeDisplay()">{{ wakingDisplay ? 'Waking display…' : 'Wake display' }}</button>
          <button type="button" class="button secondary" :disabled="shuttingDown || wakingDisplay" @click="closeShutdown()">Cancel</button>
          <button type="submit" class="button danger" :disabled="shuttingDown || wakingDisplay">{{ shuttingDown ? 'Sending…' : powerAction === 'sleep' ? 'Sleep PC' : powerAction === 'hibernate' ? 'Hibernate PC' : forceShutdown ? 'Force shut down' : 'Shut down safely' }}</button>
        </div>
      </form>
    </dialog>
    <div v-if="toast" class="toast" role="status"><AppIcon name="check" />{{ toast }}</div>
  </div>
</template>
