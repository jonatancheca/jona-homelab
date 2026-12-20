import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test('favorites persist and can be disabled, reactivated and deleted on mobile', async ({ page, request }) => {
  const name = 'NAS-' + randomUUID()
  const url = 'https://nas.local/' + name
  const panel = page.locator('.favorites-section')
  const card = panel.getByRole('article', { name })
  try {
    await page.setViewportSize({ width: 320, height: 740 })
    await page.goto('/')
    await panel.getByRole('button', { name: 'Añadir favorito' }).click()
    await page.locator('[name=favorite-name]').fill(name)
    await page.locator('[name=favorite-url]').fill(url)
    await page.locator('[name=favorite-order]').fill('8')
    await page.getByLabel('Activo', { exact: true }).uncheck()
    await panel.getByText('Guardar favorito').click()
    await expect(card).toContainText('Orden 8 · Desactivado')
    await expect(card.getByRole('link')).toHaveCount(0)
    await page.reload()
    await expect(panel.getByRole('button', { name: 'Añadir favorito' })).toBeEnabled()
    await expect(card).toHaveCount(0)
    await panel.getByRole('button', { name: 'Gestionar favoritos' }).click()
    await card.getByTitle('Editar ' + name).click()
    await page.getByLabel('Activo', { exact: true }).check()
    await panel.getByText('Guardar favorito').click()
    await expect(card.getByRole('link')).toHaveAttribute('href', url)
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 740 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
    await card.getByTitle('Eliminar ' + name).click()
    await panel.getByRole('button', { name: 'Eliminar favorito', exact: true }).click()
    await expect(card).toHaveCount(0)
  }
  finally {
    const { items } = await (await request.get('/api/favorites')).json()
    for (const item of items) {
      if (item.url === url) await request.delete('/api/favorites/' + item.id, { data: {} })
    }
  }
})
