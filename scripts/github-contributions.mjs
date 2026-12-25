const GRAPH_URL = 'https://github.com/users/steju4/contributions'
const CACHE_TTL = 30 * 60 * 1000
const RETRY_DELAY = 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

const cache = new Map()

// Die Überschrift des öffentlichen Beitragskalenders enthält die Summe,
// einschließlich der im Profil freigegebenen anonymisierten privaten Beiträge.
export function parseContributionTotal(html, year = null) {
  const heading = html.match(/<h2\b[^>]*>\s*(\d{1,3}(?:,\d{3})+|\d+)\s+contributions?\s+in\s+(the\s+last\s+year|\d{4})\s*<\/h2>/i)
  const period = heading?.[2].replace(/\s+/g, ' ')
  if (!heading || period !== (year ?? 'the last year')) throw new Error('GitHub-Beitragssumme fehlt')

  const total = Number(heading[1].replaceAll(',', ''))
  if (!Number.isSafeInteger(total)) throw new Error('Ungültige GitHub-Beitragssumme')
  return total
}

function attribute(tag, name) {
  return tag.match(new RegExp(`\\s${name}=(?:"([^"]*)"|'([^']*)')`))?.slice(1).find((value) => value !== undefined)
}

// Die Zellen enthalten Datum und GitHubs Intensitätsstufe. Die zugehörigen
// Tooltips liefern die exakten Tageszahlen, auch für anonymisierte Beiträge.
export function parseContributionDays(html, total) {
  const counts = new Map()
  for (const tooltip of html.matchAll(/<tool-tip\b([^>]*)>([^<]*)<\/tool-tip>/gi)) {
    const id = attribute(tooltip[1], 'for')
    const count = tooltip[2].trim().match(/^(No|\d{1,3}(?:,\d{3})+|\d+)\s+contributions?\s+on\s+/i)
    if (id && count) counts.set(id, count[1].toLowerCase() === 'no' ? 0 : Number(count[1].replaceAll(',', '')))
  }

  const days = []
  for (const cell of html.matchAll(/<td\b[^>]*\sdata-date=[^>]*>/gi)) {
    const date = attribute(cell[0], 'data-date')
    const level = attribute(cell[0], 'data-level')
    const count = counts.get(attribute(cell[0], 'id'))
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^[0-4]$/.test(level) || !Number.isSafeInteger(count)) {
      throw new Error('Unvollständige GitHub-Tagesdaten')
    }
    days.push({ date, count, level: Number(level) })
  }

  days.sort((a, b) => a.date.localeCompare(b.date))
  const graph = html.match(/<div\b[^>]*\sdata-from=[^>]*>/i)?.[0] ?? ''
  const from = attribute(graph, 'data-from')?.slice(0, 10)
  const to = attribute(graph, 'data-to')?.slice(0, 10)
  const start = Date.parse(from)
  if (!days.length || days[0].date !== from || days.at(-1).date !== to ||
      days.some((day, i) => Date.parse(day.date) !== start + i * DAY_MS) ||
      days.reduce((sum, day) => sum + day.count, 0) !== total) {
    throw new Error('GitHub-Tagesdaten stimmen nicht mit der Beitragssumme überein')
  }
  return days
}

async function loadContributions(year) {
  if (!cache.has(year)) cache.set(year, { cached: null, pending: null, retryAt: 0 })
  const entry = cache.get(year)
  if (entry.cached && Date.now() - entry.cached.stand < CACHE_TTL) return entry.cached
  if (entry.pending) return entry.pending
  if (Date.now() < entry.retryAt) {
    if (entry.cached) return { ...entry.cached, stale: true }
    throw new Error('GitHub vorübergehend nicht erreichbar')
  }

  entry.pending = (async () => {
    try {
      const url = new URL(GRAPH_URL)
      if (year) {
        url.searchParams.set('from', `${year}-01-01`)
        url.searchParams.set('to', `${year}-12-31`)
      }
      const response = await fetch(url.toString(), {
        headers: { Accept: 'text/html', 'Accept-Language': 'en-US', 'User-Agent': 'julian-portfolio' },
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      })
      if (!response.ok) throw new Error(`GitHub HTTP ${response.status}`)

      const html = await response.text()
      const total = parseContributionTotal(html, year)
      let days = null
      try {
        days = parseContributionDays(html, total)
      } catch (error) {
        // Die Profilüberschrift bleibt als Zähler nutzbar, auch wenn GitHub
        // die Struktur der einzelnen Kalendertage ändert.
        console.warn('GitHub-Beitragskalender nicht abrufbar:', error.message)
      }
      entry.cached = { total, days, stand: Date.now(), stale: false }
      entry.retryAt = 0
      return entry.cached
    } catch (error) {
      entry.retryAt = Date.now() + RETRY_DELAY
      console.warn('GitHub-Beitragssumme nicht abrufbar:', error.message)
      if (entry.cached) return { ...entry.cached, stale: true }
      throw error
    } finally {
      entry.pending = null
    }
  })()

  return entry.pending
}

// Vite und der Docker-Dienst liefern die validierten Kalenderdaten als JSON.
export async function contributionsMiddleware(req, res, next) {
  if (req.url?.split('?')[0] !== '/api/github/contributions') return next()
  const year = new URL(req.url, 'http://localhost').searchParams.get('year')

  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')

  if (req.method !== 'GET') {
    res.statusCode = 405
    res.setHeader('Allow', 'GET')
    return res.end(JSON.stringify({ error: 'method-not-allowed' }))
  }

  if (year !== null && (!/^\d{4}$/.test(year) || Number(year) < 2008 || Number(year) > new Date().getUTCFullYear())) {
    res.statusCode = 400
    return res.end(JSON.stringify({ error: 'invalid-year' }))
  }

  try {
    res.end(JSON.stringify(await loadContributions(year)))
  } catch {
    res.statusCode = 503
    res.end(JSON.stringify({ error: 'contributions-unavailable' }))
  }
}
