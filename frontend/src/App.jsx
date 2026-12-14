import { Component, useEffect, useState } from 'react'
import { NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { BarChart3, Bus, Database, IndianRupee, LayoutDashboard, ListOrdered, MapPinned, Menu, Navigation, Radio, Star, X } from 'lucide-react'
import { api } from './api'
import Dashboard from './pages/Dashboard'
import Planner from './pages/Planner'
import Live from './pages/Live'
import Nearby from './pages/Nearby'
import Fare from './pages/Fare'
import RoutesPage from './pages/RoutesPage'
import Trips from './pages/Trips'
import Analytics from './pages/Analytics'

const NAV = [
  ['/', 'Dashboard', LayoutDashboard],
  ['/plan', 'Journey Planner', Navigation],
  ['/live', 'Live Tracking', Radio],
  ['/nearby', 'Nearby Stops', MapPinned],
  ['/fare', 'Fare Estimator', IndianRupee],
  ['/routes', 'Routes & Timetables', ListOrdered],
  ['/trips', 'My Trips', Star],
  ['/analytics', 'Analytics', BarChart3],
]

function Sidebar({ meta, onNav }) {
  return (
    <aside className="h-full w-64 bg-ink-900 text-slate-300 flex flex-col">
      <div className="px-5 pt-5 pb-4 flex items-center gap-3">
        <div className="h-10 w-10 rounded-xl bg-brand-600 grid place-items-center shadow-lg shadow-brand-900/40"><Bus className="text-white" size={22} /></div>
        <div>
          <div className="text-white font-bold text-lg leading-tight tracking-tight">MargMitra</div>
          <div className="text-[11px] text-slate-400">ಮಾರ್ಗಮಿತ್ರ · BMTC Bengaluru</div>
        </div>
      </div>
      <nav className="px-3 mt-2 space-y-0.5 flex-1 overflow-auto scroll-thin">
        {NAV.map(([to, label, Icon]) => (
          <NavLink key={to} to={to} end={to === '/'} onClick={onNav}
            className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${isActive ? 'bg-brand-600 text-white shadow' : 'hover:bg-ink-700 hover:text-white'}`}>
            <Icon size={18} />{label}
          </NavLink>
        ))}
      </nav>
      <div className="m-3 rounded-xl bg-ink-800 p-3 text-[11px] leading-relaxed">
        <div className="flex items-center gap-1.5 text-slate-200 font-semibold mb-1"><Database size={13} />Dataset</div>
        {meta ? (<>
          <div>BMTC GTFS · version {meta.feed_version}</div>
          <div>{meta.routes_total.toLocaleString()} routes · {meta.stops_total.toLocaleString()} stops</div>
          {!meta.stop_times_complete && <div className="text-amber-300 mt-1">stop_times partially recovered ({Math.round(100 * meta.trips_with_times / meta.trips_total)}% of trips timed)</div>}
          <div className="text-slate-500 mt-1">Source: {meta.feed_publisher} (bmtc-gtfs)</div>
        </>) : <div>Loading…</div>}
      </div>
    </aside>
  )
}

class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null } }
  static getDerivedStateFromError(error) { return { error } }
  componentDidUpdate(prev) { if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null }) }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="m-6 p-5 rounded-2xl bg-red-50 border border-red-200 text-sm text-red-800">
        <div className="font-bold text-base mb-1">Something went wrong on this page</div>
        <pre className="whitespace-pre-wrap text-xs bg-white/60 rounded-lg p-3 mt-2">{String(this.state.error?.message || this.state.error)}</pre>
        <p className="mt-3">Check that the backend is running (<code>python -m uvicorn app.main:app --port 8000</code> inside <code>backend</code>)
          and that <a className="underline" href="/api/meta" target="_blank">/api/meta</a> returns data.</p>
        <button className="btn-outline mt-3" onClick={() => window.location.reload()}>Reload</button>
      </div>)
  }
}

export default function App() {
  const [meta, setMeta] = useState(null)
  const [open, setOpen] = useState(false)
  const [err, setErr] = useState('')
  const loc = useLocation()
  useEffect(() => {
    api.meta().then((m) => (m && m.routes_total ? setMeta(m) : setErr('API returned no dataset info – was build_db run?')))
      .catch((e) => setErr(e.message))
  }, [])
  const full = ['/plan', '/live', '/nearby', '/routes'].includes(loc.pathname)
  return (
    <div className="h-full flex">
      <div className="hidden lg:block shrink-0"><Sidebar meta={meta} /></div>
      {open && (
        <div className="lg:hidden fixed inset-0 z-[2000] flex">
          <Sidebar meta={meta} onNav={() => setOpen(false)} />
          <button className="flex-1 bg-black/40" onClick={() => setOpen(false)}><X className="text-white m-4" /></button>
        </div>
      )}
      <main className="flex-1 min-w-0 flex flex-col">
        <div className="lg:hidden flex items-center gap-3 px-4 h-14 bg-ink-900 text-white">
          <button onClick={() => setOpen(true)}><Menu /></button><span className="font-bold">MargMitra</span>
        </div>
        {err && <div className="m-4 p-3 rounded-xl bg-red-50 text-red-700 text-sm"><b>Backend problem:</b> {err}<br />Start it from the <code>backend</code> folder: <code>python -m uvicorn app.main:app --port 8000</code> (after running <code>python -m ingest.build_db</code>).</div>}
        <div className={`flex-1 min-h-0 ${full ? '' : 'overflow-auto scroll-thin'}`}>
          <ErrorBoundary resetKey={loc.pathname}>
          <Routes>
            <Route path="/" element={<Dashboard meta={meta} />} />
            <Route path="/plan" element={<Planner />} />
            <Route path="/live" element={<Live />} />
            <Route path="/nearby" element={<Nearby />} />
            <Route path="/fare" element={<Fare />} />
            <Route path="/routes" element={<RoutesPage />} />
            <Route path="/trips" element={<Trips />} />
            <Route path="/analytics" element={<Analytics meta={meta} />} />
          </Routes>
          </ErrorBoundary>
        </div>
      </main>
    </div>
  )
}
