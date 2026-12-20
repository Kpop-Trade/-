import { useCallback, useEffect, useState } from 'react'
import { GlassSlideToConfirm, GlassStyles } from './components/liquid-glass'

export type LiquidConfirmOptions = {
  targetButtonId?: string
  label?: string
  pendingLabel?: string
  successLabel?: string
  errorLabel?: string
  disabled?: boolean
  fillClassName?: string
  resetAfter?: number
}

type Waiter = {
  resolve: (value?: unknown) => void
  reject: (error?: unknown) => void
}

let activeWaiter: Waiter | null = null

function rejectWaiter(error?: unknown) {
  if (!activeWaiter) return
  const waiter = activeWaiter
  activeWaiter = null
  waiter.reject(error ?? new Error('liquid-confirm-reset'))
}

function resolveWaiter(value?: unknown) {
  if (!activeWaiter) return
  const waiter = activeWaiter
  activeWaiter = null
  waiter.resolve(value)
}

export function LiquidConfirm({
  targetButtonId = 'go-submit',
  label = 'スライドして確定',
  pendingLabel = '送信中…',
  successLabel = '完了',
  errorLabel = 'もう一度スライドしてください',
  disabled = false,
  fillClassName = 'bg-[#de587c] text-white',
  resetAfter = 1600,
}: LiquidConfirmOptions) {
  const [mountKey, setMountKey] = useState(0)
  const [isDisabled, setDisabled] = useState(disabled)

  useEffect(() => setDisabled(disabled), [disabled])

  useEffect(() => {
    const button = document.getElementById(targetButtonId)
    button?.classList.add('liquid-confirm-replaced')
    return () => button?.classList.remove('liquid-confirm-replaced')
  }, [targetButtonId, mountKey])

  const remount = useCallback(() => {
    rejectWaiter(new Error('liquid-confirm-reset'))
    setMountKey((key) => key + 1)
  }, [])

  useEffect(() => {
    const onReset = () => remount()
    const onComplete = () => resolveWaiter(true)
    const onDisabled = (event: Event) => {
      const detail = (event as CustomEvent<boolean>).detail
      setDisabled(!!detail)
    }
    window.addEventListener('liquid-confirm-reset', onReset)
    window.addEventListener('liquid-confirm-complete', onComplete)
    window.addEventListener('liquid-confirm-disabled', onDisabled as EventListener)
    return () => {
      window.removeEventListener('liquid-confirm-reset', onReset)
      window.removeEventListener('liquid-confirm-complete', onComplete)
      window.removeEventListener('liquid-confirm-disabled', onDisabled as EventListener)
    }
  }, [remount])

  return (
    <div className="liquid-confirm-root" data-liquid-confirm="">
      <GlassStyles />
      <GlassSlideToConfirm
        key={mountKey}
        disabled={isDisabled}
        pendingLabel={pendingLabel}
        successLabel={successLabel}
        errorLabel={errorLabel}
        size="lg"
        resetAfter={resetAfter}
        fillClassName={fillClassName}
        hint
        onConfirm={() =>
          new Promise((resolve, reject) => {
            const button = document.getElementById(targetButtonId) as HTMLButtonElement | null
            if (!button) {
              reject(new Error(`missing #${targetButtonId}`))
              return
            }
            activeWaiter = { resolve, reject }
            try {
              button.click()
            } catch (error) {
              activeWaiter = null
              reject(error)
            }
          })
        }
        onConfirmError={() => {
          /* thumb springs back; remount keeps state clean for the next attempt */
          setMountKey((key) => key + 1)
        }}
      >
        {label}
      </GlassSlideToConfirm>
    </div>
  )
}
