import type { FavoriteInput } from '../../shared/types/favorite.ts'
import { AppError } from './errors.ts'

// eslint-disable-next-line no-control-regex -- Reject control characters before URL parsing can silently strip them.
const controlCharacters = /[\u0000-\u001f\u007f]/

export function parseFavoriteInput(value: unknown): Required<FavoriteInput> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AppError(400, 'Datos de favorito no válidos.')
  }
  const input = value as Record<string, unknown>
  if (Object.keys(input).some(key => !['name', 'url', 'order', 'active'].includes(key))) {
    throw new AppError(400, 'Campo de favorito desconocido.')
  }
  const { order = 0, active = true } = input
  if (typeof order !== 'number' || !Number.isSafeInteger(order) || order < 0)
    throw new AppError(400, 'El orden debe ser un entero no negativo.')
  if (typeof active !== 'boolean') throw new AppError(400, 'Estado de favorito no válido.')
  if (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 80 || controlCharacters.test(input.name)) {
    throw new AppError(400, 'El nombre debe tener entre 1 y 80 caracteres válidos.')
  }
  if (typeof input.url !== 'string' || input.url.trim().length > 2048 || controlCharacters.test(input.url)) {
    throw new AppError(400, 'Introduce una URL válida de hasta 2048 caracteres.')
  }
  let url: URL
  try { url = new URL(input.url.trim()) }
  catch { throw new AppError(400, 'Introduce una URL completa que empiece por http:// o https://.') }
  if (!/^https?:\/\//i.test(input.url.trim()) || !['http:', 'https:'].includes(url.protocol) || !url.hostname) {
    throw new AppError(400, 'Solo se permiten URLs http:// o https://.')
  }
  if (url.username || url.password) throw new AppError(400, 'La URL no puede contener usuario ni contraseña.')
  if (url.href.length > 2048) throw new AppError(400, 'La URL es demasiado larga.')
  return { name: input.name.trim(), url: url.href, order, active }
}

export function parseFavoriteId(value: string | undefined): string {
  if (!value || !/^[a-f0-9]{64}$/.test(value) && !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(value)) {
    throw new AppError(404, 'Favorito no encontrado.')
  }
  return value
}
