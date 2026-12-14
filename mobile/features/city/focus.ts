// "Show me this building": an alert tap asks the city to fly the camera to it.
// Kept outside React so a tap that launched the app is not lost before the city mounts.
type Listener = (buildingId: string) => void

let pending: string | null = null
const listeners = new Set<Listener>()

export function requestFocus(buildingId: string) {
  pending = buildingId
  listeners.forEach((l) => l(buildingId))
}

/** Subscribe; also returns a request made before the city was listening. */
export function subscribeFocus(listener: Listener): () => void {
  listeners.add(listener)
  if (pending) listener(pending)
  return () => {
    listeners.delete(listener)
  }
}

/** Mark a request as handled (the city found the building). */
export function focusHandled(buildingId: string) {
  if (pending === buildingId) pending = null
}
