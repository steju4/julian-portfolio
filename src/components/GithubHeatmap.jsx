import { useEffect, useRef, useState } from 'react'
import { relativeZeit } from '../github'

const FARBEN = [
  'bg-ink-700/80',
  'bg-beam-500/25',
  'bg-beam-500/45',
  'bg-beam-400/75',
  'bg-beam-300',
]
const WOCHENTAGE = ['Mo', '', 'Mi', '', 'Fr', '', '']
const MONAT = new Intl.DateTimeFormat('de-DE', { month: 'short', timeZone: 'UTC' })
const DATUM = new Intl.DateTimeFormat('de-DE', { dateStyle: 'full', timeZone: 'UTC' })
const ZAHL = new Intl.NumberFormat('de-DE')

function bezeichnung(tag) {
  return `${DATUM.format(new Date(tag.date))} · ${ZAHL.format(tag.count)} ${tag.count === 1 ? 'Beitrag' : 'Beiträge'}`
}

function kalenderWochen(tage) {
  const montagsOffset = (new Date(tage[0].date).getUTCDay() + 6) % 7
  const felder = [...Array(montagsOffset).fill(null), ...tage]
  const wochen = []
  for (let i = 0; i < felder.length; i += 7) {
    const woche = felder.slice(i, i + 7)
    wochen.push([...woche, ...Array(7 - woche.length).fill(null)])
  }
  return wochen
}

function aktivitaetsstatistik(tage) {
  let aktiveTage = 0
  let serie = 0
  let laengsteSerie = 0
  for (const tag of tage) {
    if (tag.count > 0) {
      aktiveTage++
      serie++
      laengsteSerie = Math.max(laengsteSerie, serie)
    } else {
      serie = 0
    }
  }
  return { aktiveTage, laengsteSerie }
}

function Kalender({ tage }) {
  const [ausgewaehlt, setAusgewaehlt] = useState(null)
  const [hover, setHover] = useState(null)
  const scrollRef = useRef(null)
  const rasterRef = useRef(null)

  const wochen = kalenderWochen(tage)
  const amRaster = tage.find((tag) => tag.date === ausgewaehlt) ?? tage.at(-1)
  const detail = tage.find((tag) => tag.date === hover) ?? amRaster
  const indexNachDatum = new Map(tage.map((tag, i) => [tag.date, i]))
  const { aktiveTage, laengsteSerie } = aktivitaetsstatistik(tage)
  const spalten = { gridTemplateColumns: `repeat(${wochen.length}, minmax(0, 1fr))` }

  useEffect(() => {
    // Auf kleinen Displays zuerst die jüngsten Beiträge zeigen.
    const scroll = scrollRef.current
    if (scroll) scroll.scrollLeft = scroll.scrollWidth
  }, [])

  function navigieren(event, tag) {
    const verschiebung = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }
    const delta = verschiebung[event.key]
    if (delta === undefined) return
    event.preventDefault()
    const index = indexNachDatum.get(tag.date) + delta
    const naechster = tage[index]
    if (naechster) rasterRef.current?.querySelector(`[data-tag="${naechster.date}"]`)?.focus()
  }

  return (
    <>
      <div className="-mx-1 overflow-x-auto px-1 pb-2" ref={scrollRef}>
        <div className="min-w-[795px]">
          <div className="ml-7 mb-1.5 grid h-4 gap-[3px]" style={spalten} aria-hidden="true">
            {wochen.map((woche, i) => {
              const erster = woche.find(Boolean)
              const monatswechsel = woche.find((tag) => tag?.date.endsWith('-01'))
              const label = monatswechsel ?? (i === 0 && Number(erster.date.slice(8)) <= 15 ? erster : null)
              return (
                <div key={erster.date} className="relative">
                  {label && <span className="absolute whitespace-nowrap font-mono text-[10px] text-mist-500">{MONAT.format(new Date(label.date))}</span>}
                </div>
              )
            })}
          </div>

          <div className="flex gap-2">
            <div className="grid w-5 shrink-0 grid-rows-7 gap-[3px]" aria-hidden="true">
              {WOCHENTAGE.map((tag, i) => (
                <span key={i} className="self-center font-mono text-[10px] leading-none text-mist-500">{tag}</span>
              ))}
            </div>
            <div
              ref={rasterRef}
              role="group"
              aria-label="GitHub-Beitragskalender, mit den Pfeiltasten zwischen Tagen wechseln"
              className="grid min-w-0 flex-1 gap-[3px]"
              style={spalten}
            >
              {wochen.map((woche) => (
                <div key={woche.find(Boolean).date} className="grid grid-rows-7 gap-[3px]">
                  {woche.map((tag, i) => tag ? (
                    <button
                      key={tag.date}
                      type="button"
                      data-tag={tag.date}
                      tabIndex={tag.date === amRaster.date ? 0 : -1}
                      aria-label={bezeichnung(tag)}
                      aria-pressed={tag.date === amRaster.date}
                      title={bezeichnung(tag)}
                      onKeyDown={(event) => navigieren(event, tag)}
                      onFocus={() => {
                        setAusgewaehlt(tag.date)
                        setHover(null)
                      }}
                      onClick={() => setAusgewaehlt(tag.date)}
                      onMouseEnter={() => setHover(tag.date)}
                      onMouseLeave={() => setHover(null)}
                      className={`aspect-square w-full rounded-[3px] ${FARBEN[tag.level]} transition-colors hover:ring-1 hover:ring-beam-300 ${tag.date === amRaster.date ? 'ring-1 ring-mist-400' : ''}`}
                    />
                  ) : <span key={`leer-${i}`} aria-hidden="true" className="aspect-square" />)}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 text-xs text-mist-400">
        <p aria-live="polite" className="min-h-4 font-mono tabular-nums">{bezeichnung(detail)}</p>
        <div className="flex shrink-0 items-center gap-1.5 text-mist-500" aria-label="Farbskala: weniger bis mehr Beiträge">
          <span>Weniger</span>
          {FARBEN.map((farbe) => <span key={farbe} aria-hidden="true" className={`size-3 rounded-[3px] ${farbe}`} />)}
          <span>Mehr</span>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-xs text-mist-500">
        <span><strong className="font-mono font-semibold text-mist-300">{aktiveTage}</strong> aktive Tage</span>
        <span><strong className="font-mono font-semibold text-mist-300">{laengsteSerie} {laengsteSerie === 1 ? 'Tag' : 'Tage'}</strong> längste Serie</span>
      </div>
    </>
  )
}

export default function GithubHeatmap({ jahr, onJahr, kalender, profilSeit, stand }) {
  const aktuellesJahr = stand ? new Date(stand).getUTCFullYear() : null
  const beitrittsjahr = profilSeit ? new Date(profilSeit).getUTCFullYear() : NaN
  const erstesJahr = Number.isFinite(beitrittsjahr) ? beitrittsjahr : aktuellesJahr - 1
  const jahre = aktuellesJahr ? Array.from(
    { length: Math.max(1, aktuellesJahr - Math.max(2008, erstesJahr) + 1) },
    (_, i) => String(aktuellesJahr - i),
  ) : []
  const tagGrenze = kalender.daten ? new Date(kalender.daten.stand).toISOString().slice(0, 10) : null
  const tage = kalender.daten?.days?.filter((tag) => tag.date <= tagGrenze)

  return (
    <section className="mt-7 rounded-2xl border border-ink-700 bg-ink-900/40 p-4 sm:p-5" aria-label="Beitragskalender">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold text-mist-100">Beitragskalender</h3>
          {jahr && kalender.daten && (
            <p className="mt-1 font-mono text-xs text-mist-500">
              {ZAHL.format(kalender.daten.total)} Beiträge · Stand {relativeZeit(kalender.daten.stand)}
            </p>
          )}
        </div>
        <label className="text-xs text-mist-500">
          <span className="sr-only">Zeitraum</span>
          <select
            value={jahr ?? ''}
            onChange={(event) => onJahr(event.target.value || null)}
            className="rounded-lg border border-ink-700 bg-ink-850 px-3 py-2 font-mono text-xs text-mist-300 hover:border-ink-600 scheme-dark"
          >
            <option value="">Letzte 12 Monate</option>
            {jahre.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        </label>
      </div>

      {tage?.length ? (
        <Kalender key={jahr ?? 'letzte-12-monate'} tage={tage} />
      ) : kalender.laedt ? (
        <div role="status" className="flex min-h-28 items-center justify-center rounded-lg border border-ink-800 bg-ink-850/50 text-sm text-mist-500 animate-pulse">
          Kalender wird geladen …
        </div>
      ) : (
        <p role="status" className="flex min-h-28 items-center justify-center text-sm text-mist-500">Kalenderdaten sind gerade nicht verfügbar.</p>
      )}
      {jahr && kalender.fehler && tage?.length > 0 && (
        <p className="mt-3 text-xs text-mist-500">Der letzte Abruf ist fehlgeschlagen. Angezeigt wird der zwischengespeicherte Kalender.</p>
      )}
    </section>
  )
}
