import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { DeviceStore } from '../../server/core/database.ts'
import { parseFavoriteId, parseFavoriteInput } from '../../server/core/favorites.ts'

test('favorites accept local services, ports, paths, queries and fragments', () => {
  for (const url of ['http://192.168.1.10:8080/admin', 'https://NAS.local:8006/', 'http://MY-PC/', 'https://homelab.example.com/app?view=all#status', 'http://[::1]:9000/']) {
    assert.deepEqual(parseFavoriteInput({ name: '  Mi servicio  ', url: ` ${url} ` }), { name: 'Mi servicio', url: new URL(url).href, order: 0, active: true })
  }
  assert.equal(parseFavoriteInput({ name: 'NAS', url: 'HTTPS://NAS.LOCAL:443' }).url, 'https://nas.local/')
})

test('favorites reject unsafe links, credentials, invalid data and identifiers', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,test', 'file:///C:/test', 'ftp://nas.local/', '//nas.local/', 'nas.local', 'https:example.com', 'https://user:password@nas.local', 'https://nas.\nlocal/', '', 'https://nas.local/' + 'x'.repeat(2048), 42]) {
    assert.throws(() => parseFavoriteInput({ name: 'NAS', url }), { statusCode: 400 })
  }
  for (const input of [null, [], {}, { name: '', url: 'http://nas/' }, { name: 'x'.repeat(81), url: 'http://nas/' }, { name: 'NAS\u0000', url: 'http://nas/' }, { name: 'NAS', url: 'http://nas/', id: 'custom' }]) {
    assert.throws(() => parseFavoriteInput(input), { statusCode: 400 })
  }
  for (const id of [undefined, '', '../devices', "'; DROP TABLE favorites; --"]) {
    assert.throws(() => parseFavoriteId(id), { statusCode: 404 })
  }
})

test('favorites persist, edit and delete independently of devices and reject duplicates', () => {
  const directory = mkdtempSync(join(tmpdir(), 'homelab-favorites-test-'))
  const path = join(directory, 'test.sqlite')
  let store = new DeviceStore(path)
  try {
    const device = store.create({ name: 'PC', mac: 'AA:BB:CC:DD:EE:FF', address: null, sshUser: null, remoteMethod: 'none' })
    const input = parseFavoriteInput({ name: 'NAS', url: 'https://nas.local' })
    const favorite = store.favorites.create(input, 1000)
    assert.equal(parseFavoriteId(favorite.id), favorite.id)
    assert.throws(() => store.favorites.create(parseFavoriteInput({ ...input, url: 'HTTPS://NAS.LOCAL:443/' })), { statusCode: 409 })
    const other = store.favorites.create({ name: 'Admin', url: 'http://nas.local:9000/' })
    assert.throws(() => store.favorites.update(other.id, input), { statusCode: 409 })
    const updated = store.favorites.update(favorite.id, { name: "'; DROP TABLE devices; --", url: 'https://nas.local/files?view=all#home' }, 2000)
    assert.equal(updated.createdAt, favorite.createdAt)
    assert.equal(updated.updatedAt, '1970-01-01T00:00:02.000Z')
    assert.deepEqual(store.get(device.id), device)
    store.close()
    store = new DeviceStore(path)
    assert.deepEqual({ ...store.favorites.get(favorite.id) }, { ...updated })
    assert.equal(store.favorites.read().items.length, 2)
    store.favorites.remove(favorite.id)
    assert.throws(() => store.favorites.get(favorite.id), { statusCode: 404 })
    assert.throws(() => store.favorites.update(favorite.id, input), { statusCode: 404 })
    assert.throws(() => store.favorites.remove(favorite.id), { statusCode: 404 })
    assert.equal(store.favorites.read().items[0]?.id, other.id)
    assert.deepEqual(store.get(device.id), device)
  }
  finally { store.close(); rmSync(directory, { recursive: true, force: true }) }
})

test('version 5 migrates once while preserving device history', () => {
  const directory = mkdtempSync(join(tmpdir(), 'homelab-favorites-migration-test-'))
  const path = join(directory, 'test.sqlite')
  let store: DeviceStore | undefined
  try {
    const legacy = new DatabaseSync(path)
    legacy.exec(`
      CREATE TABLE devices (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, mac TEXT NOT NULL UNIQUE,
        createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, lastSentAt TEXT, lastAttemptMs INTEGER,
        address TEXT, sshUser TEXT, lastShutdownAttemptMs INTEGER, remoteMethod TEXT NOT NULL DEFAULT 'ssh',
        companionSecret TEXT, lastSeenAt TEXT
      );
      CREATE INDEX idx_devices_name_nocase ON devices(name COLLATE NOCASE, id);
      INSERT INTO devices (id, name, mac, createdAt, updatedAt, lastSentAt, remoteMethod, companionSecret)
        VALUES ('existing', 'Existing PC', 'AA:BB:CC:DD:EE:01', '2026-01-01', '2026-01-02', '2026-01-03', 'companion', 'legacy-secret');
      PRAGMA user_version = 5;
    `)
    legacy.close()
    store = new DeviceStore(path)
    const saved = store.get('existing')
    assert.equal(saved.lastSentAt, '2026-01-03')
    assert.equal(store.companionSecret(saved.id), 'legacy-secret')
    assert.deepEqual(store.favorites.read().items, [])
    const favorite = store.favorites.create(parseFavoriteInput({ name: 'NAS', url: 'https://nas.local' }))
    store.close()
    store = new DeviceStore(path)
    assert.deepEqual(store.get(saved.id), saved)
    assert.equal(store.favorites.read().items[0]?.id, favorite.id)
  }
  finally { store?.close(); rmSync(directory, { recursive: true, force: true }) }
})

test('imports SQLite once, reads manual edits on every request and protects invalid files', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'homelab-urls-'))
  const path = join(directory, 'test.sqlite')
  const file = join(directory, 'urls.json')
  const store = new DeviceStore(path)
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }) })
  const legacy = new DatabaseSync(path)
  legacy.exec("INSERT INTO favorites VALUES ('ca541089-6307-4e8e-9155-15527abc14fc', 'Legacy', 'http://legacy/', '2026', '2026')")
  legacy.close()
  const list = store.favorites
  assert.equal(list.read().items[0]?.name, 'Legacy')
  const manual = [{ name: 'NAS', url: 'https://nas', order: 2, active: false }, { name: 'TV', url: 'http://tv' }]
  writeFileSync(file, JSON.stringify(manual))
  const valid = list.read().items
  assert.deepEqual(valid.map(item => item.name), ['TV', 'NAS'])
  assert.equal(valid[1]?.active, false)
  assert.equal(list.read().items[0]?.id, valid[0]?.id)
  for (const bad of ['{', JSON.stringify([...manual, manual[0]]), ...[{ order: -1 }, { active: 'false' }, { url: 'javascript:alert(1)' }].map(fields => JSON.stringify([{ ...manual[0], ...fields }]))]) {
    writeFileSync(file, bad)
    assert.ok(list.read().warning)
    assert.deepEqual(list.read().items, valid)
    assert.throws(() => list.remove(valid[0]!.id), { statusCode: 409 })
    assert.equal(readFileSync(file, 'utf8'), bad)
  }
  writeFileSync(file, '[]')
  assert.deepEqual(list.read(), { items: [], warning: '' })
})
