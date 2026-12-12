import { onScopeDispose, ref, type Ref } from 'vue'

export type PositionStatus = 'idle' | 'locating' | 'fixed' | 'unavailable'

/** The phone's position as the dialog stores it: degrees to six decimals, accuracy in metres. */
export interface Fix {
  lat: number
  lon: number
  accuracy: number
}

/**
 * Asks the device for its position once per `request()`. Unlike the tag dialog's
 * button it reports the accuracy, so the dialog can say "position ±12 m". No
 * geolocation API, a refusal or a timeout all end as `unavailable`; a request while
 * one is under way does nothing, and nor does one after the scope is disposed; an answer that comes after the scope is disposed
 * (the dialog closed) is dropped.
 */
export function useGeolocation(): {
  status: Ref<PositionStatus>
  fix: Ref<Fix | null>
  request(): void
} {
  const status = ref<PositionStatus>('idle')
  const fix = ref<Fix | null>(null)
  let disposed = false
  onScopeDispose(() => {
    disposed = true
  })

  function request() {
    if (disposed || status.value === 'locating') return
    if (!('geolocation' in navigator)) {
      status.value = 'unavailable'
      return
    }
    status.value = 'locating'
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (disposed) return
        fix.value = {
          // Six decimals are about 10 cm: more than a phone can tell.
          lat: Number(position.coords.latitude.toFixed(6)),
          lon: Number(position.coords.longitude.toFixed(6)),
          accuracy: Math.round(position.coords.accuracy),
        }
        status.value = 'fixed'
      },
      () => {
        if (disposed) return
        status.value = 'unavailable'
      },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 60_000 },
    )
  }

  return { status, fix, request }
}
