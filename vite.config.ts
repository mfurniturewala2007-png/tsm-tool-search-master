import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'

function localApiPlugin(): Plugin {
  return {
    name: 'local-api-dev',
    configureServer(server) {
      const env = loadEnv(server.config.mode, process.cwd(), '')
      Object.assign(process.env, env)

      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/')) {
          next()
          return
        }

        const route = req.url.split('?')[0]
        const handlerPath =
          route === '/api/search'
            ? './api/search.ts'
            : route === '/api/ingest-batch'
              ? './api/ingest-batch.ts'
              : route === '/api/scopes'
                ? './api/scopes.ts'
                : route === '/api/admin-login'
                  ? './api/admin-login.ts'
                  : route === '/api/admin'
                    ? './api/admin.ts'
                    : route === '/api/product-images'
                      ? './api/product-images.ts'
                      : null

        if (!handlerPath) {
          res.statusCode = 404
          res.end(JSON.stringify({ error: 'Not found' }))
          return
        }

        try {
          const mod = await server.ssrLoadModule(handlerPath)
          const apiRes = Object.assign(res, {
            status(code: number) {
              res.statusCode = code
              return apiRes
            },
            json(data: unknown) {
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify(data))
            },
          })
          await mod.default(req, apiRes)
        } catch (err) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : 'Local API error',
            }),
          )
        }
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localApiPlugin()],
})
