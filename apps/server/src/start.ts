import { resolve } from 'node:path'
import { build } from './app.ts'
const app = await build(resolve(process.env.DATA_DIR || 'data'), process.env.ADMIN_PASSWORD, true)
console.log(
  await app.listen({ port: Number(process.env.PORT || 3000), host: process.env.HOST || '127.0.0.1' }),
)
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void app.close())
