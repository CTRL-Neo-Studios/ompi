// bun run e2e — start the e2e host (real Rust host, real omp) and the Nuxt dev server, then print
// the URL that drives the app from a browser. Ctrl-C stops both.
//
//   bun run e2e [--workspace DIR]
//
// The host's workspace defaults to $TMPDIR/ompi-e2e/workspace. omp runs with its own agent folder,
// $TMPDIR/ompi-e2e/agent (`--agent DIR`), so test sessions never land in ~/.omp/agent. That folder
// has no logins: models that need one (cloud providers) aren't available, local ones (Ollama) are.
import { spawn } from 'bun'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const passthrough = process.argv.slice(2)

function lines(stream: ReadableStream<Uint8Array>, each: (line: string) => void): void {
  void (async () => {
    const decoder = new TextDecoder()
    let buf = ''
    for await (const chunk of stream) {
      buf += decoder.decode(chunk, { stream: true })
      let nl
      while ((nl = buf.indexOf('\n')) >= 0) {
        each(buf.slice(0, nl))
        buf = buf.slice(nl + 1)
      }
    }
  })()
}

const waitFor = <T>(start: (resolve: (v: T) => void) => void, what: string, ms: number): Promise<T> =>
  Promise.race([
    new Promise<T>(start),
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`timed out waiting for ${what}`)), ms)),
  ])

const hostProc = spawn(['cargo', 'run', '--quiet', '--features', 'e2e', '--bin', 'ompi-e2e', '--', ...passthrough], {
  cwd: join(root, 'src-tauri'),
  stdout: 'pipe',
  stderr: 'inherit',
})
const devProc = spawn(['bun', 'run', 'dev'], { cwd: root, stdout: 'pipe', stderr: 'inherit', env: { ...process.env, FORCE_COLOR: '0' } })

const stop = () => {
  hostProc.kill()
  devProc.kill()
}
process.on('SIGINT', () => {
  stop()
  process.exit(0)
})

try {
  const [host, page] = await Promise.all([
    waitFor<{ port: string, token: string, workspace: string }>((resolve) => {
      lines(hostProc.stdout, (line) => {
        const m = /OMPI_E2E port=(\d+) token=([0-9a-f]+) workspace=(.+)/.exec(line)
        if (m) resolve({ port: m[1]!, token: m[2]!, workspace: m[3]! })
        else console.log(`[host] ${line}`)
      })
    }, 'the e2e host (first build can take a few minutes)', 10 * 60_000),
    waitFor<string>((resolve) => {
      lines(devProc.stdout, (line) => {
        // eslint-disable-next-line no-control-regex
        const m = /Local:\s+(http:\/\/\S+)/.exec(line.replace(/\u001B\[[0-9;]*m/g, ''))
        if (m) resolve(m[1]!)
      })
    }, 'the Nuxt dev server', 2 * 60_000),
  ])
  const url = `${page.replace(/\/$/, '')}/?e2e=${encodeURIComponent(`ws://127.0.0.1:${host.port}/${host.token}`)}`
  console.log(`\nompi e2e ready\n  workspace: ${host.workspace}\n  open:      ${url}\n`)
  await Promise.race([hostProc.exited, devProc.exited])
  console.error('one of the e2e processes exited; stopping')
}
catch (e) {
  console.error(e instanceof Error ? e.message : e)
  process.exitCode = 1
}
stop()
