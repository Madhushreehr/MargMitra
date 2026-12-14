import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CircleMarker, Marker, Polyline, Tooltip } from 'react-leaflet'
import { Clock, Pause, Play, Radio, X } from 'lucide-react'
import { api } from '../api'
import { BaseMap, FitBounds, MapEvents, busIcon } from '../components/MapKit'
import { Badge, Notice, RouteChip, RouteSearch, Spinner } from '../components/ui'

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']

export default function Live() {
  const [params, setParams] = useSearchParams()
  const [route, setRoute] = useState(null)
  const [routeGeo, setRouteGeo] = useState(null)
  const [data, setData] = useState(null)
  const [bounds, setBounds] = useState(null)
  const [trip, setTrip] = useState(null)
  const [useCustom, setUseCustom] = useState(false)
  const [at, setAt] = useState('09:00')
  const [day, setDay] = useState('mon')
  const [running, setRunning] = useState(true)
  const [loading, setLoading] = useState(false)
  const [zoom, setZoom] = useState(13)
  const MIN_ZOOM = 14   // below this, city-wide view would be thousands of icons
  const timer = useRef()

  useEffect(() => {
    const k = params.get('route')
    if (k) api.route(k).then((d) => { setRoute(d.route); setRouteGeo(d.patterns) })
  }, [])

  // In custom-time mode the clock advances 1 simulated minute every 10 s while playing
  const clockParams = () => (useCustom ? { at, day } : {})
  const load = async () => {
    if (!route && !bounds) return
    if (!route && zoom < MIN_ZOOM) { setData((d) => (d ? { ...d, buses: [], total: 0, zoomedOut: true } : { buses: [], total: 0, zoomedOut: true })); return }
    setLoading(true)
    const p = { ...clockParams() }
    if (route) p.route = route.key
    else Object.assign(p, { s: bounds.getSouth(), w: bounds.getWest(), n: bounds.getNorth(), e: bounds.getEast(), limit: 250 })
    try { setData(await api.liveBuses(p)) } catch { /* ignore */ }
    setLoading(false)
    if (trip) api.liveTrip({ trip: trip.trip, ...clockParams() }).then(setTrip).catch(() => setTrip(null))
  }
  useEffect(() => { load() }, [route, bounds, zoom, useCustom, at, day])
  useEffect(() => {
    clearInterval(timer.current)
    if (!running) return
    timer.current = setInterval(() => {
      if (useCustom) setAt((t) => { const [h, m] = t.split(':').map(Number); const x = (h * 60 + m + 1) % 1440; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}` })
      else load()
    }, useCustom ? 10000 : 20000)
    return () => clearInterval(timer.current)
  }, [running, useCustom, route, bounds, trip])

  const pickRoute = async (r) => {
    setTrip(null); setRoute(r); setParams({ route: r.key })
    const d = await api.route(r.key); setRouteGeo(d.patterns)
  }
  const clearRoute = () => { setRoute(null); setRouteGeo(null); setTrip(null); setParams({}) }
  const openTrip = async (b) => setTrip({ ...(await api.liveTrip({ trip: b.trip, ...clockParams() })), trip: b.trip })

  return (
    <div className="h-full flex flex-col md:flex-row">
      <div className="md:w-[380px] shrink-0 bg-white border-r border-slate-200 flex flex-col min-h-0 max-h-[55vh] md:max-h-none">
        <div className="p-4 border-b border-slate-100 space-y-3">
          <h1 className="text-lg font-bold text-ink-900 flex items-center gap-2"><Radio size={18} className="text-violet-600" />Live Bus Tracking <Badge kind="simulated" /></h1>
          <Notice kind="sim"><b>Simulated, not real-time.</b> Live GPS feeds are not available to this app. Bus positions and ETAs are computed from the GTFS timetable (scheduled departures and typical stop-to-stop times).</Notice>
          {route ? (
            <div className="flex items-center gap-2 rounded-xl bg-slate-50 p-2">
              <RouteChip name={route.short_name} service={route.service_type} /><span className="text-xs text-slate-600 truncate flex-1">{route.long_name}</span>
              <button onClick={clearRoute} className="text-slate-400 hover:text-slate-700"><X size={16} /></button>
            </div>
          ) : <RouteSearch onPick={pickRoute} placeholder="Track a bus number (or browse the map)" />}
          <div className="flex items-center gap-2 text-xs">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={useCustom} onChange={(e) => setUseCustom(e.target.checked)} />Simulate a time</label>
            {useCustom && <>
              <input type="time" className="input !py-1 !w-28" value={at} onChange={(e) => setAt(e.target.value)} />
              <select className="input !py-1 !w-20" value={day} onChange={(e) => setDay(e.target.value)}>{DAYS.map((d) => <option key={d}>{d}</option>)}</select>
            </>}
            <button className="btn-ghost !px-2 !py-1 ml-auto" onClick={() => setRunning(!running)} title={running ? 'Pause' : 'Play'}>{running ? <Pause size={15} /> : <Play size={15} />}</button>
          </div>
        </div>
        <div className="flex-1 overflow-auto scroll-thin">
          {trip ? <TripPanel trip={trip} onClose={() => setTrip(null)} /> : (
            <div className="p-4">
              {loading && !data && <Spinner />}
              {data?.zoomedOut && !route && <Notice>Zoom in on the map (or search a bus number) to see buses. City-wide, the timetable has thousands of trips on the road at once, too many to show clearly.</Notice>}
              {data && !data.zoomedOut && <div className="text-xs text-slate-500 mb-2 flex items-center gap-1.5"><Clock size={13} />{data.at} · {data.total} buses {route ? 'on this route' : 'in view'} (simulated){!route && data.total > data.buses.length && ` · showing ${data.buses.length}`}</div>}
              {route && data && data.route_has_timetable === false && <Notice kind="warn">This route has no timetable in the recovered data, so its buses can't be simulated. Its path and stops are still shown on the map.</Notice>}
              {data && !data.zoomedOut && data.total === 0 && data.route_has_timetable !== false && <p className="text-sm text-slate-500 py-6 text-center">No scheduled buses running at this time. Try “Simulate a time”, e.g. 09:00 on Monday.</p>}
              <div className="divide-y divide-slate-100">
                {data?.buses.slice(0, 150).map((b) => (
                  <button key={b.trip} onClick={() => openTrip(b)} className="w-full text-left py-2.5 flex items-center gap-2.5 hover:bg-slate-50 px-1 rounded-lg">
                    <RouteChip name={b.route.short_name} service={b.route.service_type} />
                    <div className="min-w-0 flex-1"><div className="text-xs font-medium text-slate-800 truncate">to {b.headsign}</div>
                      <div className="text-[11px] text-slate-500 truncate">Next: {b.next_stop}</div></div>
                    <div className="text-right"><div className="text-sm font-bold text-ink-900">{b.next_stop_eta_min} min</div><div className="text-[10px] text-amber-600">est. ETA</div></div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="flex-1 min-h-[45vh] relative">
        <BaseMap zoom={14}>
          <MapEvents onMove={(b, z) => { setBounds(b); setZoom(z) }} />
          {routeGeo && <FitBounds points={routeGeo.flatMap((p) => p.geometry)} deps={[routeGeo]} />}
          {routeGeo && routeGeo.map((p, i) => <Polyline key={i} positions={p.geometry} pathOptions={{ color: i % 2 ? '#93c5fd' : '#1d4fd8', weight: 4, opacity: 0.7 }} />)}
          {routeGeo && routeGeo.flatMap((p) => p.stops).map((s, i) => <CircleMarker key={i} center={[s.lat, s.lon]} radius={3} pathOptions={{ color: '#1d4fd8', weight: 1, fillColor: '#fff', fillOpacity: 1 }}><Tooltip>{s.name}</Tooltip></CircleMarker>)}
          {trip && <Polyline positions={trip.geometry} pathOptions={{ color: '#d7263d', weight: 5, opacity: 0.85 }} />}
          {data?.buses.map((b) => (
            <Marker key={b.trip} position={[b.lat, b.lon]} icon={busIcon(b.bearing, trip?.trip === b.trip)} eventHandlers={{ click: () => openTrip(b) }}>
              <Tooltip direction="top" offset={[0, -10]} className="route-tip">{b.route.short_name} → {b.headsign}</Tooltip>
            </Marker>))}
        </BaseMap>
        <div className="absolute bottom-3 left-3 z-[500] rounded-lg bg-violet-600 text-white text-[11px] font-bold px-2.5 py-1 shadow">SIMULATED FROM TIMETABLE · NOT LIVE GPS</div>
      </div>
    </div>
  )
}

function TripPanel({ trip, onClose }) {
  return (
    <div className="p-4">
      <div className="flex items-center gap-2 mb-1">
        <RouteChip name={trip.route.short_name} service={trip.route.service_type} />
        <div className="text-sm font-semibold text-slate-800 truncate flex-1">to {trip.headsign}</div>
        <button onClick={onClose} className="text-slate-400"><X size={16} /></button>
      </div>
      <div className="flex gap-1 mb-3"><Badge kind="simulated" /><Badge kind="scheduled" label="ETAs from timetable" /></div>
      <ol className="relative border-l-2 border-slate-200 ml-2">
        {trip.stops.map((s, i) => (
          <li key={i} className="ml-4 py-1.5 flex items-center gap-2">
            <span className={`absolute -left-[7px] h-3 w-3 rounded-full border-2 ${s.passed ? 'bg-slate-300 border-slate-300' : i === trip.next_index ? 'bg-bmtc-red border-bmtc-red' : 'bg-white border-brand-500'}`} />
            <span className={`text-xs flex-1 ${s.passed ? 'text-slate-400' : 'text-slate-800'} ${i === trip.next_index ? 'font-bold' : ''}`}>{s.name}</span>
            <span className="text-[11px] text-slate-500 tabular-nums">{s.scheduled}</span>
            {!s.passed && <span className="text-[11px] font-semibold text-amber-700 w-14 text-right">{s.eta_min <= 0 ? 'due' : `${s.eta_min} min`}</span>}
          </li>))}
      </ol>
    </div>
  )
}
