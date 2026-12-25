import { useCallback, useEffect, useRef, useState } from 'react'
import { ladeGithub, letzterStand } from './github'

/**
 * Blendet ein Element ein, sobald es in den Viewport scrollt.
 * Fällt ohne IntersectionObserver auf "immer sichtbar" zurück.
 */
export function useReveal(options = {}) {
  const ref = useRef(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const node = ref.current
    if (!node) return

    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true)
          observer.unobserve(entry.target)
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -60px 0px', ...options },
    )

    observer.observe(node)
    return () => observer.disconnect()
  }, [options.threshold, options.rootMargin])

  return [ref, visible]
}

/** Markiert den aktuell sichtbaren Abschnitt für die Navigation. */
export function useActiveSection(ids) {
  const [active, setActive] = useState(ids[0])

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)
        if (visible[0]) setActive(visible[0].target.id)
      },
      { rootMargin: '-45% 0px -50% 0px', threshold: [0, 0.25, 0.5, 1] },
    )

    ids.forEach((id) => {
      const el = document.getElementById(id)
      if (el) observer.observe(el)
    })

    return () => observer.disconnect()
  }, [ids.join(',')])

  return active
}

/** true, sobald die Seite über einen Schwellwert gescrollt wurde. */
export function useScrolled(threshold = 24) {
  const [scrolled, setScrolled] = useState(false)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > threshold)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [threshold])

  return scrolled
}

/**
 * Lädt die GitHub-Daten und hält sie aktuell.
 *
 * Aktualisiert wird zurückhaltend: alle 5 Minuten, aber nur solange der Tab
 * sichtbar ist, und zusätzlich beim Zurückkehren auf den Tab. Das hält die
 * Zahlen aktuell, ohne das Anfragekontingent der GitHub-API zu verbrauchen.
 */
export function useGithub() {
  // Bewusst immer im Zustand "laden" starten. Der erste Rendervorgang muss auf
  // dem Server (Prerendering) und im Browser identisch ausfallen, sonst passt
  // die Hydration nicht zusammen. Der zwischengespeicherte Stand wird deshalb
  // erst im Effekt gelesen — dort, wo es localStorage auch wirklich gibt.
  const [zustand, setZustand] = useState({ status: 'laden', daten: null, fehler: null })

  const laden = useCallback(async (erzwingen = false) => {
    setZustand((z) => ({ ...z, status: z.daten ? 'aktualisiert' : 'laden' }))
    try {
      const daten = await ladeGithub({ erzwingen })
      setZustand({ status: 'bereit', daten, fehler: null })
    } catch (e) {
      // Der zuletzt bekannte Stand bleibt sichtbar — die Seite wird nicht leer.
      setZustand((z) => ({
        status: z.daten ? 'bereit' : 'fehler',
        daten: z.daten,
        fehler: e?.message === 'ratelimit' ? 'ratelimit' : 'netzwerk',
      }))
    }
  }, [])

  useEffect(() => {
    // Zuerst den zuletzt bekannten Stand zeigen, damit die Zahlen sofort da
    // sind, dann im Hintergrund aktualisieren.
    const bekannt = letzterStand()
    if (bekannt) setZustand({ status: 'bereit', daten: bekannt, fehler: null })

    laden()

    const intervall = setInterval(() => {
      if (document.visibilityState === 'visible') laden()
    }, 5 * 60 * 1000)

    const beiSichtbar = () => {
      if (document.visibilityState === 'visible') laden()
    }
    document.addEventListener('visibilitychange', beiSichtbar)

    return () => {
      clearInterval(intervall)
      document.removeEventListener('visibilitychange', beiSichtbar)
    }
  }, [laden])

  return { ...zustand, neuLaden: () => laden(true) }
}

/** Die Beitragskalender werden unabhängig von den öffentlichen REST-Daten geladen. */
export function useGithubContributions(jahr = null, aktiv = true) {
  const [zustand, setZustand] = useState({ jahr, daten: null, laedt: aktiv, fehler: false })
  const laufend = useRef(null)

  const laden = useCallback(async () => {
    if (!aktiv || laufend.current) return
    const controller = new AbortController()
    laufend.current = controller
    const timeout = setTimeout(() => controller.abort(), 15000)
    setZustand((z) => ({ jahr, daten: z.jahr === jahr ? z.daten : null, laedt: true, fehler: false }))

    try {
      const response = await fetch(`/api/github/contributions${jahr ? `?year=${jahr}` : ''}`, {
        signal: controller.signal,
      })
      if (!response.ok) throw new Error('contributions-unavailable')
      const daten = await response.json()
      if (!Number.isSafeInteger(daten.total) || daten.total < 0 || !Number.isFinite(daten.stand)) {
        throw new Error('invalid-contribution-total')
      }
      if (laufend.current === controller) {
        setZustand({ jahr, daten, laedt: false, fehler: Boolean(daten.stale) })
      }
    } catch {
      if (laufend.current === controller) {
        setZustand((z) => ({ ...z, laedt: false, fehler: true }))
      }
    } finally {
      clearTimeout(timeout)
      if (laufend.current === controller) laufend.current = null
    }
  }, [jahr, aktiv])

  useEffect(() => {
    if (!aktiv) return
    laden()
    const aktualisieren = () => {
      if (document.visibilityState === 'visible') laden()
    }
    const intervall = setInterval(aktualisieren, 5 * 60 * 1000)
    document.addEventListener('visibilitychange', aktualisieren)
    return () => {
      clearInterval(intervall)
      document.removeEventListener('visibilitychange', aktualisieren)
      laufend.current?.abort()
      laufend.current = null
    }
  }, [laden, aktiv])

  return {
    ...(zustand.jahr === jahr ? zustand : { daten: null, laedt: aktiv, fehler: false }),
    neuLaden: laden,
  }
}
