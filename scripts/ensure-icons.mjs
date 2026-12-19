import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = dirname(fileURLToPath(import.meta.url))
const raw = ['icons-part1.txt', 'icons-part2.txt', 'icons-part3.txt']
  .map((f) => readFileSync(join(dir, f), 'utf8').trim())
  .join('')

const iconsMap = JSON.parse(raw)
const outDir = join(dir, '../public/icons')
mkdirSync(outDir, { recursive: true })

for (const [filename, b64] of Object.entries(iconsMap)) {
  writeFileSync(join(outDir, filename), Buffer.from(b64, 'base64'))
}
