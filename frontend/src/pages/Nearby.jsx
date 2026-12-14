import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Circle, CircleMarker, Marker, Tooltip } from 'react-leaflet'
import { Footprints, LocateFixed, MapPinned, Navigation, X } from 'lucide-react'
import { api, encodeEp } from '../api'
import { BaseMap, FitBounds, MapEvents, pinIcon } from '../components/MapKit'
import { Badge, Empty, Notice, RouteChip, Spinner } from '../components/ui'

export default function Nearby() {
  const nav = useNavigate()
  const [pos, setPos] = useState(null)
  const [radius, setRadius] = useState(800)
  const [res, setRes] = useState(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [stop, setStop] = useState(null)
  const [deps, setDeps] = useState(null)

  const detect = () => {
    setMsg(''); setBusy(true)
    if (!navigator.geolocation) { setBusy(false); setMsg('Geolocation is not supported by this browser. Click on the map to choose a point.'); return }
    navigator.geolocation.getCurrentPosition(
      (p) => { setBusy(false); setPos({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, src: 'gps' }) },
      (e) => { setBusy(false); setMsg(`Couldn't get your location (${e.message}). Click anywhere on the map to pick a point instead.`) },
      { enableHighAccuracy: true, timeout: 10000 })
  }
  useEffect(() => { detect() }, [])
  useEffect(() => {
    if (!pos) return
    api.nearby(pos.lat, pos.lon, radius).then(setRes)
  }, [pos, radius])
  useEffect(() => {
    if (!stop) return
    setDeps(null)
    api.departures(stop.key, { window: 90 }).then(setDeps)
  }, [stop])
  const far = pos && (pos.lat < 12.6 || pos.lat > 13.4 || pos.lon < 77.2 || pos.lon > 78.0)

  return (
    <div className="h-full flex flex-col md:flex-row">
      <div className="md:w-[400px] shrink-0 bg-white border-r border-slate-200 flex flex-col min-h-0 max-h-[55vh] md:max-h-none">
        <div className="p-4 border-b border-slate-100 space-y-3">
          <h1 className="text-lg font-bold text-ink-900 flex items-center gap-2"><MapPinned size={18} className="text-brand-600" />Nearby Stops</h1>
          <div className="flex gap-2">
            <button className="btn-primary flex-1" onClick={detect} disabled={busy}><LocateFixed size={15} />{busy ? 'Locating…' : 'Detect my location'}</button>
            <select className="input !w-28" value={radius} onChange={(e) => setRadius(+e.target.value)}>
              {[400, 800, 1200, 2000].map((r) => <option key={r} value={r}>{r >= 1000 ? `${r / 1000} km` : `${r} m`}</option>)}</select>
          </div>
          {msg && <Notice kind="warn">{msg}</Notice>}
          {far && <Notice kind="warn">You appear to be outside Bengaluru, so there may be no BMTC stops nearby. Click on the map to explore a Bengaluru location.</Notice>}
          <p className="text-[11px] text-slate-500">Tip: click anywhere on the map to search around that point. Walking distance is an estimate (straight line × 1.3 at 4.5 km/h).</p>
        </div>
        <div className="flex-1 overflow-auto scroll-thin">
          {stop ? (
            <div className="p-4">
              <div className="flex items-start gap-2 mb-2"><div className="flex-1"><div className="font-semibold text-slate-800">{stop.name}</div>
                {stop.name_kn && <div className="text-xs text-slate-500">{stop.name_kn}</div>}
                <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-1"><Footprints size={12} />{stop.walk_m} m · ~{stop.walk_min} min walk (est.)</div></div>
                <button onClick={() => setStop(null)} className="text-slate-400"><X size={16} /></button></div>
              <button className="btn-outline w-full mb-3" onClick={() => nav(`/plan?from=${encodeEp({ label: stop.name, stops: [stop.key] })}`)}><Navigation size={14} />Plan a trip from here</button>
              <div className="label mb-1 flex items-center gap-2">Next departures <Badge kind="scheduled" /></div>
              {!deps ? <Spinner /> : deps.departures.length === 0 ? <p className="text-xs text-slate-500 py-2">No timetabled departures in the next 90 minutes.</p> : (
                <div className="divide-y divide-slate-100">
                  {deps.departures.map((d, i) => (
                    <div key={i} className="flex items-center gap-2 py-2"><RouteChip name={d.route.short_name} service={d.route.service_type} />
                      <span className="text-xs text-slate-600 truncate flex-1">to {d.headsign}</span>
                      <span className="text-xs tabular-nums text-slate-500">{d.scheduled}</span>
                      <span className="text-xs font-bold w-12 text-right">{d.in_min <= 0 ? 'now' : `${d.in_min}m`}</span></div>))}
                </div>)}
              {deps?.routes_without_times?.length > 0 && (
                <div className="mt-3"><div className="label mb-1">Also serves (timetable unavailable)</div>
                  <div className="flex flex-wrap gap-1">{deps.routes_without_times.map((r) => <RouteChip key={r.key} name={r.short_name} className="!bg-slate-500" />)}</div></div>)}
              <p className="text-[11px] text-slate-400 mt-3">{deps?.note}</p>
            </div>
          ) : !pos ? <Empty icon={MapPinned} title="Where are you?">Allow location access, or click on the map.</Empty> : !res ? <Spinner /> :
            res.stops.length === 0 ? <Empty icon={MapPinned} title="No BMTC stops within range">Try a larger radius.</Empty> : (
              <div className="divide-y divide-slate-100 px-2">
                {res.stops.map((s) => (
                  <button key={s.key} onClick={() => setStop(s)} className="w-full text-left p-2.5 hover:bg-slate-50 rounded-lg">
                    <div className="flex items-center gap-2"><div className="font-medium text-sm text-slate-800 flex-1 truncate">{s.name}</div>
                      <div className="text-right shrink-0"><div className="text-sm font-bold text-ink-900">{s.walk_m} m</div><div className="text-[10px] text-slate-500">~{s.walk_min} min walk</div></div></div>
                    <div className="flex flex-wrap gap-1 mt-1">{s.routes.slice(0, 7).map((r) => <RouteChip key={r} name={r} className="!text-[10px] !py-0" />)}
                      {s.n_routes > 7 && <span className="text-[10px] text-slate-500 self-center">+{s.n_routes - 7} more</span>}</div>
                  </button>))}
              </div>)}
        </div>
      </div>
      <div className="flex-1 min-h-[45vh]">
        <BaseMap zoom={15}>
          <MapEvents onClick={(ll) => { setStop(null); setPos({ lat: ll.lat, lon: ll.lng, src: 'map' }) }} />
          {pos && <FitBounds points={[[pos.lat, pos.lon]]} deps={[pos?.src === 'gps' ? pos : null]} />}
          {pos && <Circle center={[pos.lat, pos.lon]} radius={radius} pathOptions={{ color: '#1d4fd8', weight: 1, fillOpacity: 0.05 }} />}
          {pos && <Marker position={[pos.lat, pos.lon]} icon={pinIcon('#1d4fd8', '●')}><Tooltip>{pos.src === 'gps' ? 'You are here' : 'Selected point'}</Tooltip></Marker>}
          {res?.stops.map((s) => (
            <CircleMarker key={s.key} center={[s.lat, s.lon]} radius={stop?.key === s.key ? 9 : 6} eventHandlers={{ click: () => setStop(s) }}
              pathOptions={{ color: '#fff', weight: 2, fillColor: stop?.key === s.key ? '#d7263d' : '#0f9d58', fillOpacity: 1 }}>
              <Tooltip>{s.name} · {s.walk_m} m</Tooltip></CircleMarker>))}
        </BaseMap>
      </div>
    </div>
  )
}
