import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CircleMarker, Marker, Polyline, Tooltip } from 'react-leaflet'
import { ArrowUpDown, Bookmark, BookmarkCheck, Bus, ChevronDown, ChevronUp, Footprints, IndianRupee, Navigation, Radio, Timer } from 'lucide-react'
import { api, decodeEp, encodeEp, fmtKm, fmtMin } from '../api'
import { BaseMap, FitBounds, LEG_COLORS, pinIcon } from '../components/MapKit'
import { Badge, Empty, Notice, PlaceSearch, RouteChip, Spinner } from '../components/ui'

export default function Planner() {
  const [params, setParams] = useSearchParams()
  const nav = useNavigate()
  const [from, setFrom] = useState(() => decodeEp(params.get('from') || ''))
  const [to, setTo] = useState(() => decodeEp(params.get('to') || ''))
  const [res, setRes] = useState(null)
  const [sel, setSel] = useState(0)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [saved, setSaved] = useState(false)

  const run = async (f = from, t = to) => {
    if (!f || !t) return
    setBusy(true); setErr(''); setSaved(false)
    setParams({ from: JSON.stringify(f), to: JSON.stringify(t) }, { replace: true })
    try {
      const strip = (e) => (e.stops ? { stops: e.stops, label: e.label } : { lat: e.lat, lon: e.lon, label: e.label })
      const r = await api.plan(strip(f), strip(t))
      setRes(r); setSel(0)
    } catch (e) { setErr(e.message); setRes(null) }
    setBusy(false)
  }
  useEffect(() => { if (from && to) run() }, [])

  const save = async () => {
    const o = res.options[sel]
    const strip = (e) => (e.stops ? { stops: e.stops, label: e.label } : { lat: e.lat, lon: e.lon, label: e.label })
    await api.saveJourney({ origin: strip(from), destination: strip(to), from_label: from.label, to_label: to.label,
      summary: { duration_min: Math.round(o.duration_s / 60), distance_km: +(o.distance_m / 1000).toFixed(1), fare: o.fare.amount,
        buses: o.legs.filter((l) => l.type === 'bus').map((l) => l.routes[0].short_name) } })
    setSaved(true)
  }

  const opt = res?.options?.[sel]
  const bounds = useMemo(() => opt ? opt.legs.flatMap((l) => l.geometry || []) : [], [opt])

  return (
    <div className="h-full flex flex-col md:flex-row">
      <div className="md:w-[440px] shrink-0 bg-white border-r border-slate-200 flex flex-col min-h-0 max-h-[60vh] md:max-h-none">
        <div className="p-4 border-b border-slate-100">
          <h1 className="text-lg font-bold text-ink-900 mb-3 flex items-center gap-2"><Navigation size={18} className="text-brand-600" />Journey Planner</h1>
          <div className="relative space-y-2">
            <PlaceSearch value={from} onChange={setFrom} placeholder="From – stop, area or my location" allowLocation />
            <PlaceSearch value={to} onChange={setTo} placeholder="To – stop or area" icon="dest" />
            <button className="absolute right-[-6px] top-[30px] h-7 w-7 rounded-full bg-white border border-slate-200 grid place-items-center shadow-sm hover:bg-slate-50 z-10"
              onClick={() => { setFrom(to); setTo(from) }} title="Swap"><ArrowUpDown size={13} /></button>
          </div>
          <button className="btn-primary w-full mt-3" disabled={!from || !to || busy} onClick={() => run()}>
            {busy ? 'Finding routes…' : 'Find routes'}</button>
        </div>
        <div className="flex-1 overflow-auto scroll-thin p-4 space-y-3">
          {busy && <Spinner label="Running Dijkstra, BFS and transfer search on the BMTC network…" />}
          {err && <Notice kind="warn">{err}</Notice>}
          {!res && !busy && !err && <Empty icon={Bus} title="Plan a BMTC trip">Search for any stop or area in Bengaluru, or use your current location.</Empty>}
          {res && !busy && res.options.map((o, i) => (
            <OptionCard key={i} o={o} active={i === sel} onClick={() => setSel(i)} />
          ))}
          {res && !busy && opt && (
            <div className="flex gap-2">
              <button className="btn-outline flex-1" onClick={save} disabled={saved}>{saved ? <><BookmarkCheck size={15} />Saved to My Trips</> : <><Bookmark size={15} />Save this trip</>}</button>
              <button className="btn-outline" onClick={() => nav(`/live?route=${opt.legs.find((l) => l.type === 'bus').routes[0].key}`)} title="Track buses on this route (simulated)"><Radio size={15} />Track</button>
            </div>
          )}
          {res && !busy && res.direct_routes.length > 0 && (
            <div className="card p-3">
              <div className="label mb-2">Direct buses (no change)</div>
              <div className="flex flex-wrap gap-1.5">
                {res.direct_routes.map((d, i) => (
                  <span key={i} title={`${d.board} → ${d.alight} · ${d.stops} stops · ${fmtKm(d.distance_m)}`}><RouteChip name={d.route.short_name} service={d.route.service_type} /></span>
                ))}
              </div>
            </div>
          )}
          {res && !busy && <div className="space-y-1.5">{res.notes.map((n, i) => <p key={i} className="text-[11px] text-slate-500 leading-snug">• {n}</p>)}</div>}
        </div>
      </div>
      <div className="flex-1 min-h-[40vh] relative">
        <BaseMap>
          {opt && <FitBounds points={bounds} deps={[sel, res]} />}
          {opt && opt.legs.map((l, i) => l.type === 'walk'
            ? <Polyline key={i} positions={l.geometry} pathOptions={{ color: '#64748b', weight: 4, dashArray: '2 8', lineCap: 'round' }} />
            : <Polyline key={i} positions={l.geometry} pathOptions={{ color: LEG_COLORS[busIndex(opt, i) % LEG_COLORS.length], weight: 6, opacity: 0.9 }} />)}
          {opt && opt.legs.filter((l) => l.type === 'bus').map((l, i) => l.stops.slice(1, -1).map((s) => (
            <CircleMarker key={`${i}-${s.key}`} center={[s.lat, s.lon]} radius={3} pathOptions={{ color: '#fff', weight: 1.5, fillColor: LEG_COLORS[i % LEG_COLORS.length], fillOpacity: 1 }}>
              <Tooltip>{s.name}</Tooltip></CircleMarker>)))}
          {opt && opt.legs.filter((l) => l.type === 'bus').map((l, i) => (
            <CircleMarker key={`b${i}`} center={[l.board.lat, l.board.lon]} radius={7} pathOptions={{ color: LEG_COLORS[i % LEG_COLORS.length], weight: 3, fillColor: '#fff', fillOpacity: 1 }}>
              <Tooltip direction="top" className="route-tip">Board {l.routes[0].short_name} · {l.board.name}</Tooltip></CircleMarker>))}
          {res && <Marker position={[res.origin.lat, res.origin.lon]} icon={pinIcon('#0f9d58', 'A')}><Tooltip>{res.origin.label}</Tooltip></Marker>}
          {res && <Marker position={[res.destination.lat, res.destination.lon]} icon={pinIcon('#d7263d', 'B')}><Tooltip>{res.destination.label}</Tooltip></Marker>}
        </BaseMap>
      </div>
    </div>
  )
}

const busIndex = (opt, legIdx) => opt.legs.slice(0, legIdx).filter((l) => l.type === 'bus').length

function OptionCard({ o, active, onClick }) {
  const [open, setOpen] = useState(false)
  useEffect(() => { setOpen(active) }, [active])
  const est = o.time_source !== 'gtfs'
  return (
    <div onClick={onClick} className={`card p-3.5 cursor-pointer transition ${active ? 'ring-2 ring-brand-500 border-transparent' : 'hover:border-brand-200'}`}>
      <div className="flex flex-wrap gap-1 mb-2">{o.tags.map((t) => <span key={t} className="chip bg-brand-50 text-brand-700 !font-semibold">{t}</span>)}</div>
      <div className="flex items-center gap-1.5 flex-wrap">
        {o.legs.map((l, i) => (
          <span key={i} className="flex items-center gap-1.5">
            {i > 0 && <span className="text-slate-300">›</span>}
            {l.type === 'walk' ? <Footprints size={15} className="text-slate-500" /> : <RouteChip name={l.routes[0].short_name} service={l.routes[0].service_type} />}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-4 gap-2 mt-3 text-center">
        <Metric icon={Timer} v={fmtMin(o.duration_s)} l={est ? 'est. time' : 'time'} />
        <Metric v={fmtKm(o.distance_m)} l="distance" />
        <Metric v={o.stops} l="stops" />
        <Metric icon={IndianRupee} v={`₹${o.fare.amount}`} l={o.fare.source === 'gtfs' ? 'GTFS fare' : 'est. fare'} />
      </div>
      <div className="flex items-center justify-between mt-2">
        <div className="flex gap-1">
          <Badge kind="estimated" label={est ? 'Est. time' : 'Timetable + est. wait'} />
          <Badge kind={o.fare.source === 'gtfs' ? 'gtfs' : 'estimated'} label={o.fare.source === 'gtfs' ? 'Fare: GTFS table' : 'Fare: estimated'} />
        </div>
        <button className="text-slate-400" onClick={(e) => { e.stopPropagation(); setOpen(!open) }}>{open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</button>
      </div>
      {open && <Steps o={o} />}
    </div>
  )
}

function Metric({ v, l }) {
  return <div className="rounded-lg bg-slate-50 py-1.5"><div className="text-sm font-bold text-ink-900">{v}</div><div className="text-[10px] text-slate-500">{l}</div></div>
}

function Steps({ o }) {
  let b = 0
  return (
    <ol className="mt-3 border-t border-slate-100 pt-3 space-y-3">
      {o.legs.map((l, i) => {
        if (l.type === 'walk') return (
          <li key={i} className="flex gap-3 text-xs text-slate-600">
            <div className="w-6 grid place-items-center"><Footprints size={15} className="text-slate-400" /></div>
            <div>Walk {fmtKm(l.distance_m)} (~{Math.max(1, Math.round(l.duration_s / 60))} min) to <b className="text-slate-800">{l.to.name}</b>
              <div className="text-[10px] text-slate-400">estimated walking distance</div></div>
          </li>)
        const c = LEG_COLORS[b++ % LEG_COLORS.length]
        return (
          <li key={i} className="flex gap-3">
            <div className="w-6 flex flex-col items-center"><div className="h-3 w-3 rounded-full border-[3px] bg-white" style={{ borderColor: c }} /><div className="flex-1 w-1 rounded" style={{ background: c }} /><div className="h-3 w-3 rounded-full border-[3px] bg-white" style={{ borderColor: c }} /></div>
            <div className="flex-1 min-w-0 text-xs">
              <div className="font-semibold text-slate-800">{l.board.name}</div>
              <div className="my-1.5 rounded-lg bg-slate-50 p-2">
                <div className="flex flex-wrap gap-1 items-center">
                  {l.routes.slice(0, 6).map((r) => <RouteChip key={r.key} name={r.short_name} service={r.service_type} className="!text-[10px]" />)}
                </div>
                <div className="text-slate-500 mt-1">towards {l.headsign} · {l.n_stops} stops · {fmtKm(l.distance_m)}</div>
                <div className="text-slate-500">Wait ~{Math.round(l.wait_s / 60)} min <span className="text-amber-600">(est. from frequency)</span> · ride {fmtMin(l.ride_s)} {l.time_source === 'gtfs' ? <span className="text-emerald-600">(timetable)</span> : <span className="text-amber-600">(estimated)</span>}</div>
                <div className="text-slate-500">Fare ₹{l.fare.amount} on {l.fare.route} <span className={l.fare.source === 'gtfs' ? 'text-emerald-600' : 'text-amber-600'}>({l.fare.source === 'gtfs' ? 'GTFS fare table' : 'estimated'})</span></div>
                {l.data_source !== 'gtfs' && <div className="mt-1"><Badge kind="derived" /></div>}
              </div>
              <div className="font-semibold text-slate-800">{l.alight.name}</div>
            </div>
          </li>)
      })}
    </ol>
  )
}
