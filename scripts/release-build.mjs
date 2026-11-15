#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PLATFORMS = ['macos', 'linux', 'windows']
const FOLDERS = { macos: 'macos-arm64', linux: 'linux-x86_64', windows: 'windows-x64' }
const runner = fileURLToPath(import.meta.url)
const now = () => new Date().toISOString()
const assert = (condition, message) => {
  if (!condition) throw new Error(message)
}

export function parseArguments(argv) {
  const args = argv.filter((arg) => arg !== '--dry-run')
  assert(
    args.every((arg) => !arg.startsWith('-')),
    'Неизвестная опция; используйте --help или --dry-run'
  )
  const ref = args.length && !PLATFORMS.includes(args[0]) ? args.shift() : 'HEAD'
  assert(!/[\0\r\n]/.test(ref), 'Недопустимый Git ref')
  const selected = args.length ? args : PLATFORMS
  assert(
    selected.every((arg) => PLATFORMS.includes(arg)),
    'Платформы: macos linux windows'
  )
  return {
    ref,
    platforms: PLATFORMS.filter((name) => selected.includes(name)),
    dryRun: argv.includes('--dry-run')
  }
}

async function hash(file) {
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(file)) digest.update(chunk)
  return digest.digest('hex')
}

// lstat и явный обход: symlinks внутри .app не превращаются в повторные файлы.
async function filesIn(directory) {
  const files = []
  for (const name of (await fs.readdir(directory)).sort()) {
    const file = path.join(directory, name)
    const stat = await fs.lstat(file)
    if (stat.isDirectory()) files.push(...(await filesIn(file)))
    else if (stat.isFile()) files.push(file)
  }
  return files
}

async function exists(file) {
  try {
    await fs.access(file)
    return true
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}

async function reserve(directory, name) {
  await fs.mkdir(directory, { recursive: true })
  const stamp = now().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
  for (let index = 0; ; index++) {
    const suffix = index ? `-rebuild-${stamp}${index > 1 ? `-${index}` : ''}` : ''
    const candidate = path.join(directory, name + suffix)
    try {
      await fs.mkdir(candidate)
      return candidate
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
}

export async function peMachine(file) {
  const handle = await fs.open(file, 'r')
  try {
    const dos = Buffer.alloc(64)
    assert((await handle.read(dos, 0, dos.length, 0)).bytesRead === dos.length, 'Обрезанный DOS header')
    assert(dos.toString('ascii', 0, 2) === 'MZ', 'Отсутствует MZ header')
    const pe = Buffer.alloc(6)
    assert((await handle.read(pe, 0, 6, dos.readUInt32LE(60))).bytesRead === 6, 'Обрезанный PE header')
    assert(pe.toString('binary', 0, 4) === 'PE\0\0', 'Отсутствует PE header')
    return pe.readUInt16LE(4)
  } finally {
    await handle.close()
  }
}

export async function verifyAppImage(file) {
  const handle = await fs.open(file, 'r')
  try {
    const header = Buffer.alloc(64)
    assert((await handle.read(header, 0, 64, 0)).bytesRead === 64, 'Обрезанный ELF header')
    assert(header.toString('binary', 0, 4) === '\x7fELF', 'Отсутствует ELF header')
    assert(header[4] === 2 && header[5] === 1 && header.readUInt16LE(18) === 62, 'Ожидался ELF64 x86_64')
    assert(header.toString('binary', 8, 11) === 'AI\x02', 'Ожидался AppImage Type 2')
  } finally {
    await handle.close()
  }
}

export async function main(argv = process.argv.slice(2)) {
  if (argv.length === 1 && argv[0] === '--help') {
    console.log('node scripts/release-build.mjs [commit] [macos linux windows] [--dry-run]')
    return 0
  }
  const options = parseArguments(argv)
  let child
  let interrupted
  let killTimer
  const interrupt = (signal) => {
    interrupted = signal
    if (child?.pid) {
      const stop = (value) => {
        try {
          if (process.platform === 'win32') child?.kill(value)
          else process.kill(-child.pid, value)
        } catch (error) {
          if (error.code !== 'ESRCH') console.error(error.message)
        }
      }
      stop('SIGTERM')
      killTimer = setTimeout(() => stop('SIGKILL'), 5000)
      killTimer.unref()
    }
  }
  const onInt = () => interrupt('SIGINT')
  const onTerm = () => interrupt('SIGTERM')
  process.on('SIGINT', onInt)
  process.on('SIGTERM', onTerm)

  let root
  let work
  let source
  let output
  let metadata
  let originalState
  let current
  const env = { ...process.env, npm_config_engine_strict: 'true' }
  delete env.CI
  delete env.ELECTRON_RUN_AS_NODE
  const writeMetadata = async () => {
    if (!metadata) return
    const temporary = path.join(output, 'build.json.tmp')
    await fs.writeFile(temporary, JSON.stringify(metadata, null, 2) + '\n')
    await fs.rename(temporary, path.join(output, 'build.json'))
  }

  async function run(command, args, { cwd = root, log, extraEnv = {}, record = true } = {}) {
    assert(!interrupted, `Прервано: ${interrupted}`)
    const entry = { command, args, startedAt: now(), exitCode: null }
    if (current && record) {
      current.commands.push(entry)
      await writeMetadata()
    }
    const handle = log ? await fs.open(log, 'a') : undefined
    if (handle) await handle.write(`\n$ ${JSON.stringify([command, ...args])}\n`)
    let stdout = ''
    let stderr = ''
    try {
      const result = await new Promise((resolve, reject) => {
        child = spawn(command, args, {
          cwd,
          env: { ...env, ...extraEnv },
          shell: false,
          detached: process.platform !== 'win32',
          stdio: ['ignore', handle ? handle.fd : 'pipe', handle ? handle.fd : 'pipe']
        })
        child.stdout?.on('data', (data) => (stdout += data))
        child.stderr?.on('data', (data) => (stderr += data))
        child.on('error', reject)
        child.on('close', (code, signal) => resolve({ code, signal }))
      })
      entry.exitCode = result.code
      entry.signal = result.signal
      assert(!interrupted, `Прервано: ${interrupted}`)
      assert(result.code === 0, `${command}: exit ${result.code}${stderr ? `\n${stderr.trim()}` : ''}`)
      return stdout.trim()
    } finally {
      clearTimeout(killTimer)
      child = undefined
      await handle?.close()
      entry.finishedAt = now()
      if (current && record) await writeMetadata()
    }
  }

  async function state() {
    // Binary diff учитывает edits, не меняющие строку git status.
    return {
      head: await run('git', ['rev-parse', 'HEAD'], { record: false }),
      status: await run('git', ['status', '--porcelain=v1', '-uall'], { record: false }),
      diff: await run('git', ['diff', '--binary', 'HEAD'], { record: false })
    }
  }

  async function verifyChecksums() {
    const files = []
    for (const name of options.platforms) {
      const folder = path.join(output, FOLDERS[name])
      if (await exists(folder)) files.push(...(await filesIn(folder)))
    }
    files.sort()
    const rows = []
    for (const file of files)
      rows.push([await hash(file), path.relative(output, file).split(path.sep).join('/')])
    await fs.writeFile(
      path.join(output, 'SHA256SUMS.txt'),
      rows.map(([sum, file]) => `${sum}  ${file}\n`).join('')
    )
    for (const [sum, file] of rows) assert((await hash(path.join(output, file))) === sum, `Checksum: ${file}`)
    metadata.checksums = { status: 'pass', fileCount: rows.length, path: 'SHA256SUMS.txt' }
  }

  try {
    root = await run('git', ['rev-parse', '--show-toplevel'], { cwd: process.cwd() })
    originalState = await state()
    const commit = await run('git', ['rev-parse', '--verify', '--end-of-options', `${options.ref}^{commit}`])
    const short = await run('git', ['rev-parse', '--short=7', commit])
    const packageText = await run('git', ['show', `${commit}:package.json`])
    const pkg = JSON.parse(packageText)
    const lock = JSON.parse(await run('git', ['show', `${commit}:package-lock.json`]))
    assert(/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(pkg.version), 'Недопустимая версия')
    assert(
      !pkg.version.includes('..') && lock.version === pkg.version,
      'Версия package.json/lockfile не согласована'
    )
    const versions = Object.fromEntries(
      ['electron', 'electron-builder'].map((name) => {
        const version = lock.packages?.[`node_modules/${name}`]?.version
        assert(version, `В lockfile отсутствует ${name}`)
        return [name, version]
      })
    )
    const plan = {
      requestedRef: options.ref,
      commit,
      shortCommit: short,
      version: pkg.version,
      platforms: options.platforms
    }
    if (options.dryRun) {
      console.log(
        JSON.stringify(
          { ...plan, outputBase: path.join(root, 'release', pkg.version, short), dryRun: true },
          null,
          2
        )
      )
      return 0
    }
    output = await reserve(path.join(root, 'release', pkg.version), short)
    await fs.mkdir(path.join(output, 'logs'))
    metadata = {
      ...plan,
      status: 'building',
      startedAt: now(),
      finishedAt: null,
      host: { platform: process.platform, arch: process.arch, node: process.version },
      toolchain: versions,
      engines: pkg.engines,
      runnerSha256: await hash(runner),
      requestedPlatforms: options.platforms,
      platforms: Object.fromEntries(
        options.platforms.map((name) => [
          name,
          {
            status: 'pending',
            artifacts: [],
            commands: [],
            checks: {},
            error: null,
            logs: [`logs/${name}-build.log`, `logs/${name}-verify.log`]
          }
        ])
      )
    }
    await writeMetadata()
    console.log(`Сборка ${commit}: ${output}`)
    work = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-release-'))
    source = path.join(work, 'source')
    await fs.mkdir(source)
    await run('git', ['archive', '--format=tar', `--output=${path.join(work, 'source.tar')}`, commit])
    await run('tar', ['-xf', path.join(work, 'source.tar'), '-C', source])
    const sourceFiles = await filesIn(source)
    const sourceHashes = new Map()
    for (const file of sourceFiles) sourceHashes.set(file, await hash(file))
    metadata.source = {
      method: 'git archive',
      lockfileSha256: await hash(path.join(source, 'package-lock.json'))
    }
    env.TMPDIR = path.join(work, 'tmp')
    await fs.mkdir(env.TMPDIR)
    const product = pkg.productName ?? pkg.name
    assert(product && !/[\\/\0\r\n]/.test(product), 'Недопустимое имя приложения')

    for (const name of options.platforms) {
      if (interrupted) break
      current = metadata.platforms[name]
      current.status = 'building'
      current.startedAt = now()
      await writeMetadata()
      const buildLog = path.join(output, 'logs', `${name}-build.log`)
      const verifyLog = path.join(output, 'logs', `${name}-verify.log`)
      await fs.writeFile(buildLog, '')
      await fs.writeFile(verifyLog, '')
      const build = (command, args) => run(command, args, { cwd: source, log: buildLog })
      const verify = (command, args, extraEnv) =>
        run(command, args, { cwd: source, log: verifyLog, extraEnv })
      const folder = path.join(output, FOLDERS[name])
      try {
        // Предыдущая платформа не должна дать следующей старые artifacts.
        await fs.rm(path.join(source, 'release'), { recursive: true, force: true })
        if (name === 'macos') {
          assert(process.platform === 'darwin', 'macOS-сборка требует macOS host')
          assert(pkg.scripts?.build, 'В snapshot нет npm run build')
          for (const tool of ['codesign', 'ditto', 'lipo'])
            await fs.access(`/usr/bin/${tool}`, fs.constants.X_OK)
          await build('npm', ['--version'])
          await build('npm', ['ci'])
          await build('npm', ['run', 'build'])
          await build('npx', [
            '--no-install',
            'electron-builder',
            '--mac',
            '--arm64',
            '--dir',
            '--publish',
            'never'
          ])
          const built = path.join(source, 'release', 'mac-arm64', `${product}.app`)
          const target = path.join(folder, `${product}.app`)
          await fs.mkdir(folder)
          await build('ditto', [built, target])
          current.artifacts.push(path.relative(output, target))
          const plist = path.join(target, 'Contents', 'Info.plist')
          const appVersion = await run('/usr/libexec/PlistBuddy', [
            '-c',
            'Print :CFBundleShortVersionString',
            plist
          ])
          assert(appVersion === pkg.version, `Версия .app: ${appVersion}, ожидалась ${pkg.version}`)
          const executableName = await run('/usr/libexec/PlistBuddy', [
            '-c',
            'Print :CFBundleExecutable',
            plist
          ])
          assert(!/[\\/\0\r\n]/.test(executableName), 'Недопустимый executable')
          const executable = path.join(target, 'Contents', 'MacOS', executableName)
          const arch = await run('lipo', ['-archs', executable])
          assert(arch === 'arm64', `Архитектура .app: ${arch}`)
          assert(
            (await fs.stat(path.join(target, 'Contents', 'Resources', 'app.asar'))).size > 0,
            'Нет app.asar'
          )
          await fs.access(executable, fs.constants.X_OK)
          await verify('codesign', ['--verify', '--deep', '--strict', target])
          current.checks = { version: appVersion, architecture: arch, signature: 'pass' }
          const smoke = path.join(source, 'tests', 'e2e', 'packaged.spec.ts')
          if (await exists(smoke)) {
            // Старые commits игнорируют MDE_PACKAGED_EXECUTABLE. Их неизменённый
            // test открывает конечный bundle через штатный путь snapshot.
            await fs.rm(built, { recursive: true })
            await fs.symlink(target, built, 'dir')
            const report = path.join(work, 'smoke.json')
            await verify(
              'npx',
              [
                '--no-install',
                'playwright',
                'test',
                'tests/e2e/packaged.spec.ts',
                '--workers=1',
                '--retries=0',
                '--reporter=json',
                `--output=${path.join(work, 'smoke-results')}`
              ],
              { MDE_PACKAGED_EXECUTABLE: executable, PLAYWRIGHT_JSON_OUTPUT_FILE: report }
            )
            const summary = JSON.parse(await fs.readFile(report, 'utf8'))
            assert(
              summary.stats.expected > 0 &&
                summary.stats.skipped === 0 &&
                summary.stats.unexpected === 0 &&
                summary.stats.flaky === 0,
              'Smoke не прошёл или был пропущен'
            )
            await fs.copyFile(report, path.join(output, 'logs', 'macos-smoke.json'))
            current.checks.packagedSmoke = 'pass'
          } else current.checks.packagedSmoke = 'not-run: test отсутствует'
        } else {
          const script = name === 'linux' ? 'dist:linux:docker' : 'dist:win:docker'
          assert(
            pkg.scripts?.[script] && (await exists(path.join(source, 'scripts/build-docker.mjs'))),
            `В snapshot нет ${script} / scripts/build-docker.mjs`
          )
          await build('docker', ['info', '--format', '{{.ServerVersion}} {{.OSType}} {{.Architecture}}'])
          await build('npm', ['run', script])
          const extension = name === 'linux' ? '.AppImage' : '.exe'
          const artifacts = (await fs.readdir(path.join(source, 'release'))).filter((file) =>
            file.endsWith(extension)
          )
          assert(artifacts.length === 1, `Ожидался один ${extension}, найдено ${artifacts.length}`)
          await fs.mkdir(folder)
          const built = path.join(source, 'release', artifacts[0])
          const target = path.join(folder, artifacts[0])
          await fs.copyFile(built, target)
          current.artifacts.push(path.relative(output, target))
          assert((await hash(built)) === (await hash(target)), 'Копия артефакта отличается')
          if (name === 'linux') {
            await verifyAppImage(target)
            await fs.chmod(target, (await fs.stat(target)).mode | 0o111)
            current.checks = { format: 'AppImage Type 2 / ELF64', architecture: 'x86_64', runtime: 'not-run' }
          } else {
            await peMachine(target)
            const unpacked = path.join(work, 'windows-payload')
            await fs.mkdir(unpacked)
            // Распаковка NSIS в контейнере, без исполнения Windows EXE.
            // Launcher может быть x86, поэтому проверяется вложенное приложение.
            const image = env.MDE_DOCKER_IMAGE ?? 'node:24.22.0-bookworm-slim'
            await verify('docker', [
              'run',
              '--rm',
              '-v',
              `${target}:/input.exe:ro`,
              '-v',
              `${unpacked}:/payload`,
              image,
              'bash',
              '-lc',
              'set -e; apt-get update -qq; apt-get install -y -qq p7zip-full; ' +
                '7z x -y -o/payload /input.exe; ' +
                'find /payload -type f \\( -name "*.7z" -o -name "*.zip" \\) -print0 | ' +
                'while IFS= read -r -d "" archive; do 7z x -y "-o${archive}.contents" "$archive"; done'
            ])
            const executables = (await filesIn(unpacked)).filter(
              (file) => path.basename(file) === `${product}.exe`
            )
            assert(
              executables.length === 1,
              'Не найден однозначный executable приложения внутри portable EXE'
            )
            assert((await peMachine(executables[0])) === 0x8664, 'Вложенное Windows-приложение не x64')
            current.checks = {
              format: 'NSIS portable / PE',
              payloadArchitecture: 'x64',
              runtime: 'not-run',
              verifierImage: image
            }
          }
        }
        await fs.appendFile(verifyLog, JSON.stringify(current.checks, null, 2) + '\n')
        current.status = 'success'
      } catch (error) {
        current.status = 'failed'
        current.error = error.message
        await fs.appendFile(verifyLog, `${error.stack}\n`)
        const diagnostics = path.join(work, 'smoke-results')
        if (name === 'macos' && (await exists(diagnostics))) {
          await fs.cp(diagnostics, path.join(output, 'logs', 'macos-failure'), { recursive: true })
        }
        if (name === 'macos' && (await exists(path.join(work, 'smoke.json')))) {
          await fs.copyFile(path.join(work, 'smoke.json'), path.join(output, 'logs', 'macos-smoke.json'))
        }
      } finally {
        current.finishedAt = now()
        console.log(`${name}: ${current.status}${current.error ? ` — ${current.error}` : ''}`)
        await writeMetadata()
        current = undefined
      }
    }
    assert(!interrupted, `Прервано: ${interrupted}`)
    for (const [file, expected] of sourceHashes)
      assert((await hash(file)) === expected, `Изменён snapshot source: ${file}`)
    metadata.source.filesUnchanged = true
    await verifyChecksums()
    assert(
      JSON.stringify(await state()) === JSON.stringify(originalState),
      'Рабочее дерево или HEAD изменились во время сборки'
    )
    metadata.workingTreeUnchanged = true
    const successful = Object.values(metadata.platforms).filter((item) => item.status === 'success').length
    metadata.status = successful === options.platforms.length ? 'success' : successful ? 'partial' : 'failed'
  } catch (error) {
    if (!metadata) throw error
    metadata.status = 'failed'
    metadata.error = error.message
    for (const item of Object.values(metadata.platforms)) {
      if (item.status === 'pending' || item.status === 'building') {
        item.status = 'failed'
        item.error = error.message
      }
    }
    await fs.appendFile(path.join(output, 'logs', 'build-error.log'), `${error.stack}\n`)
  } finally {
    try {
      try {
        if (work) await fs.rm(work, { recursive: true, force: true })
        if (metadata) metadata.temporaryDirectoryRemoved = true
      } catch (error) {
        if (metadata) {
          metadata.status = 'failed'
          metadata.temporaryDirectoryRemoved = false
          metadata.cleanupError = error.message
        }
      }
      if (metadata) {
        metadata.finishedAt = now()
        await writeMetadata()
      }
    } finally {
      clearTimeout(killTimer)
      process.off('SIGINT', onInt)
      process.off('SIGTERM', onTerm)
    }
  }
  console.log(`${metadata.status}: ${output}`)
  return metadata.status === 'success' ? 0 : 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === runner) {
  main()
    .then((code) => {
      process.exitCode = code
    })
    .catch((error) => {
      console.error(error.message)
      process.exitCode = 1
    })
}
