import { createServer } from 'node:http'
import { contributionsMiddleware } from './github-contributions.mjs'

createServer((req, res) => {
  contributionsMiddleware(req, res, () => {
    res.statusCode = 404
    res.end()
  })
}).listen(3000, '0.0.0.0')
