import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHttpServer, injectRuntimeConfig, listen } from './app.js'
import { openManagedDatabase } from './database.js'
import { createImageJobService } from './jobService.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const distDir = path.resolve(__dirname, '../dist')

injectRuntimeConfig(distDir)

const db = await openManagedDatabase()
const adminToken = process.env.ADMIN_TOKEN || 'change-me'
if (adminToken === 'change-me') {
  console.warn('WARNING: ADMIN_TOKEN is using the default value "change-me". Set a strong token before exposing /admin.')
}
const jobService = createImageJobService({
  db,
  env: process.env,
})
const server = createHttpServer({
  db,
  distDir,
  adminToken,
  jobService,
  env: process.env,
})

listen(server)

function shutdown() {
  server.close(() => {
    db.close()
    process.exit(0)
  })
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
