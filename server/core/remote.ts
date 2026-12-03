import { execFile } from 'node:child_process'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { CompanionOperation, Device, DeviceStatus, PowerInput } from '../../shared/types/device.ts'
import type { Settings } from './config.ts'
import { AppError } from './errors.ts'

const PING_TIMEOUT_MS = 2000
const SSH_TIMEOUT_MS = 6000
export const COMPANION_PORT = 47654
const COMPANION_TIMEOUT_MS = 6000
const MAX_OUTPUT_BYTES = 64 * 1024

export type CommandRunner = (command: string, args: string[], timeoutMs: number) => Promise<boolean>
export type CompanionCommand = 'status' | 'shutdown-safe' | 'shutdown-force' | 'sleep' | 'hibernate'
export type CompanionRunner = (device: Device, secret: string, command: CompanionCommand) => Promise<boolean>
export interface CompanionReply { ready: boolean, version: string | null, displayVersion?: string, platform?: 'windows-x64' | 'cachyos-x64', remoteUpdate: boolean, wakeDisplay?: boolean, operation?: CompanionOperation }
export type CompanionStatusRunner = (device: Device, secret: string, command: CompanionCommand) => Promise<boolean | CompanionReply>

export const runCommand: CommandRunner = (command, args, timeoutMs) => new Promise((resolve) => {
  execFile(command, args, {
    timeout: timeoutMs,
    maxBuffer: MAX_OUTPUT_BYTES,
    windowsHide: true,
    shell: false,
  }, error => resolve(!error))
})

export function pingArguments(address: string, platform: NodeJS.Platform = process.platform): string[] {
  return platform === 'win32'
    ? ['-n', '1', '-w', String(PING_TIMEOUT_MS), address]
    : ['-c', '1', '-W', String(Math.ceil(PING_TIMEOUT_MS / 1000)), address]
}

export function sshArguments(
  device: Pick<Device, 'address' | 'sshUser'>,
  ssh: NonNullable<Settings['ssh']>,
  command: 'status' | 'shutdown-safe' | 'shutdown-force',
): string[] {
  if (!device.address || !device.sshUser) throw new AppError(409, 'Configure the device address and SSH user first.')
  return [
    '-T',
    '-o', 'BatchMode=yes',
    '-o', 'PasswordAuthentication=no',
    '-o', 'ConnectionAttempts=1',
    '-o', 'ConnectTimeout=5',
    '-o', 'StrictHostKeyChecking=yes',
    '-o', `UserKnownHostsFile=${ssh.knownHostsFile}`,
    '-o', 'IdentitiesOnly=yes',
    '-o', 'LogLevel=ERROR',
    '-i', ssh.identityFile,
    '-p', String(ssh.port),
    `${device.sshUser}@${device.address}`,
    command,
  ]
}

function decodeCompanionSecret(secret: string): Buffer {
  const decoded = Buffer.from(secret, 'base64url')
  if (decoded.length !== 32) throw new AppError(500, 'Stored Companion secret is invalid.')
  return decoded
}

function bodyHash(body: string): string { return createHash('sha256').update(body).digest('hex') }

export function companionRequestSignature(secret: string, method: string, path: string, timestamp: number, nonce: string, body: string): string {
  const canonical = `${method.toUpperCase()}\n${path}\n${timestamp}\n${nonce}\n${bodyHash(body)}`
  return createHmac('sha256', decodeCompanionSecret(secret)).update(canonical).digest('hex')
}

export function companionResponseSignature(secret: string, status: number, nonce: string, body: string): string {
  return createHmac('sha256', decodeCompanionSecret(secret)).update(`${status}\n${nonce}\n${bodyHash(body)}`).digest('hex')
}

function equalSignature(actual: string | null, expected: string): boolean {
  if (!actual || !/^[\da-f]{64}$/i.test(actual)) return false
  return timingSafeEqual(Buffer.from(actual.toLowerCase(), 'ascii'), Buffer.from(expected, 'ascii'))
}

export async function requestCompanionPayload(device: Device, secret: string, path: string, body = '', fetcher: typeof fetch = fetch, now = Date.now, timeoutMs = COMPANION_TIMEOUT_MS): Promise<Record<string, unknown>> {
  if (!device.address) throw new AppError(409, 'Configure the device private IPv4 address or machine name first.')
  const method = body ? 'POST' : 'GET'
  const timestamp = Math.floor(now() / 1000)
  const nonce = randomBytes(16).toString('base64url')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const signature = companionRequestSignature(secret, method, path, timestamp, nonce, body)
    const response = await fetcher(`http://${device.address}:${COMPANION_PORT}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        'X-Jona-Timestamp': String(timestamp),
        'X-Jona-Nonce': nonce,
        'X-Jona-Signature': signature,
      },
      body: body || undefined,
      signal: controller.signal,
      redirect: 'error',
    })
    const responseBody = await response.text()
    const responseSignature = response.headers.get('x-jona-response-signature')
    if (responseBody.length > MAX_OUTPUT_BYTES || !equalSignature(responseSignature, companionResponseSignature(secret, response.status, nonce, responseBody))) throw new AppError(502, 'Companion devolvió una respuesta sin firma válida.')
    const payload = JSON.parse(responseBody) as Record<string, unknown>
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new AppError(502, 'Respuesta de Companion no válida.')
    if (!response.ok) {
      if (path === '/v1/power' && response.status === 409) throw new AppError(409, 'The operating system does not support or has not enabled this power state. Check Companion diagnostics.')
      throw new AppError(response.status === 409 ? 409 : 502, typeof payload.error === 'string' ? payload.error.slice(0, 500) : 'Companion no aceptó la petición.')
    }
    return payload
  }
  finally { clearTimeout(timeout) }
}

export async function requestCompanion(device: Device, secret: string, command: CompanionCommand, fetcher: typeof fetch = fetch, now = Date.now): Promise<boolean> {
  const suspend = command === 'sleep' || command === 'hibernate'
  const path = command === 'status' ? '/v1/status' : suspend ? '/v1/power' : '/v1/shutdown'
  const body = command === 'status' ? '' : suspend ? JSON.stringify({ action: command, force: false }) : JSON.stringify({ force: command === 'shutdown-force' })
  try {
    const payload = await requestCompanionPayload(device, secret, path, body, fetcher, now)
    return command === 'status' ? payload.ready === true : payload.accepted === true
  }
  catch (error) {
    if (error instanceof AppError && error.statusCode === 409) throw error
    return false
  }
}

export async function readCompanionStatus(device: Device, secret: string, fetcher: typeof fetch = fetch): Promise<CompanionReply> {
  const payload = await requestCompanionPayload(device, secret, '/v1/status', '', fetcher)
  const version = typeof payload.version === 'string' && /^(main-[a-f0-9]{12}|local-[a-z0-9-]+|dev)$/.test(payload.version) ? payload.version : null
  const displayVersion = typeof payload.displayVersion === 'string' && /^1\.\d{2,}$/.test(payload.displayVersion) ? payload.displayVersion : undefined
  let operation: CompanionOperation | undefined
  if (payload.update && typeof payload.update === 'object') {
    const value = payload.update as Record<string, unknown>
    if (typeof value.phase === 'string' && ['idle', 'checking', 'scheduled', 'downloading', 'verifying', 'installing', 'restarting', 'succeeded', 'failed', 'rolled-back'].includes(value.phase)) {
      operation = { phase: value.phase as CompanionOperation['phase'],
        targetVersion: typeof value.targetVersion === 'string' && /^main-[a-f0-9]{12}$/.test(value.targetVersion) ? value.targetVersion : undefined,
        error: typeof value.error === 'string' ? value.error.slice(0, 500) : undefined,
        updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : undefined }
    }
  }
  return { ready: payload.ready === true, version, displayVersion, platform: payload.platform === 'cachyos-x64' ? 'cachyos-x64' : 'windows-x64', remoteUpdate: payload.remoteUpdate === true, wakeDisplay: payload.wakeDisplay === true, operation }
}

const readStatus: CompanionStatusRunner = async (device, secret) => {
  try { return await readCompanionStatus(device, secret) }
  catch { return false }
}

export async function checkDeviceStatus(
  device: Device,
  ssh: Settings['ssh'],
  runner: CommandRunner = runCommand,
  platform: NodeJS.Platform = process.platform,
  companionSecret?: string,
  companionRunner: CompanionStatusRunner = readStatus,
): Promise<DeviceStatus> {
  const remoteMethod = device.remoteMethod || 'ssh'
  const network = device.address
    ? runner('ping', pingArguments(device.address, platform), PING_TIMEOUT_MS + 1000)
    : Promise.resolve(false)
  const remote = remoteMethod === 'companion' && device.address && companionSecret
    ? companionRunner(device, companionSecret, 'status')
    : remoteMethod === 'ssh' && ssh && device.address && device.sshUser
    ? runner('ssh', sshArguments(device, ssh, 'status'), SSH_TIMEOUT_MS)
    : Promise.resolve(false)
  const [networkReachable, reply] = await Promise.all([network, remote])
  const remoteReady = typeof reply === 'boolean' ? reply : reply.ready
  const companion = remoteMethod === 'companion' ? {
    version: typeof reply === 'object' ? reply.version : null, latestVersion: null,
    displayVersion: typeof reply === 'object' ? reply.displayVersion : undefined,
    platform: typeof reply === 'object' ? reply.platform : undefined,
    remoteUpdate: typeof reply === 'object' && reply.remoteUpdate, state: 'unknown' as const,
    wakeDisplay: typeof reply === 'object' && reply.wakeDisplay === true,
    operation: typeof reply === 'object' ? reply.operation : undefined,
  } : undefined
  const checkedAt = new Date().toISOString()
  const lastSeenAt = networkReachable || remoteReady ? checkedAt : device.lastSeenAt
  return { deviceId: device.id, networkReachable, remoteReady, remoteMethod, checkedAt, lastSeenAt, ...(companion ? { companion } : {}) }
}

export async function checkDevicesStatus(
  devices: Device[],
  ssh: Settings['ssh'],
  companionSecretOrConcurrency: ((device: Device) => string | null) | number = () => null,
  concurrency = 4,
): Promise<DeviceStatus[]> {
  const companionSecret = typeof companionSecretOrConcurrency === 'function' ? companionSecretOrConcurrency : () => null
  const workerCount = typeof companionSecretOrConcurrency === 'number' ? companionSecretOrConcurrency : concurrency
  const statuses = new Array<DeviceStatus>(devices.length)
  let next = 0
  const worker = async () => {
    while (next < devices.length) {
      const index = next++
      const device = devices[index]!
      statuses[index] = await checkDeviceStatus(device, ssh, runCommand, process.platform, companionSecret(device) ?? undefined)
    }
  }
  await Promise.all(Array.from({ length: Math.min(workerCount, devices.length) }, worker))
  return statuses
}

export async function sendShutdownCommand(
  device: Device,
  force: boolean,
  ssh: Settings['ssh'],
  runner: CommandRunner = runCommand,
  companionSecret?: string,
  companionRunner: CompanionRunner = requestCompanion,
): Promise<void> {
  if (device.remoteMethod === 'none') throw new AppError(409, 'Remote shutdown is not configured for this device.')
  if ((device.remoteMethod || 'ssh') === 'companion') {
    if (!companionSecret) throw new AppError(503, 'Companion shutdown is not configured on the homelab server.')
    const accepted = await companionRunner(device, companionSecret, force ? 'shutdown-force' : 'shutdown-safe')
    if (!accepted) throw new Error('Companion command failed')
    return
  }
  if (!ssh) throw new AppError(503, 'SSH shutdown is not configured on the homelab server.')
  const accepted = await runner('ssh', sshArguments(device, ssh, force ? 'shutdown-force' : 'shutdown-safe'), SSH_TIMEOUT_MS)
  if (!accepted) throw new Error('SSH command failed')
}

export async function sendWakeDisplayCommand(device: Device, secret: string): Promise<void> {
  try {
    const payload = await requestCompanionPayload(device, secret, '/v1/wake-display', '{}', fetch, Date.now, 8000)
    if (payload.accepted === true) return
  }
  catch (error) {
    if (error instanceof AppError) throw error
  }
  throw new AppError(502, 'Companion could not wake the display. Check device status and Companion diagnostics.')
}

export async function sendPowerCommand(device: Device, input: PowerInput, ssh: Settings['ssh'], secret?: string, companionRunner: CompanionRunner = requestCompanion): Promise<void> {
  if (input.action === 'shutdown') return sendShutdownCommand(device, input.force, ssh, runCommand, secret, companionRunner)
  if (device.remoteMethod !== 'companion') throw new AppError(409, 'Sleep and hibernate require Companion.')
  if (input.force) throw new AppError(400, 'Force is only allowed for shutdown.')
  if (!secret) throw new AppError(503, 'Companion is not configured on the homelab server.')
  if (!await companionRunner(device, secret, input.action)) throw new Error('Companion power command failed')
}
