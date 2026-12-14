import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Info, LocateFixed, Loader2, MapPin, Radio, Search, X } from 'lucide-react'
import { api } from '../api'

export function PageHeader({ title, subtitle, children }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
      <div>
        <h1 className="text-2xl font-bold text-ink-900 tracking-tight">{title}</h1>
        {subtitle && <p className="text-sm text-slate-500 mt-0.5">{subtitle}</p>}
      </div>
      <div className="flex items-center gap-2">{children}</div>
    </div>
  )
}

const BADGES = {
  gtfs: ['GTFS data', 'bg-emerald-50 text-emerald-700 ring-emerald-200', 'Taken directly from the BMTC GTFS feed'],
  partial: ['Partly derived', 'bg-amber-50 text-amber-700 ring-amber-200', 'Some directions use GTFS stop_times, others are derived from fare_rules + shapes'],
  derived: ['Derived stops', 'bg-amber-50 text-amber-700 ring-amber-200', 'Stop list derived from GTFS fare_rules stops ordered along the real route shape'],
  shape: ['Path only', 'bg-slate-100 text-slate-600 ring-slate-200', 'Only the route path is available in the recovered data'],
  estimated: ['Estimated', 'bg-amber-50 text-amber-700 ring-amber-200', 'Estimated value – not an official figure'],
  simulated: ['Simulated', 'bg-violet-50 text-violet-700 ring-violet-200', 'Computed from the timetable – not live GPS'],
  scheduled: ['Scheduled', 'bg-sky-50 text-sky-700 ring-sky-200', 'From the GTFS timetable'],
}
export function Badge({ kind, label }) {
  const [text, cls, tip] = BADGES[kind] || [kind, 'bg-slate-100 text-slate-600 ring-slate-200', '']
  return <span title={tip} className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ring-1 ${cls}`}>{label || text}</span>
}

export function RouteChip({ name, className = '', service }) {
  const ac = service && /vajra/i.test(service)
  return <span className={`route-chip ${ac ? '!bg-sky-600' : ''} ${className}`}>{name}</span>
}

export function Notice({ kind = 'info', children }) {
  const styles = {
    info: ['bg-sky-50 text-sky-900 border-sky-100', Info],
    warn: ['bg-amber-50 text-amber-900 border-amber-200', AlertTriangle],
    sim: ['bg-violet-50 text-violet-900 border-violet-200', Radio],
  }[kind]
  const Icon = styles[1]
  return (
    <div className={`flex gap-2.5 rounded-xl border px-3 py-2.5 text-xs leading-relaxed ${styles[0]}`}>
      <Icon size={16} className="shrink-0 mt-0.5" /><div>{children}</div>
    </div>
  )
}

export function Spinner({ label }) {
  return <div className="flex items-center gap-2 text-sm text-slate-500 p-4"><Loader2 className="animate-spin" size={16} />{label || 'Loading…'}</div>
}

export function Empty({ icon: Icon, title, children }) {
  return (
    <div className="text-center py-10 px-4 text-slate-500">
      {Icon && <Icon className="mx-auto mb-2 text-slate-300" size={32} />}
      <div className="font-semibold text-slate-700">{title}</div>
      <div className="text-sm mt-1">{children}</div>
    </div>
  )
}

export function Stat({ label, value, sub, icon: Icon, tone = 'brand' }) {
  const tones = { brand: 'bg-brand-50 text-brand-600', green: 'bg-emerald-50 text-emerald-600', amber: 'bg-amber-50 text-amber-600', violet: 'bg-violet-50 text-violet-600' }
  return (
    <div className="card p-4 flex items-center gap-3">
      {Icon && <div className={`h-10 w-10 rounded-xl grid place-items-center ${tones[tone]}`}><Icon size={20} /></div>}
      <div className="min-w-0">
        <div className="text-xl font-bold text-ink-900 leading-tight">{value}</div>
        <div className="text-xs text-slate-500">{label}</div>
        {sub && <div className="text-[11px] text-slate-400">{sub}</div>}
      </div>
    </div>
  )
}

/** Search box for places (stops grouped by name). value = {label, stops} | {label, lat, lon} */
export function PlaceSearch({ value, onChange, placeholder, icon = 'origin', allowLocation }) {
  const [q, setQ] = useState(value?.label || '')
  const [res, setRes] = useState([])
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [locErr, setLocErr] = useState('')
  const box = useRef()
  useEffect(() => { setQ(value?.label || '') }, [value?.label])
  useEffect(() => {
    if (!open || q.trim().length < 2 || q === value?.label) { setRes([]); return }
    const t = setTimeout(() => api.places(q).then(setRes).catch(() => setRes([])), 180)
    return () => clearTimeout(t)
  }, [q, open])
  useEffect(() => {
    const h = (e) => box.current && !box.current.contains(e.target) && setOpen(false)
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h)
  }, [])
  const locate = () => {
    setLocErr(''); setBusy(true)
    navigator.geolocation?.getCurrentPosition(
      (p) => { setBusy(false); onChange({ label: 'Current location', lat: p.coords.latitude, lon: p.coords.longitude }) },
      () => { setBusy(false); setLocErr('Location unavailable – allow location access or search a stop') },
      { enableHighAccuracy: true, timeout: 8000 })
  }
  const dot = icon === 'origin' ? 'bg-emerald-500' : 'bg-bmtc-red'
  return (
    <div ref={box} className="relative">
      <div className="relative">
        <span className={`absolute left-3 top-1/2 -translate-y-1/2 h-2.5 w-2.5 rounded-full ring-4 ring-white ${dot}`} />
        <input className="input pl-8 pr-16" placeholder={placeholder} value={q}
          onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true) }} />
        <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex">
          {q && <button className="p-1.5 text-slate-400 hover:text-slate-600" onClick={() => { setQ(''); onChange(null) }} title="Clear"><X size={15} /></button>}
          {allowLocation && <button className="p-1.5 text-brand-600 hover:text-brand-700" onClick={locate} title="Use my location">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <LocateFixed size={15} />}</button>}
        </div>
      </div>
      {locErr && <div className="text-[11px] text-bmtc-red mt-1">{locErr}</div>}
      {open && res.length > 0 && (
        <div className="absolute z-[1000] mt-1 w-full card max-h-72 overflow-auto scroll-thin py-1">
          {res.map((p, i) => (
            <button key={i} className="w-full text-left px-3 py-2 hover:bg-slate-50 flex items-start gap-2"
              onClick={() => { onChange({ label: p.name, stops: p.stops, lat: p.lat, lon: p.lon }); setQ(p.name); setOpen(false) }}>
              <MapPin size={15} className="text-slate-400 mt-0.5 shrink-0" />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-slate-800 truncate">{p.name}</span>
                <span className="block text-[11px] text-slate-500 truncate">
                  {p.name_kn && <span className="mr-1">{p.name_kn} ·</span>}{p.n_routes} routes{p.stops.length > 1 && ` · ${p.stops.length} bays`}{p.hint && ` · ${p.hint}`}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** Search for a BMTC route by its bus number */
export function RouteSearch({ onPick, placeholder = 'Search bus number, e.g. 500-D, KIA-9' }) {
  const [q, setQ] = useState('')
  const [res, setRes] = useState([])
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!q.trim()) { setRes([]); return }
    const t = setTimeout(() => api.routes({ q, limit: 12 }).then((j) => setRes(j.items)), 160)
    return () => clearTimeout(t)
  }, [q])
  return (
    <div className="relative">
      <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
      <input className="input pl-9" placeholder={placeholder} value={q} onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)} onChange={(e) => { setQ(e.target.value); setOpen(true) }} />
      {open && res.length > 0 && (
        <div className="absolute z-[1000] mt-1 w-full card max-h-72 overflow-auto scroll-thin py-1">
          {res.map((r) => (
            <button key={r.key} className="w-full text-left px-3 py-2 hover:bg-slate-50 flex items-center gap-2"
              onMouseDown={() => { onPick(r); setQ(r.short_name); setOpen(false) }}>
              <RouteChip name={r.short_name} service={r.service_type} />
              <span className="text-xs text-slate-600 truncate">{r.long_name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
