import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CircleMarker, Polyline, Tooltip } from 'react-leaflet'
import { ArrowLeft, Clock, ListOrdered, Radio, Search, Star } from 'lucide-react'
import { api } from '../api'
import { BaseMap, FitBounds } from '../components/MapKit'
import { Badge, Empty, Notice, RouteChip, Spinner } from '../components/ui'

const FILTERS = ['', 'Ordinary', 'Express', 'Vajra (AC)', 'Vayu Vajra (Airport AC)']

export default function RoutesPage() {
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState('')
  const [svc, setSvc] = useState('')
  const [list, setList] = useState(null)
  const [limit, setLimit] = useState(80)
  const key = params.get('route')
  useEffect(() => {
    const t = setTimeout(() => api.routes({ q, service: svc, limit }).then(setList), 150)
    return () => clearTimeout(t)
  }, [q, svc, limit])
  return (
    <div className="h-full flex flex-col md:flex-row">
      <div className={`md:w-[400px] shrink-0 bg-white border-r border-slate-200 flex-col min-h-0 ${key ? 'hidden md:flex' : 'flex'}`}>
        <div className="p-4 border-b border-slate-100 space-y-3">
          <h1 className="text-lg font-bold text-ink-900 flex items-center gap-2"><ListOrdered size={18} className="text-brand-600" />Routes & Timetables</h1>
          <div className="relative"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input className="input pl-9" placeholder="Bus number or place, e.g. 500-D, Hebbal" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <div className="flex flex-wrap gap-1">
            {FILTERS.map((f) => <button key={f} onClick={() => setSvc(f)} className={`chip !font-semibold ${svc === f ? 'bg-ink-900 text-white' : 'bg-slate-100 text-slate-600'}`}>{f || 'All'}</button>)}
          </div>
          {list && <div className="text-[11px] text-slate-500">{list.total.toLocaleString()} routes</div>}
        </div>
        <div className="flex-1 overflow-auto scroll-thin">
          {!list ? <Spinner /> : list.items.map((r) => (
            <button key={r.key} onClick={() => setParams({ route: r.key })}
              className={`w-full text-left px-4 py-2.5 border-b border-slate-50 hover:bg-slate-50 flex items-center gap-3 ${String(r.key) === key ? 'bg-brand-50' : ''}`}>
              <RouteChip name={r.short_name} service={r.service_type} className="min-w-[56px] justify-center" />
              <div className="min-w-0 flex-1"><div className="text-xs text-slate-700 truncate">{r.long_name}</div>
                <div className="text-[10px] text-slate-400">{r.service_type} · {r.n_trips} trips/day</div></div>
              {r.favourite && <Star size={13} className="text-amber-400 fill-amber-400" />}
            </button>))}
          {list && list.total > list.items.length && <button className="btn-ghost w-full my-2" onClick={() => setLimit(limit + 120)}>Show more</button>}
        </div>
      </div>
      <div className="flex-1 min-w-0 min-h-0">{key ? <RouteDetail key={key} rkey={key} onBack={() => setParams({})} /> :
        <div className="h-full grid place-items-center"><Empty icon={ListOrdered} title="Select a route">Pick any BMTC bus number to see its stops, path and timetable.</Empty></div>}</div>
    </div>
  )
}

function RouteDetail({ rkey, onBack }) {
  const nav = useNavigate()
  const [d, setD] = useState(null)
  const [pi, setPi] = useState(0)
  const [tt, setTt] = useState(null)
  const [stopSel, setStopSel] = useState(null)
  const [tab, setTab] = useState('stops')
  useEffect(() => { api.route(rkey).then((x) => { setD(x); setPi(0) }) }, [rkey])
  const p = d?.patterns[pi]
  useEffect(() => { if (p) api.timetable(rkey, { pattern: p.key, stop: stopSel ?? undefined }).then(setTt) }, [p?.key, stopSel])
  if (!d) return <Spinner />
  const r = d.route
  const toggleFav = async () => {
    r.favourite ? await api.removeFavourite(r.key) : await api.addFavourite(r.key)
    setD({ ...d, route: { ...r, favourite: !r.favourite } })
  }
  return (
    <div className="h-full flex flex-col xl:flex-row min-h-0">
      <div className="xl:w-[440px] shrink-0 flex flex-col min-h-0 border-r border-slate-200 bg-white max-h-[60vh] xl:max-h-none">
        <div className="p-4 border-b border-slate-100">
          <button onClick={onBack} className="md:hidden text-xs text-slate-500 flex items-center gap-1 mb-2"><ArrowLeft size={13} />All routes</button>
          <div className="flex items-start gap-3">
            <RouteChip name={r.short_name} service={r.service_type} className="!text-base !px-3 !py-1" />
            <div className="flex-1 min-w-0"><div className="font-semibold text-slate-800 leading-snug">{r.origin}{r.destination && <> ⇄ {r.destination}</>}</div>
              <div className="text-xs text-slate-500">{r.service_type}{r.mobile_ticketing && ' · Mobile ticketing'} · {r.n_trips} trips/day</div></div>
            <button onClick={toggleFav} title="Favourite"><Star size={20} className={r.favourite ? 'text-amber-400 fill-amber-400' : 'text-slate-300'} /></button>
          </div>
          <div className="mt-2 flex items-center gap-2"><Badge kind={r.source} /><span className="text-[11px] text-slate-500">{r.source_note}</span></div>
          <div className="flex gap-1 mt-3 flex-wrap">
            {d.patterns.map((pt, i) => <button key={i} onClick={() => { setPi(i); setStopSel(null) }}
              className={`chip !font-semibold !py-1 ${pi === i ? 'bg-ink-900 text-white' : 'bg-slate-100 text-slate-600'}`}>→ {pt.headsign}</button>)}
          </div>
          <div className="flex gap-3 mt-3 border-b border-slate-100 -mb-4">
            {['stops', 'timetable'].map((t) => <button key={t} onClick={() => setTab(t)} className={`pb-2 text-sm font-semibold capitalize ${tab === t ? 'text-brand-700 border-b-2 border-brand-600' : 'text-slate-500'}`}>{t}</button>)}
            <button onClick={() => nav(`/live?route=${r.key}`)} className="pb-2 text-sm font-semibold text-violet-600 ml-auto flex items-center gap-1"><Radio size={14} />Track</button>
          </div>
        </div>
        <div className="flex-1 overflow-auto scroll-thin p-4">
          {tab === 'stops' && p && (p.stops.length === 0 ? <Notice kind="warn">{p.source_note}</Notice> : (
            <>
              <div className="text-xs text-slate-500 mb-2">{p.stops.length} stops · {p.length_km} km{p.duration_min && ` · ~${p.duration_min} min scheduled`}</div>
              <ol className="relative border-l-2 border-brand-200 ml-2">
                {p.stops.map((s, i) => (
                  <li key={i} className="ml-4 py-1.5 flex items-center gap-2 cursor-pointer group" onClick={() => { setStopSel(s.key); setTab('timetable') }}>
                    <span className={`absolute -left-[7px] h-3 w-3 rounded-full border-2 bg-white ${i === 0 || i === p.stops.length - 1 ? 'border-ink-900' : 'border-brand-500'}`} />
                    <span className="text-xs text-slate-800 flex-1 group-hover:text-brand-700">{s.name}</span>
                    <span className="text-[10px] text-slate-400 tabular-nums">{s.dist_km} km{s.offset_min != null && ` · +${s.offset_min}m`}</span>
                  </li>))}
              </ol>
              <p className="text-[10px] text-slate-400 mt-2">Click a stop to see its timetable.</p>
            </>))}
          {tab === 'timetable' && (!tt ? <Spinner /> : tt.timetables.map((t, i) => (
            <div key={i}>
              <div className="text-xs text-slate-600 mb-2 flex items-center gap-1.5"><Clock size={13} />Times at <b>{t.at_stop || 'first stop'}</b>
                {stopSel != null && <button className="text-brand-600 ml-1" onClick={() => setStopSel(null)}>(reset)</button>}</div>
              {t.services.map((s, j) => (
                <div key={j} className="mb-4">
                  <div className="flex items-center gap-2 mb-1.5"><span className="font-semibold text-sm text-ink-900">{s.days}</span>
                    <span className="text-[11px] text-slate-500">{s.trips} trips{s.first && ` · ${s.first}–${s.last}`}{s.avg_headway_min && ` · every ~${s.avg_headway_min} min`}</span>
                    {s.times && <Badge kind="scheduled" />}</div>
                  {s.times ? <div className="flex flex-wrap gap-1">{s.times.map((x, k) => <span key={k} className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] tabular-nums text-slate-700">{x}</span>)}</div>
                    : <Notice kind="warn">{s.note}</Notice>}
                </div>))}
            </div>)))}
        </div>
      </div>
      <div className="flex-1 min-h-[40vh]">
        <BaseMap>
          {p && <FitBounds points={p.geometry.length ? p.geometry : p.stops.map((s) => [s.lat, s.lon])} deps={[p?.key]} />}
          {d.patterns.map((pt, i) => i !== pi && <Polyline key={i} positions={pt.geometry} pathOptions={{ color: '#94a3b8', weight: 3, opacity: 0.5 }} />)}
          {p && <Polyline positions={p.geometry} pathOptions={{ color: '#1d4fd8', weight: 5 }} />}
          {p && p.stops.map((s, i) => (
            <CircleMarker key={i} center={[s.lat, s.lon]} radius={stopSel === s.key ? 8 : i === 0 || i === p.stops.length - 1 ? 6 : 4}
              eventHandlers={{ click: () => { setStopSel(s.key); setTab('timetable') } }}
              pathOptions={{ color: '#1d4fd8', weight: 2, fillColor: stopSel === s.key ? '#d7263d' : '#fff', fillOpacity: 1 }}>
              <Tooltip>{i + 1}. {s.name}</Tooltip></CircleMarker>))}
        </BaseMap>
      </div>
    </div>
  )
}
