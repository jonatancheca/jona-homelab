import { AppError } from '../../../core/errors.ts'
import { sendWakeDisplayCommand } from '../../../core/remote.ts'
import { getRuntime } from '../../../utils/runtime'
import { apiHandler, deviceId, readJson } from '../../../utils/http'

export default apiHandler(async (event) => {
  const body = await readJson(event)
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length) throw new AppError(400, 'Wake display requires an empty object.')
  const { store } = getRuntime()
  const device = store.get(deviceId(event))
  if (device.remoteMethod !== 'companion') throw new AppError(409, 'Wake display requires Companion.')
  await sendWakeDisplayCommand(device, store.companionSecret(device.id))
  return { message: 'Display wake requested' }
})
