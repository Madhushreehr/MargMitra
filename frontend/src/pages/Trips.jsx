import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, History, Navigation, Star, Trash2 } from 'lucide-react'
import { ago, api, encodeEp } from '../api'
import { Empty, PageHeader, RouteChip } from '../components/ui'

export default function Trips() {
  const nav = useNavigate()
  const [tab, setTab] = useState('saved')
  const [items, setItems] = useState([])
  const [favs, setFavs] = useState([])
  const load = () => {
    api.journeys(tab === 'saved' ? { saved: true } : {}).then(setItems)
    api.favourites().then(setFavs)
  }
  useEffect(load, [tab])
  const open = (j) => nav(`/plan?from=${encodeEp({ ...j.from_ep, label: j.from_label })}&to=${encodeEp({ ...j.to_ep, label: j.to_label })}`)
  return (
    <div className="p-4 md:p-8 max-w-5xl mx-auto">
      <PageHeader title="My Trips" subtitle="Saved routes and your journey history (stored locally in the app's database)">
        {tab === 'history' && items.some((j) => !j.saved) && <button className="btn-outline" onClick={async () => { await api.clearHistory(); load() }}><Trash2 size={15} />Clear history</button>}
      </PageHeader>
      <div className="inline-flex rounded-xl bg-slate-100 p-1 mb-4">
        {[['saved', 'Saved trips', Star], ['history', 'History', History]].map(([k, l, I]) => (
          <button key={k} onClick={() => setTab(k)} className={`px-4 py-1.5 rounded-lg text-sm font-semibold flex items-center gap-1.5 ${tab === k ? 'bg-white shadow text-ink-900' : 'text-slate-500'}`}><I size={14} />{l}</button>))}
      </div>
      <div className="grid lg:grid-cols-3 gap-4">
        <div className="card lg:col-span-2 divide-y divide-slate-100">
          {items.length === 0 ? <Empty icon={tab === 'saved' ? Star : History} title={tab === 'saved' ? 'No saved trips' : 'No history yet'}>
            {tab === 'saved' ? 'Use “Save this trip” in the Journey Planner.' : 'Journeys you plan appear here.'}</Empty> :
            items.map((j) => (
              <div key={j.id} className="p-4 flex items-center gap-3">
                <button onClick={() => open(j)} className="flex-1 min-w-0 text-left">
                  <div className="text-sm font-semibold text-slate-800 truncate">{j.from_label}<ArrowRight size={13} className="inline mx-1.5 text-slate-400" />{j.to_label}</div>
                  <div className="text-[11px] text-slate-500 flex flex-wrap gap-1.5 items-center mt-1">
                    {(j.summary.buses || []).map((b, i) => <RouteChip key={i} name={b} className="!text-[10px] !py-0" />)}
                    {j.summary.duration_min != null && <span>~{j.summary.duration_min} min (est.)</span>}
                    {j.summary.distance_km != null && <span>· {j.summary.distance_km} km</span>}
                    {j.summary.fare != null && <span>· ₹{j.summary.fare}</span>}
                    <span>· {ago(j.created_at)}</span>
                  </div>
                </button>
                <button title={j.saved ? 'Unsave' : 'Save'} onClick={async () => { await api.setSaved(j.id, !j.saved); load() }}>
                  <Star size={18} className={j.saved ? 'text-amber-400 fill-amber-400' : 'text-slate-300'} /></button>
                <button title="Re-plan" className="text-brand-600" onClick={() => open(j)}><Navigation size={17} /></button>
                <button title="Delete" className="text-slate-400 hover:text-bmtc-red" onClick={async () => { await api.deleteJourney(j.id); load() }}><Trash2 size={17} /></button>
              </div>))}
        </div>
        <div className="card p-4">
          <div className="font-semibold text-sm text-ink-900 mb-2 flex items-center gap-2"><Star size={15} className="text-amber-500" />Favourite routes</div>
          {favs.length === 0 ? <p className="text-xs text-slate-500">Star routes in Routes & Timetables.</p> : favs.map((r) => (
            <button key={r.key} onClick={() => nav(`/routes?route=${r.key}`)} className="w-full flex items-center gap-2 py-2 hover:bg-slate-50 rounded-lg px-1 text-left">
              <RouteChip name={r.short_name} service={r.service_type} /><span className="text-xs text-slate-600 truncate">{r.long_name}</span></button>))}
        </div>
      </div>
    </div>
  )
}
