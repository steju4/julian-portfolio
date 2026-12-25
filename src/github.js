// ---------------------------------------------------------------------------
//  Live-Daten von GitHub
//
//  Die öffentlichen Repository- und Profildaten kommen direkt aus der
//  GitHub-REST-API, abgefragt aus dem Browser der Besucher. Die Beitragssumme
//  des öffentlichen GitHub-Kalenders wird separat serverseitig geladen.
//
//  Wichtig dabei: Ohne Zugangstoken erlaubt GitHub nur 60 Anfragen pro Stunde
//  und IP-Adresse. Ein Token darf in einer statischen Seite nicht liegen, weil
//  er für jeden lesbar wäre. Deshalb:
//    · Ergebnisse werden im localStorage zwischengespeichert (TTL unten),
//    · alle Komponenten teilen sich EINE Abfrage,
//    · bei Fehlern oder erschöpftem Kontingent bleibt die Seite bedienbar
//      und zeigt den zuletzt bekannten Stand.
// ---------------------------------------------------------------------------

const USER = 'steju4'
const API = 'https://api.github.com'

const CACHE_KEY = 'gh-stats-v2'
const CACHE_TTL = 30 * 60 * 1000 // 30 Minuten
const AKTIVITAETSZEITRAUM = 30 * 24 * 60 * 60 * 1000

/** Liest den zwischengespeicherten Stand, auch wenn er abgelaufen ist. */
function readCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed.at !== 'number') return null
    return { data: parsed.data, at: parsed.at, frisch: Date.now() - parsed.at < CACHE_TTL }
  } catch {
    return null // privater Modus, gesperrter Speicher, kaputter Eintrag
  }
}

function writeCache(data) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), data }))
  } catch {
    // Speichern ist nur eine Optimierung — ein Fehler darf nichts kaputt machen
  }
}

async function holen(pfad, signal) {
  const res = await fetch(`${API}${pfad}`, {
    signal,
    headers: { Accept: 'application/vnd.github+json' },
  })

  if (res.status === 403 || res.status === 429) {
    // GitHub gibt "x-ratelimit-remaining" per CORS frei, verlässlich lesbar ist
    // der Header aber nicht immer (Proxys, restriktive Netze). Ein 403 auf
    // diesen öffentlichen Endpunkten ist praktisch ausnahmslos das erschöpfte
    // Kontingent — nur ein ausdrücklich positiver Rest spricht dagegen.
    const rest = res.headers.get('x-ratelimit-remaining')
    throw new Error(rest && Number(rest) > 0 ? 'forbidden' : 'ratelimit')
  }
  if (!res.ok) throw new Error(`http-${res.status}`)

  return res.json()
}

/** Wandelt die Roh-Antworten in genau die Werte um, die die Seite anzeigt. */
function aufbereiten(profil, repos, aktivitaeten, aktivitaetFehler) {
  const eigene = repos.filter((r) => !r.fork && !r.archived)

  const sterne = eigene.reduce((s, r) => s + (r.stargazers_count || 0), 0)
  const forks = eigene.reduce((s, r) => s + (r.forks_count || 0), 0)

  // Sprachen nach Anzahl der Repositories
  const zaehler = new Map()
  for (const r of eigene) {
    if (!r.language) continue
    zaehler.set(r.language, (zaehler.get(r.language) || 0) + 1)
  }
  const gesamt = [...zaehler.values()].reduce((a, b) => a + b, 0)
  const sprachen = [...zaehler.entries()]
    .map(([name, anzahl]) => ({ name, anzahl, anteil: gesamt ? anzahl / gesamt : 0 }))
    .sort((a, b) => b.anzahl - a.anzahl)

  return {
    profil: {
      name: profil.name || profil.login,
      login: profil.login,
      avatar: profil.avatar_url,
      repos: profil.public_repos,
      followers: profil.followers,
      following: profil.following,
      seit: profil.created_at,
    },
    sterne,
    forks,
    sprachen,
    aktivitaeten,
    aktivitaetFehler,
    topRepos: eigene
      .slice()
      .sort((a, b) => new Date(b.pushed_at) - new Date(a.pushed_at))
      .slice(0, 5)
      .map((r) => ({
        name: r.name,
        url: r.html_url,
        beschreibung: r.description,
        sprache: r.language,
        sterne: r.stargazers_count,
        aktualisiert: r.pushed_at,
      })),
  }
}

// ---------------------------------------------------------------------------
//  Aufbereitung der Ereignisse
//
//  Wichtig: Die öffentliche Ereignis-Schnittstelle liefert für einen Push
//  nur "before", "head", "push_id", "ref" und "repository_id" — KEINE
//  Commit-Anzahl und KEINE Commit-Nachrichten. Frühere Fassungen dieser Datei
//  haben "payload.size" ausgelesen und sind deshalb immer bei null gelandet.
//
//  Angezeigt wird darum nur, was tatsächlich vorhanden ist: der Branch und
//  der Kurz-Hash. Sollte GitHub die Anzahl doch mitliefern, wird sie genutzt.
// ---------------------------------------------------------------------------

/** "refs/heads/main" -> "main" */
function branchName(ref) {
  if (!ref) return null
  return ref.replace(/^refs\/(heads|tags)\//, '')
}

const EVENT_TEXTE = {
  PushEvent: (e) => {
    const anzahl = e.payload?.size ?? e.payload?.distinct_size
    const branch = branchName(e.payload?.ref)

    if (typeof anzahl === 'number' && anzahl > 0) {
      return {
        text: anzahl === 1 ? '1 Commit gepusht' : `${anzahl} Commits gepusht`,
        branch,
      }
    }
    return { text: 'Commits gepusht', branch }
  },
  CreateEvent: (e) => {
    const art = e.payload?.ref_type
    if (art === 'repository') return { text: 'Repository angelegt' }
    return {
      text: art === 'tag' ? 'Tag angelegt' : 'Branch angelegt',
      branch: branchName(e.payload?.ref),
    }
  },
  DeleteEvent: (e) => ({
    text: e.payload?.ref_type === 'tag' ? 'Tag gelöscht' : 'Branch gelöscht',
    branch: branchName(e.payload?.ref),
  }),
  PullRequestEvent: (e) => {
    const { action, number, pull_request: pr } = e.payload ?? {}
    const nummer = number ?? pr?.number
    const aktion = action === 'merged' || (action === 'closed' && pr?.merged)
      ? 'zusammengeführt'
      : { opened: 'geöffnet', reopened: 'wieder geöffnet', closed: 'geschlossen' }[action] ?? 'aktualisiert'
    return { text: `Pull Request${nummer ? ` #${nummer}` : ''} ${aktion}`, titel: pr?.title }
  },
  PullRequestReviewEvent: (e) => ({
    text: 'Pull Request geprüft',
    titel: e.payload?.pull_request?.title,
  }),
  PullRequestReviewCommentEvent: (e) => ({
    text: 'Pull-Request-Review kommentiert',
    titel: e.payload?.pull_request?.title,
  }),
  PullRequestReviewThreadEvent: (e) => ({
    text: 'Pull-Request-Review-Diskussion aktualisiert',
    titel: e.payload?.pull_request?.title,
  }),
  IssuesEvent: (e) => ({
    text: `Issue ${{ opened: 'geöffnet', reopened: 'wieder geöffnet', closed: 'geschlossen' }[e.payload?.action] ?? 'aktualisiert'}`,
    titel: e.payload?.issue?.title,
  }),
  IssueCommentEvent: (e) => ({
    text: e.payload?.issue?.pull_request ? 'Pull Request kommentiert' : 'Issue kommentiert',
    titel: e.payload?.issue?.title,
  }),
  CommitCommentEvent: (e) => ({ text: 'Commit kommentiert', sha: e.payload?.comment?.commit_id }),
  DiscussionEvent: (e) => ({
    text: e.payload?.action === 'created' ? 'Diskussion eröffnet' : 'Diskussion aktualisiert',
    titel: e.payload?.discussion?.title,
  }),
  DiscussionCommentEvent: (e) => ({ text: 'Diskussion kommentiert', titel: e.payload?.discussion?.title }),
  GollumEvent: () => ({ text: 'Repository-Wiki bearbeitet' }),
  MemberEvent: (e) => ({
    text: { added: 'Mitglied hinzugefügt', removed: 'Mitglied entfernt' }[e.payload?.action] ?? 'Mitgliedschaft aktualisiert',
  }),
  WatchEvent: () => ({ text: 'Repository mit Stern markiert' }),
  ForkEvent: () => ({ text: 'Repository geforkt' }),
  ReleaseEvent: (e) => ({
    text: e.payload?.action === 'published' ? 'Release veröffentlicht' : 'Release aktualisiert',
    titel: e.payload?.release?.tag_name,
  }),
  PublicEvent: () => ({ text: 'Repository öffentlich gemacht' }),
}

function repoUndCommit(repo, sha) {
  const repoUrl = repo ? `https://github.com/${repo}` : null
  return {
    repo: repo.startsWith(`${USER}/`) ? repo.slice(USER.length + 1) : repo,
    repoUrl,
    kurzHash: repoUrl && sha ? sha.slice(0, 7) : null,
    commitUrl: repoUrl && sha ? `${repoUrl}/commit/${sha}` : null,
  }
}

function eventsAufbereiten(events) {
  return events
    .filter((e) => e.public === true)
    .map((e) => {
      const info = Object.hasOwn(EVENT_TEXTE, e.type)
        ? EVENT_TEXTE[e.type](e)
        : { text: e.type?.replace(/Event$/, '').replace(/([a-z])([A-Z])/g, '$1 $2') || 'GitHub-Aktivität' }
      const sha = e.type === 'PushEvent' ? e.payload?.head : info.sha

      return {
        id: `event:${e.id}`,
        typ: e.type,
        text: info.text,
        branch: info.branch ?? null,
        titel: info.titel ?? null,
        ...repoUndCommit(e.repo?.name ?? '', sha),
        zeit: e.created_at,
      }
    })
}

async function ladeEreignisse(signal) {
  const events = []
  // GitHub liefert bis zu 300 Ereignisse mit maximal 100 pro Seite.
  for (let seite = 1; seite <= 3; seite++) {
    const ergebnis = await holen(`/users/${USER}/events/public?per_page=100&page=${seite}`, signal)
      .catch(() => seite === 1 ? null : [])
    if (!Array.isArray(ergebnis)) return null
    events.push(...ergebnis)
    if (ergebnis.length < 100) break
  }
  return eventsAufbereiten(events)
}

async function ladeCommits(signal) {
  const seit = new Date(Date.now() - AKTIVITAETSZEITRAUM).toISOString().slice(0, 10)
  const parameter = new URLSearchParams({
    q: `author:${USER} is:public committer-date:>=${seit}`,
    sort: 'committer-date',
    order: 'desc',
    per_page: '100',
  })
  const daten = await holen(`/search/commits?${parameter}`, signal).catch(() => null)
  if (!Array.isArray(daten?.items)) return null

  return daten.items
    .filter((c) => c.repository?.private === false && c.repository.full_name && c.sha && c.commit?.committer?.date)
    .map((c) => ({
      id: `commit:${c.repository.full_name}:${c.sha}`,
      typ: 'Commit',
      text: 'Commit',
      titel: c.commit.message?.split(/\r?\n/, 1)[0],
      ...repoUndCommit(c.repository.full_name, c.sha),
      zeit: c.commit.committer.date,
    }))
}

function aktivitaetenZusammenfuehren(events, commits) {
  const enthalten = new Set(events.filter((e) => e.typ === 'PushEvent' && e.commitUrl).map((e) => e.commitUrl.toLowerCase()))
  const eintraege = new Map(events.map((e) => [e.id, e]))
  for (const commit of commits) {
    if (!enthalten.has(commit.commitUrl.toLowerCase())) eintraege.set(commit.id, commit)
  }
  return [...eintraege.values()].sort((a, b) => Date.parse(b.zeit) - Date.parse(a.zeit))
}

// --- Eine gemeinsame Abfrage für alle Komponenten -------------------------

let laufend = null

export async function ladeGithub({ erzwingen = false } = {}) {
  const cache = readCache()
  if (!erzwingen && cache?.frisch) return { ...cache.data, ausCache: true, stand: cache.at }

  if (laufend) return laufend

  laufend = (async () => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 12000)

    try {
      // Der Ereignisfeed enthält nicht jeden Commit. Die Suche ergänzt Commits
      // auf öffentlichen Standardbranches, auch wenn GitHub keinen Push meldet.
      const [profil, repos, events, commits] = await Promise.all([
        holen(`/users/${USER}`, controller.signal),
        holen(`/users/${USER}/repos?per_page=100&sort=pushed`, controller.signal),
        ladeEreignisse(controller.signal),
        ladeCommits(controller.signal),
      ])

      const vorher = cache?.data?.aktivitaeten ?? []
      const aktivitaeten = aktivitaetenZusammenfuehren(
        events ?? vorher.filter((e) => e.typ !== 'Commit'),
        commits ?? vorher.filter((e) => e.typ === 'Commit'),
      )
      const daten = aufbereiten(profil, repos, aktivitaeten, events === null || commits === null)
      writeCache(daten)
      return { ...daten, ausCache: false, stand: Date.now() }
    } finally {
      clearTimeout(timeout)
      laufend = null
    }
  })()

  return laufend
}

/** Letzter bekannter Stand, auch wenn abgelaufen — für den Fehlerfall. */
export function letzterStand() {
  const cache = readCache()
  return cache ? { ...cache.data, ausCache: true, stand: cache.at } : null
}

// --- Zeitangaben ----------------------------------------------------------

export function relativeZeit(iso) {
  if (!iso) return null

  const diff = Date.now() - new Date(iso).getTime()
  if (Number.isNaN(diff)) return null

  const min = Math.floor(diff / 60000)
  if (min < 1) return 'gerade eben'
  if (min < 60) return `vor ${min} Minute${min === 1 ? '' : 'n'}`

  const std = Math.round(min / 60)
  if (std < 24) return `vor ${std} Stunde${std === 1 ? '' : 'n'}`

  const tage = Math.round(std / 24)
  if (tage < 31) return `vor ${tage} Tag${tage === 1 ? '' : 'en'}`

  const monate = Math.round(tage / 30.44)
  if (monate < 12) return `vor ${monate} Monat${monate === 1 ? '' : 'en'}`

  const jahre = Math.floor(monate / 12)
  return `vor ${jahre} Jahr${jahre === 1 ? '' : 'en'}`
}

export const GITHUB_USER = USER
