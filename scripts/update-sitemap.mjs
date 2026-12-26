/** Tulis dist/sitemap.xml dengan lastmod hari ini (template ada di public/). */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const template = resolve(root, 'public/sitemap.xml')
// Deploy cepat membangun ke dist-next lalu swap; argumen pertama = outDir.
const output = resolve(root, process.argv[2] || 'dist', 'sitemap.xml')

if (!existsSync(template)) {
  console.warn('[sitemap] public/sitemap.xml tidak ada — dilewati')
  process.exit(0)
}

const today = new Date().toISOString().slice(0, 10)
const xml = readFileSync(template, 'utf8').replace(/<lastmod>[^<]*<\/lastmod>/g, `<lastmod>${today}</lastmod>`)
writeFileSync(output, xml)
console.log(`[sitemap] lastmod diperbarui ke ${today}`)
