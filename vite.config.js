import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

function localApiPlugin() {
  return {
    name: 'local-api',
    configureServer(server) {
      const env = loadEnv(server.config.mode, process.cwd(), '')
      for (const [k, v] of Object.entries(env)) {
        if (process.env[k] === undefined) {
          process.env[k] = v
        }
      }

      server.middlewares.use(async (req, res, next) => {
        res.setHeader('X-Content-Type-Options', 'nosniff')
        res.setHeader('X-Frame-Options', 'DENY')
        res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')

        const urlPath = (req.url || '').split('?')[0]
        const routes = {
          '/api/admin/login': () => import('./api/admin/login.js'),
          '/api/admin/session': () => import('./api/admin/session.js'),
          '/api/admin/logout': () => import('./api/admin/logout.js'),
          '/api/orders': () => import('./api/orders.js'),
          '/api/catalog': () => import('./api/catalog.js'),
          '/api/newsletter': () => import('./api/newsletter.js'),
          '/api/contact': () => import('./api/contact.js'),
          '/api/uploads/sign': () => import('./api/uploads/sign.js'),
        }

        const loader = routes[urlPath]
        if (!loader) {
          if (/^\/(api|database_coding|scripts)(\/|$)|^\/(\.env|vercel\.json)/i.test(urlPath)) {
            res.statusCode = 404
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(JSON.stringify({ error: 'Not found.' }))
            return
          }
          return next()
        }

        // Reload .env on each local API call so env edits apply immediately
        const freshEnv = loadEnv(server.config.mode, process.cwd(), '')
        for (const [k, v] of Object.entries(freshEnv)) {
          process.env[k] = v
        }

        const wrappedRes = res
        wrappedRes.status = (code) => {
          res.statusCode = code
          return wrappedRes
        }
        wrappedRes.json = (data) => {
          if (!res.getHeader('Content-Type')) {
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
          }
          res.end(JSON.stringify(data))
          return wrappedRes
        }

        try {
          const mod = await loader()
          await mod.default(req, wrappedRes)
        } catch (err) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(JSON.stringify({ error: 'Internal server error' }))
          console.error('[local-api]', err)
        }
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localApiPlugin()],
})
