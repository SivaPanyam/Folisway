import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { appendFile, copyFile, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

const targets = {
  'x86_64-pc-windows-msvc': { platform: 'windows', architecture: 'x64', bundle: 'nsis', extension: '.exe' },
  'x86_64-unknown-linux-gnu': { platform: 'linux', architecture: 'x64', bundle: 'deb', extension: '.deb' },
  'aarch64-apple-darwin': { platform: 'macos', architecture: 'arm64', bundle: 'app', extension: '.tar.gz' },
}

async function digest(file) {
  const hash = createHash('sha256')
  let bytes = 0
  for await (const chunk of createReadStream(file)) {
    bytes += chunk.length
    hash.update(chunk)
  }
  if (bytes === 0) throw new Error(`Empty release artifact: ${file}`)
  return { bytes, sha256: hash.digest('hex') }
}

function toolVersion(command) {
  return execFileSync(command, ['--version'], { encoding: 'utf8' }).trim()
}

function artifactName(version, target) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version) || !Object.hasOwn(targets, target)) {
    throw new Error('Invalid desktop version or Rust target.')
  }
  return `Folisway-${version}-${targets[target].platform}-${targets[target].architecture}`
}

async function stage(bundle, target) {
  const config = JSON.parse(await readFile('src-tauri/tauri.conf.json', 'utf8'))
  const name = artifactName(config.version, target)
  const details = targets[target]
  if (bundle !== details.bundle) throw new Error(`Unexpected bundle ${bundle} for ${target}.`)
  const sourceDir = join('src-tauri', 'target', target, 'release', 'bundle', bundle === 'app' ? 'macos' : bundle)
  const matches = (await readdir(sourceDir, { withFileTypes: true })).filter(entry =>
    bundle === 'app' ? entry.isDirectory() && entry.name.endsWith('.app')
      : entry.isFile() && entry.name.endsWith(bundle === 'nsis' ? '-setup.exe' : '.deb'),
  )
  if (matches.length !== 1) throw new Error(`Expected one ${bundle} package in ${sourceDir}.`)
  const path = await mkdtemp(join(process.env.RUNNER_TEMP || tmpdir(), 'folisway-artifact-'))
  const file = name + details.extension
  const source = join(sourceDir, matches[0].name)
  const destination = join(path, file)
  if (bundle === 'app') {
    execFileSync('tar', ['-czf', destination, '-C', dirname(source), basename(source)], { stdio: 'inherit' })
    const members = execFileSync('tar', ['-tzf', destination], { encoding: 'utf8' }).split(/\r?\n/)
    if (!members.includes(matches[0].name + '/Contents/Info.plist')
      || !members.some(member => member.startsWith(matches[0].name + '/Contents/MacOS/') && !member.endsWith('/'))) {
      throw new Error('The packaged macOS application is incomplete.')
    }
  } else {
    await copyFile(source, destination)
    if ((await digest(source)).sha256 !== (await digest(destination)).sha256) throw new Error('Package copy failed validation.')
  }
  await copyFile('src-tauri/Cargo.lock', join(path, 'Cargo.lock'))
  const metadata = {
    version: config.version,
    ...details,
    target,
    commit: process.env.GITHUB_SHA || execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    runId: process.env.GITHUB_RUN_ID || null,
    profile: 'release',
    node: process.version,
    rust: toolVersion('rustc'),
    cargo: toolVersion('cargo'),
    cargoLockSha256: (await digest(join(path, 'Cargo.lock'))).sha256,
    packageLockSha256: (await digest('package-lock.json')).sha256,
    artifact: { file, ...await digest(destination) },
  }
  await writeFile(join(path, 'build.json'), JSON.stringify(metadata, null, 2) + '\n')
  const manifest = [
    metadata.artifact.sha256 + '  ' + file,
    (await digest(join(path, 'build.json'))).sha256 + '  build.json',
    metadata.cargoLockSha256 + '  Cargo.lock',
  ]
  await writeFile(join(path, 'SHA256SUMS'), manifest.join('\n') + '\n')
  await verify(path)
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `name=${name}\npath=${path}\n`)
  console.log(path)
}

async function verify(folder) {
  const path = resolve(folder)
  const metadata = JSON.parse(await readFile(join(path, 'build.json'), 'utf8'))
  const name = artifactName(metadata.version, metadata.target)
  const details = targets[metadata.target]
  const file = name + details.extension
  if (metadata.artifact?.file !== file || metadata.platform !== details.platform
    || metadata.architecture !== details.architecture || metadata.bundle !== details.bundle
    || metadata.profile !== 'release') {
    throw new Error('Unexpected desktop artifact metadata.')
  }
  const artifact = await digest(join(path, file))
  if (artifact.sha256 !== metadata.artifact.sha256 || artifact.bytes !== metadata.artifact.bytes) {
    throw new Error(`Checksum or size mismatch for ${file}.`)
  }
  const lockfile = await digest(join(path, 'Cargo.lock'))
  if (lockfile.sha256 !== metadata.cargoLockSha256) throw new Error('Checksum mismatch for Cargo.lock.')
  const expectedManifest = [
    artifact.sha256 + '  ' + file,
    (await digest(join(path, 'build.json'))).sha256 + '  build.json',
    lockfile.sha256 + '  Cargo.lock',
  ]
  const manifest = (await readFile(join(path, 'SHA256SUMS'), 'utf8')).trim().split(/\r?\n/)
  if (manifest.join('\n') !== expectedManifest.join('\n')) throw new Error('SHA256SUMS does not match the package, metadata and lockfile.')
  console.log(`Verified ${file} (${artifact.bytes} bytes)`)
}

const [command, arg, target] = process.argv.slice(2)
if (command === 'stage' && arg && target) await stage(arg, target)
else if (command === 'verify' && arg && !target) await verify(arg)
else throw new Error('Use stage <bundle> <rust-target> or verify <artifact-directory>.')
