import crypto from 'node:crypto'
import { hashPasswordScrypt } from '../api/_lib/auth.js'

function generate(password) {
  if (typeof password !== 'string' || password.length < 8) {
    console.error('Error: Password must be at least 8 characters long.')
    process.exit(1)
  }
  const passwordHash = hashPasswordScrypt(password)
  const sessionSecret = crypto.randomBytes(32).toString('hex')

  console.log('\nAdd these environment variables to Vercel (Project Settings -> Environment Variables) and .env:\n')
  console.log('ADMIN_EMAIL=your-admin@patch4ever.com')
  console.log(`ADMIN_PASSWORD_HASH=${passwordHash}`)
  console.log(`ADMIN_SESSION_SECRET=${sessionSecret}\n`)
}

function readMaskedPasswordFromTty() {
  return new Promise((resolve) => {
    process.stdout.write('Enter new admin password (min 8 characters): ')
    const stdin = process.stdin
    const wasRaw = Boolean(stdin.isRaw)
    stdin.setEncoding('utf8')
    if (typeof stdin.setRawMode === 'function') {
      stdin.setRawMode(true)
    }
    stdin.resume()

    let password = ''
    const cleanup = () => {
      stdin.removeListener('data', onData)
      if (typeof stdin.setRawMode === 'function') {
        stdin.setRawMode(wasRaw)
      }
      stdin.pause()
    }

    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\u0003') {
          cleanup()
          process.stdout.write('\n')
          process.exit(130)
        }
        if (ch === '\r' || ch === '\n') {
          cleanup()
          process.stdout.write('\n')
          resolve(password)
          return
        }
        if (ch === '\u007f' || ch === '\b') {
          if (password.length > 0) {
            password = password.slice(0, -1)
            process.stdout.write('\b \b')
          }
          continue
        }
        if (ch >= ' ') {
          password += ch
          process.stdout.write('*')
        }
      }
    }

    stdin.on('data', onData)
  })
}

async function readPasswordFromPipedStdin() {
  const chunks = []
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'))
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  const firstLine = raw.split(/\r?\n/)[0] || ''
  return firstLine.trim()
}

const argPassword = process.argv[2]
if (argPassword !== undefined) {
  console.error(
    'Warning: Passing the password as a CLI argument is deprecated because it can expose secrets in shell history and process listings. Run `node scripts/hash-password.mjs` with no arguments to use the masked prompt.',
  )
  generate(argPassword)
} else if (process.stdin.isTTY) {
  const password = await readMaskedPasswordFromTty()
  generate(password.trim())
} else {
  const password = await readPasswordFromPipedStdin()
  generate(password)
}
