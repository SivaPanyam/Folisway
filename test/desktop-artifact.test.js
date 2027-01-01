import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../scripts/desktop-artifact.js', import.meta.url))
const sha = value => createHash('sha256').update(value).digest('hex')

test('desktop artifact verification accepts the original package and rejects changed files', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'folisway-artifact-test-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const file = 'Folisway-1.2.3-linux-x64.deb'
  const contents = Buffer.from('synthetic artifact bytes')
  const lockfile = 'version = 4\n'
  const metadata = JSON.stringify({
    version: '1.2.3',
    platform: 'linux',
    architecture: 'x64',
    bundle: 'deb',
    target: 'x86_64-unknown-linux-gnu',
    profile: 'release',
    cargoLockSha256: sha(lockfile),
    artifact: { file, bytes: contents.length, sha256: sha(contents) },
  })
  await Promise.all([
    writeFile(join(folder, file), contents),
    writeFile(join(folder, 'build.json'), metadata),
    writeFile(join(folder, 'Cargo.lock'), lockfile),
    writeFile(join(folder, 'SHA256SUMS'), `${sha(contents)}  ${file}\n${sha(metadata)}  build.json\n${sha(lockfile)}  Cargo.lock\n`),
  ])
  const verify = () => spawnSync(process.execPath, [script, 'verify', folder], { encoding: 'utf8' })
  const original = verify()
  assert.equal(original.status, 0, original.stderr)
  assert.match(original.stdout, /Verified Folisway/)

  await writeFile(join(folder, file), 'modified')
  const modifiedPackage = verify()
  assert.equal(modifiedPackage.status, 1)
  assert.match(modifiedPackage.stderr, /Checksum or size mismatch/)

  await writeFile(join(folder, file), contents)
  await writeFile(join(folder, 'build.json'), metadata + '\n')
  const modifiedMetadata = verify()
  assert.equal(modifiedMetadata.status, 1)
  assert.match(modifiedMetadata.stderr, /SHA256SUMS does not match/)
})
