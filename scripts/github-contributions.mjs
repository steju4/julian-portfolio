const GRAPH_URL = 'https://github.com/users/steju4/contributions'
const CACHE_TTL = 30 * 60 * 1000
const RETRY_DELAY = 60 * 1000

let cached = null
let pending = null
let retryAt = 0

// Die Überschrift des öffentlichen Beitragskalenders enthält die Summe,
// einschließlich der im Profil freigegebenen anonymisierten privaten Beiträge.
export function parseContributionTotal(html) {
  const heading = html.match(/<h2\b[^>]*>\s*(\d{1,3}(?:,\d{3})+|\d+)\s+contributions?\s+in\s+the\s+last\s+year\s*<\/h2>/i)
  if (!heading) throw new Error('GitHub-Beitragssumme fehlt')

  const total = Number(heading[1].replaceAll(',', ''))
  if (!Number.isSafeInteger(total)) throw new Error('Ungültige GitHub-Beitragssumme')
  return total
}

async function loadContributions() {
  if (cached && Date.now() - cached.stand < CACHE_TTL) return cached
  if (pending) return pending
  if (Date.now() < retryAt) {
    if (cached) return { ...cached, stale: true }
    throw new Error('GitHub vorübergehend nicht erreichbar')
  }

  pending = (async () => {
    try {
      const response = await fetch(GRAPH_URL, {
        headers: { Accept: 'text/html', 'Accept-Language': 'en-US', 'User-Agent': 'julian-portfolio' },
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      })
      if (!response.ok) throw new Error(`GitHub HTTP ${response.status}`)

      const total = parseContributionTotal(await response.text())
      cached = { total, stand: Date.now(), stale: false }
      retryAt = 0
      return cached
    } catch (error) {
      retryAt = Date.now() + RETRY_DELAY
      console.warn('GitHub-Beitragssumme nicht abrufbar:', error.message)
      if (cached) return { ...cached, stale: true }
      throw error
    } finally {
      pending = null
    }
  })()

  return pending
}

// Sowohl Vite als auch der kleine Dienst im Docker-Netz liefern nur die
// validierte Summe als JSON aus. Der öffentliche GitHub-Abruf erfolgt serverseitig.
export async function contributionsMiddleware(req, res, next) {
  if (req.url !== '/api/github/contributions') return next()

  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')

  if (req.method !== 'GET') {
    res.statusCode = 405
    res.setHeader('Allow', 'GET')
    return res.end(JSON.stringify({ error: 'method-not-allowed' }))
  }

  try {
    res.end(JSON.stringify(await loadContributions()))
  } catch {
    res.statusCode = 503
    res.end(JSON.stringify({ error: 'contributions-unavailable' }))
  }
}
