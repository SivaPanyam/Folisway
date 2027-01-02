import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

for (const directory of ['src', 'scripts', 'test']) {
  for (const file of readdirSync(directory, { recursive: true })) {
    if (directory === 'src' && file.endsWith('.js')) {
      console.error('Application modules must use strict TypeScript: src/' + file)
      process.exit(1)
    }
    if (!file.endsWith('.js')) continue
    const result = spawnSync(process.execPath, ['--check', directory + '/' + file], { stdio: 'inherit' })
    if (result.status !== 0) process.exit(result.status ?? 1)
  }
}
