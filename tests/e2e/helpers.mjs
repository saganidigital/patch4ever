import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

/**
 * Dynamically imports a module relative to REPO_ROOT inside a test() callback.
 * Fails cleanly with AssertionError if the file does not exist yet.
 */
export async function dynamicImport(relPath, { bustCache = false } = {}) {
  const absPath = path.resolve(REPO_ROOT, relPath)
  if (!fs.existsSync(absPath)) {
    throw new assert.AssertionError({
      message: `Missing module: ${relPath} (resolved to ${absPath})`,
      operator: 'exists',
    })
  }
  let url = pathToFileURL(absPath).href
  if (bustCache) {
    url += `?t=${Date.now()}-${Math.random().toString(36).slice(2)}`
  }
  return import(url)
}

/**
 * Creates a unique scratch directory under os.tmpdir() and deletes it recursively in finally.
 */
export async function withTempDir(fn) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'p4e-e2e-'))
  try {
    return await fn(dir)
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
  }
}

/**
 * Creates realistic Node IncomingMessage (PassThrough) and ServerResponse mocks.
 * Supports both pre-parsed req.body and raw streaming chunks, plus req.destroy() detection.
 */
export function createMockReqRes({
  method = 'GET',
  url = '/',
  headers = {},
  body,
  rawBody,
  socketRemoteAddress = '127.0.0.1',
  socketEncrypted = false,
  query,
} = {}) {
  const req = new PassThrough()
  req.method = String(method).toUpperCase()
  req.url = url

  const normalizedHeaders = {}
  for (const [k, v] of Object.entries(headers || {})) {
    if (v !== undefined) {
      normalizedHeaders[k.toLowerCase()] = v
    }
  }
  req.headers = normalizedHeaders
  req.socket = {
    remoteAddress: socketRemoteAddress,
    encrypted: Boolean(socketEncrypted),
  }
  req.connection = req.socket

  if (query !== undefined) {
    req.query = query
  } else {
    try {
      const parsedUrl = new URL(url, 'http://localhost')
      req.query = Object.fromEntries(parsedUrl.searchParams.entries())
    } catch {
      req.query = {}
    }
  }

  req.destroyCalled = false
  const origDestroy = req.destroy.bind(req)
  req.destroy = (...args) => {
    req.destroyCalled = true
    req.pause()
    return origDestroy(...args)
  }

  if (body !== undefined) {
    req.body = body
  }

  if (rawBody !== undefined) {
    const chunks = Array.isArray(rawBody) ? rawBody : [rawBody]
    for (const chunk of chunks) {
      if (chunk !== undefined && chunk !== null) {
        req.write(Buffer.isBuffer(chunk) || ArrayBuffer.isView(chunk) ? chunk : String(chunk))
      }
    }
    req.end()
  } else {
    req.end()
  }

  const headerMap = new Map()
  const chunks = []
  let resolveDone
  const done = new Promise((resolve) => {
    resolveDone = resolve
  })

  const res = {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    done,
    setHeader(name, value) {
      const key = String(name).toLowerCase()
      if (key === 'set-cookie') {
        const list = Array.isArray(value) ? value.map(String) : [String(value)]
        headerMap.set(key, { name: 'Set-Cookie', value: list })
      } else {
        headerMap.set(key, { name: String(name), value })
      }
      return res
    },
    appendHeader(name, value) {
      const key = String(name).toLowerCase()
      if (key === 'set-cookie') {
        const prev = headerMap.get(key)?.value || []
        const add = Array.isArray(value) ? value.map(String) : [String(value)]
        headerMap.set(key, { name: 'Set-Cookie', value: [...prev, ...add] })
      } else {
        const entry = headerMap.get(key)
        if (!entry) {
          res.setHeader(name, value)
        } else {
          const prev = Array.isArray(entry.value) ? entry.value : [entry.value]
          const add = Array.isArray(value) ? value : [value]
          headerMap.set(key, { name: entry.name, value: [...prev, ...add] })
        }
      }
      return res
    },
    getHeader(name) {
      const entry = headerMap.get(String(name).toLowerCase())
      return entry ? entry.value : undefined
    },
    getHeaders() {
      const out = {}
      for (const [k, entry] of headerMap.entries()) {
        out[k] = entry.value
      }
      return out
    },
    removeHeader(name) {
      headerMap.delete(String(name).toLowerCase())
    },
    status(code) {
      res.statusCode = code
      return res
    },
    write(chunk, encoding = 'utf8') {
      if (chunk !== undefined && chunk !== null) {
        if (Buffer.isBuffer(chunk)) {
          chunks.push(chunk)
        } else if (ArrayBuffer.isView(chunk)) {
          chunks.push(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength))
        } else {
          chunks.push(Buffer.from(String(chunk), encoding))
        }
      }
      return true
    },
    end(chunk, encoding = 'utf8') {
      if (chunk !== undefined && chunk !== null) {
        res.write(chunk, encoding)
      }
      res.headersSent = true
      res.writableEnded = true
      resolveDone(res)
      return res
    },
    json(obj) {
      if (!res.getHeader('Content-Type')) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
      }
      res.end(JSON.stringify(obj))
      return res
    },
    get bodyText() {
      return Buffer.concat(chunks).toString('utf8')
    },
    get bodyJson() {
      const text = Buffer.concat(chunks).toString('utf8')
      return text ? JSON.parse(text) : null
    },
    get setCookies() {
      const entry = headerMap.get('set-cookie')
      if (!entry) return []
      return Array.isArray(entry.value) ? entry.value : [String(entry.value)]
    },
    getText() {
      return res.bodyText
    },
    getJson() {
      return res.bodyJson
    },
    getSetCookies() {
      return res.setCookies
    },
  }

  return { req, res }
}

/**
 * Starts an ephemeral 127.0.0.1:0 HTTP server to mock Supabase REST / Storage / Turnstile APIs.
 */
export async function startMockSupabaseServer(routesOrHandler = {}) {
  const requests = []

  const server = http.createServer(async (req, res) => {
    const rawChunks = []
    for await (const chunk of req) {
      rawChunks.push(chunk)
    }
    const bodyText = Buffer.concat(rawChunks).toString('utf8')
    let bodyJson = null
    if (bodyText) {
      try {
        bodyJson = JSON.parse(bodyText)
      } catch {
        bodyJson = null
      }
    }

    const urlObj = new URL(req.url || '/', 'http://127.0.0.1')
    const entry = {
      method: req.method,
      url: req.url,
      path: urlObj.pathname,
      query: Object.fromEntries(urlObj.searchParams.entries()),
      searchParams: urlObj.searchParams,
      headers: req.headers,
      bodyText,
      bodyJson,
    }
    requests.push(entry)

    try {
      if (typeof routesOrHandler === 'function') {
        await routesOrHandler(req, res, entry)
        if (!res.writableEnded) res.end()
        return
      }

      const methodKey = `${req.method} ${urlObj.pathname}`
      const route =
        routesOrHandler[methodKey] ??
        routesOrHandler[urlObj.pathname] ??
        routesOrHandler['*']

      if (typeof route === 'function') {
        await route(req, res, entry)
        if (!res.writableEnded) res.end()
        return
      }

      if (route && typeof route === 'object') {
        const status = route.status ?? 200
        const respHeaders = route.headers || {}
        res.statusCode = status
        let hasCt = false
        for (const [k, v] of Object.entries(respHeaders)) {
          if (k.toLowerCase() === 'content-type') hasCt = true
          res.setHeader(k, v)
        }
        if (!hasCt) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
        }
        const payload = route.body === undefined ? [] : route.body
        res.end(typeof payload === 'string' ? payload : JSON.stringify(payload))
        return
      }

      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      if (String(req.headers.prefer || '').includes('count=exact')) {
        res.setHeader('Content-Range', '0-0/0')
      }
      res.end('[]')
    } catch (err) {
      res.statusCode = 500
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ error: err?.message || 'Mock server error' }))
    }
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject)
      resolve()
    })
  })

  const addr = server.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0

  return {
    url: `http://127.0.0.1:${port}`,
    port,
    requests,
    async close() {
      server.closeAllConnections?.()
      await new Promise((resolve) => server.close(() => resolve()))
    },
  }
}

/**
 * Temporarily mutates process.env for fn() and restores exact key presence/values in finally.
 */
export async function withEnv(overrides, fn) {
  const saved = new Map()
  for (const key of Object.keys(overrides || {})) {
    saved.set(key, {
      had: Object.hasOwn(process.env, key),
      value: process.env[key],
    })
    const nextVal = overrides[key]
    if (nextVal === undefined || nextVal === null) {
      delete process.env[key]
    } else {
      process.env[key] = String(nextVal)
    }
  }

  try {
    return await fn()
  } finally {
    for (const [key, prev] of saved.entries()) {
      if (prev.had) {
        process.env[key] = prev.value
      } else {
        delete process.env[key]
      }
    }
  }
}

async function getFreePort(host = '127.0.0.1') {
  const srv = net.createServer()
  await new Promise((resolve, reject) => {
    srv.once('error', reject)
    srv.listen(0, host, () => {
      srv.removeListener('error', reject)
      resolve()
    })
  })
  const addr = srv.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0
  await new Promise((resolve) => srv.close(() => resolve()))
  return port
}

/**
 * Spawns an isolated Vite dev or preview server on an ephemeral free port.
 * Uses process.execPath + node_modules/vite/bin/vite.js (shell: false) to avoid Windows EINVAL/DEP0190.
 */
export async function startViteServer({
  mode = 'dev',
  env = {},
  host = '127.0.0.1',
  timeoutMs = 15000,
} = {}) {
  const viteBin = path.join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
  if (!fs.existsSync(viteBin)) {
    throw new assert.AssertionError({
      message: `Vite binary not found at ${viteBin}`,
      operator: 'exists',
    })
  }

  const childEnv = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) childEnv[k] = v
  }
  for (const [k, v] of Object.entries(env || {})) {
    if (v === undefined || v === null) {
      delete childEnv[k]
    } else {
      childEnv[k] = String(v)
    }
  }

  let lastError = null
  for (let attempt = 0; attempt < 2; attempt++) {
    const port = await getFreePort(host)
    const args = [viteBin]
    if (mode === 'preview') args.push('preview')
    args.push('--host', host, '--port', String(port), '--strictPort')

    const child = spawn(process.execPath, args, {
      cwd: REPO_ROOT,
      env: childEnv,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (chunk) => {
      if (stdout.length < 65536) stdout += chunk.toString('utf8')
    })
    child.stderr?.on('data', (chunk) => {
      if (stderr.length < 65536) stderr += chunk.toString('utf8')
    })

    let exited = false
    let exitCode = null
    let exitSignal = null
    const exitPromise = new Promise((resolve) => {
      child.once('exit', (code, signal) => {
        exited = true
        exitCode = code
        exitSignal = signal
        resolve({ code, signal })
      })
    })

    let closed = false
    const close = async () => {
      if (closed) return
      closed = true
      if (!exited && child.pid) {
        if (process.platform === 'win32') {
          try {
            await execFileAsync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
              windowsHide: true,
            })
          } catch {
            try {
              child.kill()
            } catch {
              // ignore already-exited child
            }
          }
        } else {
          try {
            child.kill('SIGTERM')
          } catch {
            // ignore
          }
          await Promise.race([
            exitPromise,
            new Promise((r) => setTimeout(r, 1500)),
          ])
          if (!exited) {
            try {
              child.kill('SIGKILL')
            } catch {
              // ignore
            }
          }
        }
      }
      child.stdout?.destroy()
      child.stderr?.destroy()
      await Promise.race([
        exitPromise,
        new Promise((r) => setTimeout(r, 3000)),
      ])
    }

    const baseUrl = `http://${host}:${port}`
    const deadline = Date.now() + timeoutMs
    let ready = false

    while (Date.now() < deadline) {
      if (exited) break
      try {
        const res = await fetch(`${baseUrl}/`, {
          headers: { connection: 'close' },
          signal: AbortSignal.timeout(1500),
        })
        await res.arrayBuffer().catch(() => {})
        if (res.status < 500) {
          ready = true
          break
        }
      } catch {
        // server still starting
      }
      await new Promise((r) => setTimeout(r, 100))
    }

    if (ready) {
      return { baseUrl, port, close }
    }

    await close()
    const reason = exited
      ? `Vite exited early (code=${exitCode}, signal=${exitSignal})`
      : `Vite failed to respond within ${timeoutMs}ms`
    lastError = new Error(`${reason}\nstdout:\n${stdout}\nstderr:\n${stderr}`)

    if (attempt === 0 && (stderr.includes('EADDRINUSE') || stderr.includes('already in use'))) {
      continue
    }
    throw lastError
  }

  throw lastError
}

let cachedBuildPromise = null

/**
 * Runs `vite build` once per test process (memoized on success).
 */
export function runBuildOnce() {
  if (!cachedBuildPromise) {
    cachedBuildPromise = (async () => {
      const viteBin = path.join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
      try {
        const { stdout, stderr } = await execFileAsync(process.execPath, [viteBin, 'build'], {
          cwd: REPO_ROOT,
          windowsHide: true,
          maxBuffer: 10 * 1024 * 1024,
        })
        return { exitCode: 0, stdout, stderr }
      } catch (err) {
        cachedBuildPromise = null
        throw new assert.AssertionError({
          message: `Vite build failed (code=${err.code}):\n${err.stdout || ''}\n${err.stderr || ''}`,
        })
      }
    })()
  }
  return cachedBuildPromise
}

/**
 * Reads built dist/index.html and all dist/assets/*.js files.
 */
export async function readBuiltBundle() {
  const distDir = path.join(REPO_ROOT, 'dist')
  const indexPath = path.join(distDir, 'index.html')
  const assetsDir = path.join(distDir, 'assets')

  if (!fs.existsSync(indexPath) || !fs.existsSync(assetsDir)) {
    throw new assert.AssertionError({
      message: 'Built dist/index.html or dist/assets/ missing — run runBuildOnce() first.',
      operator: 'exists',
    })
  }

  const indexHtml = await fs.promises.readFile(indexPath, 'utf8')
  const entries = await fs.promises.readdir(assetsDir, { withFileTypes: true })
  const jsEntries = entries.filter((e) => e.isFile() && e.name.endsWith('.js'))

  const files = []
  for (const entry of jsEntries) {
    const filePath = path.join(assetsDir, entry.name)
    const code = await fs.promises.readFile(filePath, 'utf8')
    files.push({
      name: entry.name,
      path: filePath,
      code,
      size: Buffer.byteLength(code, 'utf8'),
    })
  }

  return {
    indexHtml,
    files,
    allJs: files.map((f) => f.code).join('\n'),
  }
}

/**
 * Executes `npm audit --json` safely on Windows & POSIX and parses JSON even if exitCode != 0.
 */
export async function runNpmAuditJson() {
  const cmd = process.platform === 'win32' ? 'cmd.exe' : 'npm'
  const args = process.platform === 'win32' ? ['/d', '/c', 'npm audit --json'] : ['audit', '--json']

  let exitCode = 0
  let stdout = ''
  let stderr = ''

  try {
    const res = await execFileAsync(cmd, args, {
      cwd: REPO_ROOT,
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
    })
    stdout = res.stdout
    stderr = res.stderr
  } catch (err) {
    exitCode = typeof err.code === 'number' ? err.code : 1
    stdout = err.stdout || ''
    stderr = err.stderr || ''
  }

  if (!stdout.trim()) {
    throw new assert.AssertionError({
      message: `npm audit --json produced empty stdout (exit=${exitCode}): ${stderr}`,
    })
  }

  const report = JSON.parse(stdout)
  return { exitCode, report }
}

/**
 * Generates deterministic-format scrypt password hashes for Node v24 (maxmem: 64MB).
 * Supports parameterized `scrypt$N$r$p$<salt>$<hash>` and legacy `scrypt:<salt>:<hash>`.
 */
export function makeScryptHash(
  password,
  { format = 'parameterized', N = 32768, r = 8, p = 1, keylen = 64 } = {},
) {
  const salt = crypto.randomBytes(16)
  if (format === 'legacy') {
    const key = crypto.scryptSync(password, salt, keylen, { maxmem: 64 * 1024 * 1024 })
    return `scrypt:${salt.toString('hex')}:${key.toString('hex')}`
  }
  const key = crypto.scryptSync(password, salt, keylen, { N, r, p, maxmem: 64 * 1024 * 1024 })
  return `scrypt$${N}$${r}$${p}$${salt.toString('hex')}$${key.toString('hex')}`
}

/**
 * Mints a signed HMAC-SHA256 admin session cookie matching api/_lib/auth.js wire contract.
 */
export function mintAdminCookie({
  email = 'admin@patch4ever.com',
  secret,
  role = 'admin',
  sub,
  jti = crypto.randomUUID(),
  iat = Date.now(),
  exp,
  ttlMs = 3600_000,
  cookieName,
} = {}) {
  if (!secret || typeof secret !== 'string') {
    throw new Error('mintAdminCookie requires a signing secret')
  }
  const resolvedSub = sub !== undefined ? sub : email
  const resolvedExp = exp !== undefined ? exp : iat + ttlMs
  const payload = {
    sub: resolvedSub,
    role,
    jti,
    iat,
    exp: resolvedExp,
  }
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const signature = crypto.createHmac('sha256', secret).update(encodedPayload).digest('base64url')
  const token = `${encodedPayload}.${signature}`

  const resolvedCookieName =
    cookieName ||
    (process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production'
      ? '__Host-p4e_admin_token'
      : 'p4e_admin_token')

  return {
    token,
    payload,
    cookieName: resolvedCookieName,
    cookieHeader: `${resolvedCookieName}=${encodeURIComponent(token)}`,
  }
}

/**
 * Parses Set-Cookie headers from Fetch Headers, Node headers object, or raw string/string[].
 */
export function parseSetCookies(headers) {
  let rawList = []
  if (!headers) {
    rawList = []
  } else if (typeof headers.getSetCookie === 'function') {
    rawList = headers.getSetCookie()
  } else if (typeof headers.get === 'function') {
    const single = headers.get('set-cookie')
    rawList = single ? [single] : []
  } else if (Array.isArray(headers)) {
    rawList = headers.map(String)
  } else if (typeof headers === 'string') {
    rawList = [headers]
  } else if (typeof headers === 'object') {
    const val = headers['set-cookie'] ?? headers['Set-Cookie']
    if (Array.isArray(val)) rawList = val.map(String)
    else if (typeof val === 'string') rawList = [val]
  }

  return rawList.map((raw) => {
    const parts = raw.split(';').map((p) => p.trim()).filter(Boolean)
    const [nv = '', ...attrParts] = parts
    const eqIdx = nv.indexOf('=')
    const name = eqIdx >= 0 ? nv.slice(0, eqIdx).trim() : nv.trim()
    const rawVal = eqIdx >= 0 ? nv.slice(eqIdx + 1).trim() : ''
    let value = rawVal
    try {
      value = decodeURIComponent(rawVal)
    } catch {
      value = rawVal
    }
    const attributes = {}
    for (const part of attrParts) {
      const idx = part.indexOf('=')
      if (idx === -1) {
        attributes[part.toLowerCase()] = true
      } else {
        attributes[part.slice(0, idx).trim().toLowerCase()] = part.slice(idx + 1).trim()
      }
    }
    return { name, value, raw, attributes }
  })
}

/**
 * Runs a callback with an isolated Vite middleware-mode SSR instance (watch disabled)
 * and closes Vite + restores process.env cleanly in finally.
 */
export async function withViteSsr(fn, { env = {} } = {}) {
  const envSnapshot = new Map(Object.entries(process.env))
  try {
    return await withEnv(env, async () => {
      const { createServer } = await import('vite')
      const vite = await createServer({
        root: REPO_ROOT,
        logLevel: 'silent',
        appType: 'custom',
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, watch: null, hmr: false },
      })
      try {
        return await fn(vite)
      } finally {
        await vite.close()
      }
    })
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!envSnapshot.has(key)) {
        delete process.env[key]
      }
    }
    for (const [key, val] of envSnapshot.entries()) {
      process.env[key] = val
    }
  }
}
