import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Scratch folder for run scripts + screenshots — gitignored, not part of any
// automation project. The Run tab is fully self-contained: the pytest file it
// sends already has its own driver fixture (server/udid/platform) baked in,
// so nothing here needs to read an existing local test project.
const RUN_DIR = path.join(__dirname, '.runner-tmp')
const PYTHON_BIN = process.env.PYTHON_BIN || 'python3'

function runnerMiddleware(req, res, next) {
  if (req.url === '/api/health' && req.method === 'GET') {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ ok: true, runDir: RUN_DIR }))
    return
  }

  if (req.url === '/api/run' && req.method === 'POST') {
    const chunks = []
    req.on('data', (chunk) => {
      chunks.push(chunk)
    })
    req.on('end', () => {
      // Concat raw Buffer chunks before decoding — concatenating chunks as
      // strings (`body += chunk`) can corrupt a multi-byte UTF-8 character
      // that TCP happened to split across two chunks.
      const body = Buffer.concat(chunks).toString('utf-8')
      let payload
      try {
        payload = JSON.parse(body || '{}') || {}
      } catch (e) {
        res.statusCode = 400
        res.end(JSON.stringify({ error: 'Invalid JSON body' }))
        return
      }

      const { code, slug, udid, platformName } = payload
      if (!code || !slug) {
        res.statusCode = 400
        res.end(JSON.stringify({ error: 'Missing code or slug' }))
        return
      }

      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Transfer-Encoding': 'chunked',
      })
      const write = (line) => res.write(line + '\n')

      try {
        fs.mkdirSync(RUN_DIR, { recursive: true })

        const scriptFile = path.join(RUN_DIR, `run_${slug}.py`)
        fs.writeFileSync(scriptFile, code, 'utf-8')
        write(`[runner] Wrote ${path.relative(__dirname, scriptFile)}`)
        if (udid) write(`[runner] Device UDID: ${udid}`)
        if (platformName) write(`[runner] Platform: ${platformName}`)
        write(`[runner] Running: pytest run_${slug}.py -v`)
        write('')

        const child = spawn(PYTHON_BIN, ['-m', 'pytest', `run_${slug}.py`, '-v', '-s', '--color=no', '-p', 'no:cacheprovider'], {
          cwd: RUN_DIR,
          shell: true,
        })

        child.stdout.on('data', (data) => res.write(data))
        child.stderr.on('data', (data) => res.write(data))

        child.on('close', (code) => {
          write('')
          write(`[runner] Process exited with code ${code}`)
          res.end()
        })

        child.on('error', (err) => {
          write('')
          write(`[runner] Failed to start pytest: ${err.message}`)
          write('[runner] Make sure Python + pytest + Appium-Python-Client are installed and in PATH.')
          // Always emit an explicit exit-code line, even on a spawn failure —
          // the client parses this to tell "ran and failed" apart from "never ran",
          // and a spawn error otherwise looks exactly like a silent success.
          write(`[runner] Process exited with code 1`)
          res.end()
        })

        // Use res' close (response/connection lifecycle), not req's — the
        // request stream already ends as soon as the body above finishes
        // reading, which fires well before the client actually disconnects.
        res.on('close', () => {
          if (!res.writableEnded) child.kill()
        })
      } catch (err) {
        write(`[runner] Error: ${err.message}`)
        write(`[runner] Process exited with code 1`)
        res.end()
      }
    })
    return
  }

  next()
}

function runnerPlugin() {
  return {
    name: 'qa-runner-middleware',
    configureServer(server) {
      server.middlewares.use(runnerMiddleware)
    },
    configurePreviewServer(server) {
      server.middlewares.use(runnerMiddleware)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), runnerPlugin()],
})
