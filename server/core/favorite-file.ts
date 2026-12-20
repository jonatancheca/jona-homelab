import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Favorite, FavoriteInput, FavoriteList } from '../../shared/types/favorite.ts'
import { parseFavoriteId, parseFavoriteInput } from './favorites.ts'
import { AppError } from './errors.ts'

function parseList(value: unknown): Favorite[] {
  if (!Array.isArray(value)) throw new Error('Invalid list')
  const ids = new Set<string>()
  const urls = new Set<string>()
  return value.map((row): Favorite => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Invalid favorite')
    const { id, createdAt = '', updatedAt = '', ...fields } = row
    const input = parseFavoriteInput(fields)
    // Keep references stable across reads of hand-written entries without an ID.
    const key = id === undefined ? createHash('sha256').update(input.url).digest('hex') : parseFavoriteId(id)
    if (typeof key !== 'string' || typeof createdAt !== 'string' || typeof updatedAt !== 'string' || ids.has(key) || urls.has(input.url))
      throw new Error('Invalid or duplicate favorite')
    ids.add(key)
    urls.add(input.url)
    return { id: key, ...input, createdAt, updatedAt }
  }).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'es'))
}

function writeFile(path: string, data: string) {
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temp, data, { mode: 0o600, flag: 'wx' })
    renameSync(temp, path)
  }
  finally { rmSync(temp, { force: true }) }
}

export class FavoriteFile {
  private readonly path: string
  private readonly backup: string
  private readonly legacy: () => unknown[]

  constructor(databasePath: string, legacy: () => unknown[]) {
    this.path = join(dirname(databasePath), 'urls.json')
    this.backup = this.path + '.bak'
    this.legacy = legacy
  }

  private save(items: Favorite[]) {
    const data = JSON.stringify(items, null, 2) + '\n'
    writeFile(this.path, data)
    writeFile(this.backup, data)
  }

  read(): FavoriteList {
    if (!existsSync(this.path) && !existsSync(this.backup)) this.save(parseList(this.legacy()))
    let items: Favorite[]
    try {
      items = parseList(JSON.parse(readFileSync(this.path, 'utf8').replace(/^\uFEFF/, '')))
    }
    catch {
      const warning = 'No se puede leer urls.json. Corrige el fichero para volver a editar.'
      try {
        return { items: parseList(JSON.parse(readFileSync(this.backup, 'utf8'))), warning: warning + ' Se muestra la última copia válida.' }
      }
      catch { throw new AppError(503, warning) }
    }
    const data = JSON.stringify(items, null, 2) + '\n'
    if (!existsSync(this.backup) || readFileSync(this.backup, 'utf8') !== data) writeFile(this.backup, data)
    return { items, warning: '' }
  }

  private writable() {
    const { items, warning } = this.read()
    if (warning) throw new AppError(409, warning)
    return items
  }

  get(id: string, items = this.read().items) {
    const item = items.find(row => row.id === id)
    if (!item) throw new AppError(404, 'Favorito no encontrado.')
    return item
  }

  create(input: FavoriteInput, now = Date.now()) {
    const timestamp = new Date(now).toISOString()
    return this.put(this.writable(), { ...parseFavoriteInput(input), id: randomUUID(), createdAt: timestamp, updatedAt: timestamp })
  }

  update(id: string, input: FavoriteInput, now = Date.now()) {
    const items = this.writable()
    const previous = this.get(id, items)
    return this.put(items, { ...previous, ...parseFavoriteInput(input), updatedAt: new Date(now).toISOString() })
  }

  private put(items: Favorite[], item: Favorite) {
    const others = items.filter(row => row.id !== item.id)
    if (others.some(row => row.url === item.url)) throw new AppError(409, 'Esta URL ya está guardada en favoritos.')
    this.save([...others, item])
    return item
  }

  remove(id: string) {
    const items = this.writable()
    this.get(id, items)
    this.save(items.filter(row => row.id !== id))
  }
}
