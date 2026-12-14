import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { IndianRupee, Navigation } from 'lucide-react'
import { api, encodeEp } from '../api'
import { Badge, Notice, PageHeader, PlaceSearch, RouteChip, RouteSearch } from '../components/ui'

const CLASSES = ['Ordinary', 'Express', 'Vajra (AC)', 'Vayu Vajra (Airport AC)']
const COLORS = ['#1d4fd8', '#0f9d58', '#7c3aed', '#d7263d']

export default function Fare() {
  const [tab, setTab] = useState('route')
  return (
    <div className="p-4 md:p-8 max-w-6xl mx-auto">
      <PageHeader title="Fare Estimator" subtitle="Ticket fares from the BMTC GTFS fare table, with clearly-labelled estimates where the table has no entry" />
      <div className="inline-flex rounded-xl bg-slate-100 p-1 mb-4">
        {[['route', 'By route & stops'], ['places', 'Between places'], ['distance', 'By distance']].map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`px-4 py-1.5 rounded-lg text-sm font-semibold ${tab === k ? 'bg-white shadow text-ink-900' : 'text-slate-500'}`}>{l}</button>))}
      </div>
      {tab === 'route' && <ByRoute />}
      {tab === 'places' && <ByPlaces />}
      {tab === 'distance' && <ByDistance />}
      <div className="mt-6"><Notice>Fares shown are for a single adult ticket as listed in the GTFS feed's fare table. Concessions, passes and fare
        revisions after the feed date are not reflected. Anything marked <Badge kind="estimated" /> is not an official fare.</Notice></div>
    </div>
  )
}

function FareResult({ r }) {
  if (!r) return null
  return (
    <div className="card p-5 mt-4 flex flex-wrap items-center gap-6">
      <div><div className="label">Fare</div><div className="text-4xl font-bold text-ink-900 flex items-center"><IndianRupee size={30} />{r.amount}</div></div>
      <div className="flex-1 min-w-[200px] text-sm text-slate-600 space-y-1">
        {r.route && <div className="flex items-center gap-2"><RouteChip name={r.route.short_name} service={r.route.service_type} /> {r.fare_class}</div>}
        {r.board && <div>{r.board.name} → {r.alight.name}{r.distance_km != null && ` · ${r.distance_km} km along route`}</div>}
        <div className="flex items-center gap-2"><Badge kind={r.source === 'gtfs' ? 'gtfs' : 'estimated'} label={r.source === 'gtfs' ? 'GTFS fare table' : 'Estimated'} /><span className="text-xs text-slate-500">{r.note}</span></div>
      </div>
    </div>
  )
}

function ByRoute() {
  const [route, setRoute] = useState(null)
  const [detail, setDetail] = useState(null)
  const [pi, setPi] = useState(0)
  const [b, setB] = useState('')
  const [a, setA] = useState('')
  const [res, setRes] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { if (route) api.route(route.key).then((d) => { setDetail(d); setPi(0); setB(''); setA(''); setRes(null) }) }, [route])
  const pats = detail?.patterns.filter((p) => p.stops.length > 1) || []
  const stops = pats[pi]?.stops || []
  useEffect(() => {
    setRes(null); setErr('')
    if (b !== '' && a !== '' && +a > +b) api.fareRoute({ route: route.key, board: stops[b].key, alight: stops[a].key }).then(setRes).catch((e) => setErr(e.message))
  }, [b, a, pi])
  return (
    <div className="card p-5">
      <div className="grid md:grid-cols-2 gap-4">
        <div><div className="label mb-1">Bus number</div><RouteSearch onPick={setRoute} /></div>
        {pats.length > 0 && <div><div className="label mb-1">Direction</div>
          <select className="input" value={pi} onChange={(e) => { setPi(+e.target.value); setB(''); setA('') }}>
            {pats.map((p, i) => <option key={i} value={i}>towards {p.headsign} ({p.stops.length} stops)</option>)}</select></div>}
      </div>
      {detail && pats.length === 0 && <div className="mt-3"><Notice kind="warn">This route has no stop list in the recovered data. Use “By distance” for an estimate.</Notice></div>}
      {pats.length > 0 && (
        <div className="grid md:grid-cols-2 gap-4 mt-4">
          <div><div className="label mb-1">Board at</div><select className="input" value={b} onChange={(e) => setB(e.target.value)}>
            <option value="">Select stop…</option>{stops.slice(0, -1).map((s, i) => <option key={i} value={i}>{i + 1}. {s.name}</option>)}</select></div>
          <div><div className="label mb-1">Get off at</div><select className="input" value={a} onChange={(e) => setA(e.target.value)} disabled={b === ''}>
            <option value="">Select stop…</option>{stops.map((s, i) => i > +b && <option key={i} value={i}>{i + 1}. {s.name}</option>)}</select></div>
        </div>)}
      {pats[pi]?.source === 'derived' && <p className="text-[11px] text-amber-700 mt-2">Stop order for this direction is derived from the fare table and route shape.</p>}
      {err && <div className="mt-3"><Notice kind="warn">{err}</Notice></div>}
      <FareResult r={res} />
    </div>
  )
}

function ByPlaces() {
  const nav = useNavigate()
  const [from, setFrom] = useState(null)
  const [to, setTo] = useState(null)
  const [res, setRes] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const go = async () => {
    setBusy(true); setErr('')
    try { setRes(await api.plan({ stops: from.stops, label: from.label }, { stops: to.stops, label: to.label }, false)) } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  return (
    <div className="card p-5">
      <div className="grid md:grid-cols-[1fr_1fr_auto] gap-2">
        <PlaceSearch value={from} onChange={setFrom} placeholder="From" />
        <PlaceSearch value={to} onChange={setTo} placeholder="To" icon="dest" />
        <button className="btn-primary" disabled={!from?.stops || !to?.stops || busy} onClick={go}>{busy ? 'Calculating…' : 'Get fares'}</button>
      </div>
      {err && <div className="mt-3"><Notice kind="warn">{err}</Notice></div>}
      {res && (
        <div className="mt-4 grid md:grid-cols-2 gap-3">
          {res.options.map((o, i) => (
            <div key={i} className="rounded-xl border border-slate-200 p-4">
              <div className="flex items-center justify-between"><span className="text-xs font-semibold text-brand-700">{o.tags.join(' · ')}</span>
                <span className="text-2xl font-bold text-ink-900">₹{o.fare.amount}</span></div>
              {o.legs.filter((l) => l.type === 'bus').map((l, j) => (
                <div key={j} className="flex items-center gap-2 text-xs text-slate-600 mt-2">
                  <RouteChip name={l.fare.route} className="!text-[10px]" /><span className="truncate flex-1">{l.board.name} → {l.alight.name}</span>
                  <span className="font-semibold">₹{l.fare.amount}</span><Badge kind={l.fare.source === 'gtfs' ? 'gtfs' : 'estimated'} label={l.fare.source === 'gtfs' ? 'GTFS' : 'Est.'} /></div>))}
            </div>))}
          <button className="btn-outline md:col-span-2" onClick={() => nav(`/plan?from=${encodeEp(from)}&to=${encodeEp(to)}`)}><Navigation size={15} />Open in Journey Planner</button>
        </div>)}
    </div>
  )
}

function ByDistance() {
  const [km, setKm] = useState(8)
  const [cls, setCls] = useState('Ordinary')
  const [res, setRes] = useState(null)
  const [curves, setCurves] = useState([])
  useEffect(() => { api.fareClasses().then(setCurves) }, [])
  useEffect(() => { const t = setTimeout(() => api.fareEstimate({ distance_km: km, service_class: cls }).then(setRes), 150); return () => clearTimeout(t) }, [km, cls])
  const data = useMemo(() => {
    const rows = {}
    curves.forEach((c) => c.points.forEach((p) => { if (p.km <= 40) { rows[p.km] = rows[p.km] || { km: p.km }; rows[p.km][c.service_class] = p.price } }))
    return Object.values(rows).sort((a, b) => a.km - b.km)
  }, [curves])
  return (
    <div className="grid lg:grid-cols-[360px_1fr] gap-4">
      <div className="card p-5">
        <div className="label mb-1">Bus type</div>
        <select className="input" value={cls} onChange={(e) => setCls(e.target.value)}>{CLASSES.map((c) => <option key={c}>{c}</option>)}</select>
        <div className="label mt-4 mb-1">Distance: {km} km</div>
        <input type="range" min="1" max="40" value={km} onChange={(e) => setKm(+e.target.value)} className="w-full accent-brand-600" />
        {res && <div className="mt-5"><div className="text-4xl font-bold text-ink-900">≈ ₹{res.amount}</div>
          <div className="mt-2 flex items-center gap-2"><Badge kind="estimated" /><span className="text-xs text-slate-500">{res.note}</span></div></div>}
      </div>
      <div className="card p-5">
        <div className="font-semibold text-sm text-ink-900 mb-1">Median GTFS fare vs. on-route distance</div>
        <p className="text-xs text-slate-500 mb-3">Fitted from real fare_rules.txt stop pairs, measured along each route's path.</p>
        <div className="h-72"><ResponsiveContainer>
          <LineChart data={data} margin={{ left: -10, right: 10 }}>
            <CartesianGrid stroke="#eef2f7" />
            <XAxis dataKey="km" tick={{ fontSize: 11 }} label={{ value: 'km', position: 'insideBottomRight', offset: -2, fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `₹${v}`} />
            <Tooltip formatter={(v) => `₹${v}`} labelFormatter={(l) => `${l} km`} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            {CLASSES.map((c, i) => <Line key={c} type="stepAfter" dataKey={c} stroke={COLORS[i]} strokeWidth={2} dot={false} connectNulls />)}
          </LineChart></ResponsiveContainer></div>
      </div>
    </div>
  )
}
