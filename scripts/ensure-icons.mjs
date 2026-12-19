import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const iconsMap = JSON.parse(readFileSync(join(root, 'scripts/icons-data.json'), 'utf8'))
const outDir = join(root, 'public/icons')
mkdirSync(outDir, { recursive: true })

for (const [filename, b64] of Object.entries(iconsMap)) {
  writeFileSync(join(outDir, filename), Buffer.from(b64, 'base64'))
}
