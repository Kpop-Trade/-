import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { GlassLayer, GlassStyles } from './components/liquid-glass'
import { CardScanIcon } from './CardScanIcon'

function label(key: string, fallback: string): string {
  const w = window as Window & {
    t?: (key: string) => string
    MyBiasI18n?: { t?: (key: string) => string; DICT?: Record<string, unknown> }
  }
  const dict = w.MyBiasI18n?.DICT
  if (!dict || !(key in dict)) return fallback
  const fn = w.t || w.MyBiasI18n?.t
  if (typeof fn === 'function') {
    try {
      const value = fn(key)
      if (value && value !== key) return value
    } catch {
      return fallback
    }
  }
  return fallback
}

function TrophyIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z" />
      <path strokeLinecap="round" d="M7 6H5a3 3 0 0 0 3 3M17 6h2a3 3 0 0 1-3 3" />
    </svg>
  )
}

function AlbumIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="3.5" y="5.5" width="17" height="13" rx="2" />
      <path strokeLinecap="round" strokeLinejoin="round" d="m7.5 15 3.1-3.4 2.4 2.5 2.2-2.6 3.3 3.5" />
      <circle cx="9" cy="9.2" r="1.15" fill="currentColor" stroke="none" />
    </svg>
  )
}

function closeSheet(setOpen: (open: boolean) => void) {
  setOpen(false)
}

export function BinderHubChrome() {
  const [sheetOpen, setSheetOpen] = useState(false)
  const [, setLangTick] = useState(0)

  useEffect(() => {
    const onLang = () => setLangTick((n) => n + 1)
    window.addEventListener('i18n-changed', onLang)
    return () => window.removeEventListener('i18n-changed', onLang)
  }, [])

  useEffect(() => {
    if (!sheetOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSheetOpen(false)
    }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [sheetOpen])

  const openRanking = () => {
    const w = window as Window & { openMyCardsRankings?: () => void }
    w.openMyCardsRankings?.()
  }

  const startGuide = () => {
    closeSheet(setSheetOpen)
    const w = window as Window & {
      setBinderHubTab?: (tab: string) => void
      openSingleGuideCam?: (mode: string) => void
    }
    w.setBinderHubTab?.('cards')
    window.setTimeout(() => w.openSingleGuideCam?.('mycards'), 40)
  }

  const startAlbum = () => {
    closeSheet(setSheetOpen)
    const w = window as Window & { setBinderHubTab?: (tab: string) => void }
    w.setBinderHubTab?.('cards')
    window.setTimeout(() => {
      document.getElementById('mycards-image-search-input')?.click()
    }, 40)
  }

  const rankingLabel = label('binder.rankingShort', 'ランキング')
  const scanLabel = label('binder.scanCard', 'トレカをスキャン')

  const sheet = sheetOpen
    ? createPortal(
        <div className="binder-scan-sheet" role="presentation">
          <button type="button" className="binder-scan-sheet-backdrop" aria-label={label('common.close', '閉じる')} onClick={() => setSheetOpen(false)} />
          <div className="binder-scan-sheet-panel" role="dialog" aria-modal="true" aria-labelledby="binder-scan-sheet-title">
            <div className="binder-scan-sheet-grabber" aria-hidden="true" />
            <h2 id="binder-scan-sheet-title">{scanLabel}</h2>
            <button type="button" className="binder-scan-sheet-row" onClick={startGuide}>
              <span className="binder-scan-sheet-icon is-scan">
                <CardScanIcon />
              </span>
              <span>{label('binder.scanGuide', 'ガイド枠で撮影')}</span>
            </button>
            <button type="button" className="binder-scan-sheet-row" onClick={startAlbum}>
              <span className="binder-scan-sheet-icon">
                <AlbumIcon />
              </span>
              <span>{label('binder.scanAlbum', 'アルバムから選ぶ')}</span>
            </button>
          </div>
        </div>,
        document.body,
      )
    : null

  return (
    <div className="binder-hub-glass-actions">
      <GlassStyles />
      <button
        type="button"
        className="binder-hub-glass-btn is-rank"
        data-glass-host=""
        aria-label={rankingLabel}
        onClick={openRanking}
      >
        <GlassLayer
          material="clear"
          blur={14}
          tint={0.28}
          swell
          pull={false}
          optics={{
            tintColor: '#141418',
            dark: { tint: 0.46, tintColor: '#141418', borderColor: '#ffffff', borderAlpha: 0.12 },
          }}
        />
        <span className="binder-hub-glass-face">
          <TrophyIcon />
        </span>
      </button>
      <button
        type="button"
        className="binder-hub-glass-btn is-scan"
        data-glass-host=""
        aria-label={scanLabel}
        aria-haspopup="dialog"
        aria-expanded={sheetOpen}
        onClick={() => setSheetOpen(true)}
      >
        <GlassLayer
          material="clear"
          blur={14}
          tint={0.3}
          swell
          pull={false}
          optics={{
            tintColor: '#141418',
            borderColor: '#EC4899',
            borderAlpha: 0.42,
            borderWidth: 1,
            dark: {
              tint: 0.48,
              tintColor: '#141418',
              borderColor: '#F472B6',
              borderAlpha: 0.38,
            },
          }}
        />
        <span className="binder-hub-glass-face is-scan">
          <CardScanIcon />
        </span>
      </button>
      {sheet}
    </div>
  )
}
