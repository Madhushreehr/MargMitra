const BASE = import.meta.env.VITE_API_BASE || ''

async function req(method, path, body, params) {
  const url = new URL(BASE + path, window.location.origin)
  if (params) Object.entries(params).forEach(([k, v]) => v !== undefined && v !== null && v !== '' && url.searchParams.set(k, v))
  const r = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await r.text()
  let j
  try { j = JSON.parse(text) } catch {
    throw new Error(r.ok ? `API at ${path} did not return JSON. Is the FastAPI backend running on port 8000?`
      : `Backend error ${r.status} on ${path}. Check the backend terminal (is it running, and was build_db run?)`)
  }
  if (!r.ok) throw new Error(j.detail || `Request failed (${r.status}) on ${path}`)
  return j
}

export const api = {
  meta: () => req('GET', '/api/meta'),
  stats: () => req('GET', '/api/stats'),
  places: (q) => req('GET', '/api/places', null, { q }),
  nearby: (lat, lon, radius = 800) => req('GET', '/api/stops/nearby', null, { lat, lon, radius }),
  stopsInBox: (b) => req('GET', '/api/stops/bbox', null, b),
  stop: (key, p) => req('GET', `/api/stops/${key}`, null, p),
  departures: (key, p) => req('GET', `/api/stops/${key}/departures`, null, p),
  routes: (p) => req('GET', '/api/routes', null, p),
  route: (key) => req('GET', `/api/routes/${key}`),
  timetable: (key, p) => req('GET', `/api/routes/${key}/timetable`, null, p),
  plan: (origin, destination, record = true) => req('POST', '/api/plan', { origin, destination, record }),
  fareRoute: (p) => req('GET', '/api/fare/route', null, p),
  fareEstimate: (p) => req('GET', '/api/fare/estimate', null, p),
  fareClasses: () => req('GET', '/api/fare/classes'),
  liveBuses: (p) => req('GET', '/api/live/buses', null, p),
  liveTrip: (p) => req('GET', '/api/live/trip', null, p),
  journeys: (p) => req('GET', '/api/journeys', null, p),
  saveJourney: (b) => req('POST', '/api/journeys', b),
  setSaved: (id, saved) => req('PATCH', `/api/journeys/${id}`, null, { saved }),
  deleteJourney: (id) => req('DELETE', `/api/journeys/${id}`),
  clearHistory: () => req('DELETE', '/api/journeys'),
  favourites: () => req('GET', '/api/favourites'),
  addFavourite: (route) => req('POST', '/api/favourites', { route }),
  removeFavourite: (route) => req('DELETE', `/api/favourites/${route}`),
  compare: (origin, destination) => req('POST', '/api/analytics/compare', { origin, destination }),
  benchmark: (n, seed) => req('GET', '/api/analytics/benchmark', null, { n, seed }),
  analyticsHistory: () => req('GET', '/api/analytics/history'),
}

export const fmtMin = (s) => {
  const m = Math.round(s / 60)
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`
}
export const fmtKm = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`)
export const ago = (ts) => {
  const s = Date.now() / 1000 - ts
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return new Date(ts * 1000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

// endpoints are passed between pages through the URL
export const encodeEp = (ep) => encodeURIComponent(JSON.stringify(ep))
export const decodeEp = (s) => { try { return JSON.parse(decodeURIComponent(s)) } catch { return null } }
