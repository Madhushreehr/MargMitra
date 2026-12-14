import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, ArrowUpDown, Bus, Clock, MapPin, Navigation, Radio, Route as RouteIcon, Star } from 'lucide-react'
import { ago, api, encodeEp } from '../api'
import { Badge, Empty, Notice, PlaceSearch, RouteChip, RouteSearch, Stat } from '../components/ui'

export default function Dashboard({ meta }) {
  const nav = useNavigate()
  const [from, setFrom] = useState(null)
  const [to, setTo] = useState(null)
  const [recent, setRecent] = useState([])
  const [favs, setFavs] = useState([])
  const [stats, setStats] = useState(null)
  useEffect(() => {
    api.journeys({ limit: 6 }).then((x) => Array.isArray(x) && setRecent(x)).catch(() => {})
    api.favourites().then((x) => Array.isArray(x) && setFavs(x)).catch(() => {})
    api.stats().then((x) => x && x.totals && setStats(x)).catch(() => {})
  }, [])
  const go = () => from && to && nav(`/plan?from=${encodeEp(from)}&to=${encodeEp(to)}`)
  const hour = new Date().getHours()
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'

  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto">
      <div className="rounded-3xl bg-gradient-to-br from-brand-700 via-brand-600 to-sky-500 text-white p-6 md:p-8 shadow-card relative overflow-hidden">
        <div className="absolute -right-10 -top-10 h-56 w-56 rounded-full bg-white/10" />
        <div className="absolute right-24 -bottom-16 h-40 w-40 rounded-full bg-white/10" />
        <div className="relative">
          <div className="text-sm text-white/80">{greet} · ನಮಸ್ಕಾರ</div>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight mt-1">Where are you headed in Bengaluru?</h1>
          <div className="mt-5 grid md:grid-cols-[1fr_auto_1fr_auto] gap-2 items-center text-slate-800">
            <PlaceSearch value={from} onChange={setFrom} placeholder="From – stop or area" allowLocation />
            <button className="hidden md:grid place-items-center h-9 w-9 rounded-full bg-white/20 text-white hover:bg-white/30"
              onClick={() => { setFrom(to); setTo(from) }} title="Swap"><ArrowUpDown size={16} className="rotate-90" /></button>
            <PlaceSearch value={to} onChange={setTo} placeholder="To – stop or area" icon="dest" />
            <button className="btn bg-white text-brand-700 hover:bg-brand-50 h-[42px]" disabled={!from || !to} onClick={go}>
              <Navigation size={16} />Find buses</button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-5">
        <Stat icon={RouteIcon} label="BMTC routes" value={meta ? meta.routes_total.toLocaleString() : '–'} sub={stats && `${stats.totals.route_numbers.toLocaleString()} bus numbers`} />
        <Stat icon={MapPin} tone="green" label="Bus stops" value={meta ? meta.stops_total.toLocaleString() : '–'} sub={meta && `${meta.stops_served.toLocaleString()} served in network`} />
        <Stat icon={Bus} tone="violet" label="Scheduled trips / day" value={meta ? meta.trips_total.toLocaleString() : '–'} sub="from trips.txt" />
        <Stat icon={Clock} tone="amber" label="Trips with timetable" value={meta ? meta.trips_with_times.toLocaleString() : '–'}
          sub={meta && (meta.stop_times_complete ? 'complete' : 'recovered stop_times')} />
      </div>

      <div className="grid lg:grid-cols-3 gap-4 mt-5">
        <div className="card p-5 lg:col-span-2">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold text-ink-900 flex items-center gap-2"><Clock size={17} className="text-brand-600" />Recent journeys</h2>
            <Link to="/trips" className="text-xs font-semibold text-brand-600 hover:underline">View all</Link>
          </div>
          {recent.length === 0 ? <Empty icon={Navigation} title="No journeys yet">Plan a trip and it will show up here.</Empty> : (
            <div className="divide-y divide-slate-100">
              {recent.map((j) => (
                <button key={j.id} onClick={() => nav(`/plan?from=${encodeEp({ ...j.from_ep, label: j.from_label })}&to=${encodeEp({ ...j.to_ep, label: j.to_label })}`)}
                  className="w-full flex items-center gap-3 py-3 text-left hover:bg-slate-50 rounded-xl px-2 -mx-2">
                  <div className="h-9 w-9 rounded-xl bg-brand-50 text-brand-600 grid place-items-center shrink-0"><Navigation size={16} /></div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-800 truncate">{j.from_label} <ArrowRight size={12} className="inline mx-1 text-slate-400" /> {j.to_label}</div>
                    <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5 mt-0.5">
                      {(j.summary.buses || []).map((b, i) => <RouteChip key={i} name={b} className="!text-[10px] !py-0" />)}
                      {j.summary.duration_min && <span>~{j.summary.duration_min} min</span>}
                      {j.summary.fare != null && <span>· ₹{j.summary.fare} <span className="text-amber-600">(est.)</span></span>}
                    </div>
                  </div>
                  {j.saved && <Star size={14} className="text-amber-400 fill-amber-400" />}
                  <span className="text-[11px] text-slate-400 shrink-0">{ago(j.created_at)}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="card p-5">
          <h2 className="font-semibold text-ink-900 flex items-center gap-2 mb-3"><Star size={17} className="text-amber-500" />Favourite routes</h2>
          <RouteSearch onPick={(r) => nav(`/routes?route=${r.key}`)} placeholder="Find a bus number…" />
          <div className="mt-3 space-y-1">
            {favs.length === 0 ? <p className="text-xs text-slate-500 py-3">Star a route in Routes & Timetables to pin it here.</p> :
              favs.map((r) => (
                <Link key={r.key} to={`/routes?route=${r.key}`} className="flex items-center gap-2 rounded-xl px-2 py-2 hover:bg-slate-50">
                  <RouteChip name={r.short_name} service={r.service_type} />
                  <span className="text-xs text-slate-600 truncate flex-1">{r.long_name}</span>
                  <span role="button" title="Track (simulated)" className="text-violet-600 p-1"
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); nav(`/live?route=${r.key}`) }}><Radio size={14} /></span>
                </Link>
              ))}
          </div>
        </div>
      </div>

      <div className="grid md:grid-cols-3 gap-4 mt-4">
        <QuickLink to="/live" icon={Radio} title="Track buses" text="Timetable-based simulation of buses on the map" badge="simulated" />
        <QuickLink to="/nearby" icon={MapPin} title="Stops near me" text="Find BMTC stops within walking distance" />
        <QuickLink to="/analytics" icon={RouteIcon} title="BFS vs Dijkstra" text="Compare path-finding results and performance" />
      </div>

      {stats && (
        <div className="card p-5 mt-4">
          <h2 className="font-semibold text-ink-900 mb-3">Busiest hubs (by number of routes)</h2>
          <div className="flex flex-wrap gap-2">
            {stats.top_stops.map((s) => (
              <button key={s.key} onClick={() => setTo({ label: s.name, stops: [s.key] })}
                className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs hover:border-brand-300 hover:bg-brand-50">
                <span className="font-medium text-slate-700">{s.name}</span> <span className="text-slate-400">· {s.routes} routes</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {meta && !meta.stop_times_complete && (
        <div className="mt-4"><Notice kind="warn">
          The uploaded <code>stop_times.txt</code> was only partly recoverable (one ZIP part was corrupted). Routes marked <Badge kind="derived" /> use stop
          lists rebuilt from the GTFS fare table and route shapes; their timetables are unavailable. Re-import a complete <code>bus.zip</code> to restore full coverage.
        </Notice></div>
      )}
    </div>
  )
}

function QuickLink({ to, icon: Icon, title, text, badge }) {
  return (
    <Link to={to} className="card p-4 flex items-start gap-3 hover:border-brand-200 transition">
      <div className="h-10 w-10 rounded-xl bg-slate-100 text-ink-800 grid place-items-center"><Icon size={18} /></div>
      <div className="flex-1"><div className="font-semibold text-sm text-ink-900 flex items-center gap-2">{title}{badge && <Badge kind={badge} />}</div>
        <div className="text-xs text-slate-500 mt-0.5">{text}</div></div>
      <ArrowRight size={16} className="text-slate-300 mt-1" />
    </Link>
  )
}
