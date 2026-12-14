import { useEffect, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Cpu, Database, FlaskConical, GitCompare } from 'lucide-react'
import { ago, api } from '../api'
import { Badge, Notice, PageHeader, PlaceSearch, RouteChip, Spinner } from '../components/ui'

// validated categorical palette (fixed order: one hue per algorithm, never re-ordered)
const ALGO = {
  'BFS': { color: '#1d4fd8', label: 'BFS (min stops)' },
  'Dijkstra|fastest time': { color: '#0f9d58', label: 'Dijkstra (time)' },
  'Dijkstra|shortest distance': { color: '#7c3aed', label: 'Dijkstra (distance)' },
  'Round-based BFS': { color: '#d7263d', label: 'Round-BFS (fewest buses)' },
}
const algoKey = (m) => (m.algorithm === 'Dijkstra' ? `Dijkstra|${m.objective}` : m.algorithm)
const BM = [['bfs', 'BFS'], ['dijkstra_time', 'Dijkstra|fastest time'], ['dijkstra_dist', 'Dijkstra|shortest distance']]
const tip = { contentStyle: { borderRadius: 10, fontSize: 12, border: '1px solid #e2e8f0' }, cursor: { fill: '#f1f5f9' } }

function MetricBars({ title, data, unit = '' }) {
  return (
    <div className="rounded-xl border border-slate-100 p-3">
      <div className="text-xs font-semibold text-slate-700 mb-1">{title}</div>
      <div className="h-36"><ResponsiveContainer>
        <BarChart data={data} margin={{ top: 4, right: 4, left: -18, bottom: 0 }} barCategoryGap="25%">
          <CartesianGrid vertical={false} stroke="#eef2f7" />
          <XAxis dataKey="short" tick={{ fontSize: 10 }} interval={0} tickLine={false} axisLine={{ stroke: '#e2e8f0' }} />
          <YAxis tick={{ fontSize: 10 }} tickLine={false} axisLine={false} tickFormatter={(v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : v)} />
          <Tooltip {...tip} formatter={(v) => [`${Number(v).toLocaleString()}${unit}`, title]} labelFormatter={(l, p) => p?.[0]?.payload?.name || l} />
          <Bar dataKey="value" radius={[4, 4, 0, 0]}>{data.map((d, i) => <Cell key={i} fill={d.color} />)}</Bar>
        </BarChart></ResponsiveContainer></div>
    </div>
  )
}

const shortName = (k) => ({ 'BFS': 'BFS', 'Dijkstra|fastest time': 'Dij·time', 'Dijkstra|shortest distance': 'Dij·dist', 'Round-based BFS': 'Round-BFS' }[k])

export default function Analytics({ meta }) {
  const [from, setFrom] = useState(null)
  const [to, setTo] = useState(null)
  const [cmp, setCmp] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [n, setN] = useState(12)
  const [bm, setBm] = useState(null)
  const [bmBusy, setBmBusy] = useState(false)
  const [hist, setHist] = useState([])
  const [stats, setStats] = useState(null)
  useEffect(() => { api.stats().then(setStats); api.analyticsHistory().then(setHist) }, [])

  const compare = async () => {
    setBusy(true); setErr('')
    try { setCmp(await api.compare({ stops: from.stops, label: from.label }, { stops: to.stops, label: to.label })); api.analyticsHistory().then(setHist) }
    catch (e) { setErr(e.message) }
    setBusy(false)
  }
  const bench = async () => { setBmBusy(true); setBm(await api.benchmark(n, Math.floor(Math.random() * 1000))); setBmBusy(false); api.analyticsHistory().then(setHist) }

  const cmpData = (f) => cmp ? cmp.metrics.filter((m) => m[f] != null && !m.error && ALGO[algoKey(m)]).map((m) => ({ name: ALGO[algoKey(m)].label, short: shortName(algoKey(m)), value: m[f], color: ALGO[algoKey(m)].color })) : []
  const bmData = (f) => bm ? BM.map(([k, a]) => ({ name: ALGO[a].label, short: shortName(a), value: bm.summary[k][f], color: ALGO[a].color })) : []
  const srcPie = stats ? Object.entries(stats.routes_by_source).map(([k, v]) => ({ name: { gtfs: 'GTFS stop_times', partial: 'Partly derived', derived: 'Derived stops', shape: 'Path only' }[k], value: v, k })) : []
  const pieColor = { gtfs: '#0f9d58', partial: '#1d4fd8', derived: '#f2a600', shape: '#94a3b8' }

  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto space-y-5">
      <PageHeader title="Analytics" subtitle="Compare BFS and Dijkstra on the real BMTC network: route quality and algorithm performance" />

      <div className="card p-5">
        <div className="flex items-center gap-2 font-semibold text-ink-900 mb-1"><GitCompare size={17} className="text-brand-600" />Compare algorithms on one journey</div>
        <p className="text-xs text-slate-500 mb-3">BFS minimises the number of stops (unweighted). Dijkstra minimises a weighted cost (time incl. estimated waits, or distance). The round-based BFS minimises the number of buses.</p>
        <div className="grid md:grid-cols-[1fr_1fr_auto] gap-2">
          <PlaceSearch value={from} onChange={setFrom} placeholder="From" />
          <PlaceSearch value={to} onChange={setTo} placeholder="To" icon="dest" />
          <button className="btn-primary" disabled={!from?.stops || !to?.stops || busy} onClick={compare}>{busy ? 'Running…' : 'Run comparison'}</button>
        </div>
        {err && <div className="mt-3"><Notice kind="warn">{err}</Notice></div>}
        {busy && <Spinner />}
        {cmp && !busy && (<>
          <div className="text-sm text-slate-600 mt-4 mb-2"><b>{cmp.origin}</b> → <b>{cmp.destination}</b></div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <MetricBars title="Runtime (ms)" data={cmpData('runtime_ms')} unit=" ms" />
            <MetricBars title="Nodes visited" data={cmpData('nodes_visited')} />
            <MetricBars title="Stops on route" data={cmpData('stops')} />
            <MetricBars title="Distance (km)" data={cmpData('distance_km')} unit=" km" />
            <MetricBars title="Est. travel time (min)" data={cmpData('duration_min')} unit=" min" />
          </div>
          <div className="overflow-auto mt-4"><table className="w-full text-xs">
            <thead><tr className="text-left text-slate-500 border-b"><th className="py-2 pr-3">Algorithm</th><th>Objective</th><th className="text-right">Runtime</th><th className="text-right">Nodes</th><th className="text-right">Edges</th><th className="text-right">Stops</th><th className="text-right">Buses</th><th className="text-right">Distance</th><th className="text-right">Est. time</th></tr></thead>
            <tbody>{cmp.metrics.map((m, i) => (
              <tr key={i} className="border-b border-slate-50">
                <td className="py-2 pr-3 font-semibold"><span className="inline-block h-2.5 w-2.5 rounded-sm mr-2" style={{ background: ALGO[algoKey(m)]?.color || '#94a3b8' }} />{m.algorithm}{m.error && <span className="block text-[10px] text-red-600 font-normal">{m.error}</span>}</td>
                <td>{m.objective}</td><td className="text-right tabular-nums">{m.runtime_ms} ms</td><td className="text-right tabular-nums">{m.nodes_visited.toLocaleString()}</td>
                <td className="text-right tabular-nums">{m.edges_examined.toLocaleString()}</td><td className="text-right">{m.stops ?? '–'}</td><td className="text-right">{m.transfers != null ? m.transfers + 1 : '–'}</td>
                <td className="text-right">{m.distance_km != null ? `${m.distance_km} km` : '–'}</td><td className="text-right">{m.duration_min != null ? `${m.duration_min} min` : '–'}</td></tr>))}</tbody>
          </table></div>
          <div className="mt-3 flex flex-wrap gap-3">{cmp.options.map((o, i) => (
            <div key={i} className="rounded-xl bg-slate-50 px-3 py-2 text-xs"><div className="font-semibold text-slate-700 mb-1">{o.tags.join(' = ')}</div>
              <div className="flex gap-1 flex-wrap">{o.buses.map((b, j) => <RouteChip key={j} name={b} className="!text-[10px]" />)}</div></div>))}</div>
          <p className="text-[11px] text-slate-400 mt-2">Identical results from different algorithms are merged (e.g. “Fastest = Fewest changes”). Times include estimated waits.</p>
        </>)}
      </div>

      <div className="card p-5">
        <div className="flex flex-wrap items-center gap-3 mb-1">
          <div className="flex items-center gap-2 font-semibold text-ink-900"><FlaskConical size={17} className="text-violet-600" />Benchmark on random stop pairs</div>
          <div className="ml-auto flex items-center gap-2 text-xs">Pairs <input type="number" min="3" max="40" value={n} onChange={(e) => setN(+e.target.value)} className="input !w-20 !py-1" />
            <button className="btn-primary" onClick={bench} disabled={bmBusy}><Cpu size={15} />{bmBusy ? 'Running…' : 'Run benchmark'}</button></div>
        </div>
        <p className="text-xs text-slate-500 mb-3">Random pairs of served stops at least 2 km apart. Values are averages over pairs where a route was found.</p>
        {bmBusy && <Spinner label={`Routing ${n} pairs × 3 algorithms…`} />}
        {bm && !bmBusy && (<>
          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <MetricBars title="Avg runtime (ms)" data={bmData('runtime_ms')} unit=" ms" />
            <MetricBars title="Avg nodes visited" data={bmData('nodes_visited')} />
            <MetricBars title="Avg stops" data={bmData('stops')} />
            <MetricBars title="Avg distance (km)" data={bmData('distance_km')} unit=" km" />
            <MetricBars title="Avg est. time (min)" data={bmData('duration_min')} unit=" min" />
          </div>
          <details className="mt-3"><summary className="text-xs font-semibold text-brand-700 cursor-pointer">Per-pair results table</summary>
            <div className="overflow-auto max-h-80 scroll-thin mt-2"><table className="w-full text-[11px]">
              <thead className="sticky top-0 bg-white"><tr className="text-left text-slate-500 border-b"><th className="py-1.5">Origin</th><th>Destination</th><th className="text-right">Straight km</th>
                {BM.map(([k, a]) => <th key={k} className="text-right" colSpan={2}>{shortName(a)} ms / stops</th>)}</tr></thead>
              <tbody>{bm.rows.map((r, i) => (<tr key={i} className="border-b border-slate-50"><td className="py-1.5 pr-2">{r.origin}</td><td className="pr-2">{r.destination}</td><td className="text-right">{r.straight_km}</td>
                {BM.map(([k]) => [<td key={k + 'a'} className="text-right tabular-nums pl-3">{r[k].runtime_ms}</td>, <td key={k + 'b'} className="text-right tabular-nums">{r[k].found ? r[k].stops : '–'}</td>])}</tr>))}</tbody>
            </table></div></details>
        </>)}
      </div>

      <div className="grid lg:grid-cols-3 gap-5">
        <div className="card p-5 lg:col-span-2">
          <div className="font-semibold text-ink-900 mb-1">Scheduled trip departures by hour</div>
          <p className="text-xs text-slate-500 mb-2">Trips with timetable data ({meta?.trips_with_times?.toLocaleString()} of {meta?.trips_total?.toLocaleString()}), by first-stop departure hour</p>
          <div className="h-56">{stats && <ResponsiveContainer><BarChart data={stats.trips_by_hour} margin={{ left: -12, right: 4 }}>
            <CartesianGrid vertical={false} stroke="#eef2f7" /><XAxis dataKey="label" tick={{ fontSize: 10 }} interval={2} tickLine={false} />
            <YAxis tick={{ fontSize: 10 }} tickLine={false} axisLine={false} /><Tooltip {...tip} formatter={(v) => [v, 'trips']} />
            <Bar dataKey="trips" fill="#1d4fd8" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer>}</div>
        </div>
        <div className="card p-5">
          <div className="font-semibold text-ink-900 mb-1 flex items-center gap-2"><Database size={16} />Route data coverage</div>
          <p className="text-xs text-slate-500 mb-1">How each route's stop list was obtained</p>
          <div className="h-44">{stats && <ResponsiveContainer><PieChart>
            <Pie data={srcPie} dataKey="value" innerRadius={45} outerRadius={70} paddingAngle={2} stroke="#fff" strokeWidth={2}>{srcPie.map((d) => <Cell key={d.k} fill={pieColor[d.k]} />)}</Pie>
            <Tooltip {...tip} /></PieChart></ResponsiveContainer>}</div>
          <div className="space-y-1">{srcPie.map((d) => <div key={d.k} className="flex items-center text-xs gap-2"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: pieColor[d.k] }} /><span className="flex-1 text-slate-600">{d.name}</span><b className="tabular-nums">{d.value.toLocaleString()}</b></div>)}</div>
          {meta?.derivation_validation?.sample_patterns && <p className="text-[11px] text-slate-500 mt-3 leading-snug">Derived-stop method checked against {meta.derivation_validation.sample_patterns} GTFS patterns: recall {Math.round(meta.derivation_validation.stop_recall * 1000) / 10}%, precision {Math.round(meta.derivation_validation.stop_precision * 1000) / 10}%, order accuracy {Math.round(meta.derivation_validation.order_accuracy * 1000) / 10}%.</p>}
        </div>
      </div>

      {stats && (
        <div className="grid lg:grid-cols-2 gap-5">
          <div className="card p-5"><div className="font-semibold text-ink-900 mb-3">Most frequent routes (trips/day, trips.txt)</div>
            {stats.busiest_routes.map((r, i) => (<div key={i} className="flex items-center gap-2 py-1"><RouteChip name={r.route.short_name} className="min-w-[64px] justify-center" />
              <div className="flex-1 h-2 rounded bg-slate-100"><div className="h-2 rounded bg-brand-500" style={{ width: `${100 * r.trips / stats.busiest_routes[0].trips}%` }} /></div><span className="text-xs tabular-nums w-10 text-right">{r.trips}</span></div>))}</div>
          <div className="card p-5"><div className="font-semibold text-ink-900 mb-3">Recent analytics runs</div>
            {hist.length === 0 ? <p className="text-xs text-slate-500">No runs yet.</p> : hist.slice(0, 10).map((h) => (
              <div key={h.id} className="flex items-center gap-2 py-1.5 border-b border-slate-50 text-xs"><Badge kind={h.kind === 'benchmark' ? 'simulated' : 'gtfs'} label={h.kind} />
                <span className="flex-1 truncate text-slate-700">{h.label}</span><span className="text-slate-400">{ago(h.created_at)}</span></div>))}</div>
        </div>)}
    </div>
  )
}
