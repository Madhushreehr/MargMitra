import { useEffect } from 'react'
import L from 'leaflet'
import { LayersControl, MapContainer, TileLayer, useMap, useMapEvents } from 'react-leaflet'

export const BLR = [12.9716, 77.5946]

export function BaseMap({ center = BLR, zoom = 12, children, className = '' }) {
  return (
    <MapContainer center={center} zoom={zoom} className={`h-full w-full ${className}`} zoomControl preferCanvas>
      <LayersControl position="topright">
        <LayersControl.BaseLayer checked name="Light (OpenStreetMap)">
          <TileLayer className="tiles-light" maxZoom={19}
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" />
        </LayersControl.BaseLayer>
        <LayersControl.BaseLayer name="OpenStreetMap (standard)">
          <TileLayer maxZoom={19} attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" />
        </LayersControl.BaseLayer>
      </LayersControl>
      {children}
    </MapContainer>
  )
}

export function FitBounds({ points, padding = 40, deps = [] }) {
  const map = useMap()
  useEffect(() => {
    const pts = (points || []).filter(Boolean)
    if (pts.length === 1) map.setView(pts[0], 15)
    else if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), { padding: [padding, padding] })
  }, deps)
  return null
}

export function MapEvents({ onMove, onClick }) {
  const map = useMapEvents({
    moveend: () => onMove && onMove(map.getBounds(), map.getZoom()),
    click: (e) => onClick && onClick(e.latlng),
  })
  useEffect(() => { onMove && onMove(map.getBounds(), map.getZoom()) }, [])
  return null
}

const busCache = {}
export function busIcon(bearing = 0, selected = false) {
  const b = Math.round(bearing / 15) * 15
  const key = `${b}-${selected}`
  if (!busCache[key]) {
    const ring = selected ? '#d7263d' : '#1d4fd8'
    busCache[key] = L.divIcon({
      className: 'bus-marker',
      iconSize: [30, 30], iconAnchor: [15, 15],
      html: `<div style="position:relative;width:30px;height:30px">
        <svg width="30" height="30" viewBox="0 0 30 30" style="position:absolute;inset:0;transform:rotate(${b}deg)">
          <path d="M15 0 L19.5 5.5 L10.5 5.5 Z" fill="${ring}"/></svg>
        <div style="position:absolute;left:4px;top:4px;width:22px;height:22px;border-radius:50%;background:#fff;border:2px solid ${ring};
          box-shadow:0 1px 3px rgba(0,0,0,.3);display:grid;place-items:center;font-size:13px;line-height:1">🚌</div></div>`,
    })
  }
  return busCache[key]
}

export function pinIcon(color = '#0f9d58', label = '') {
  return L.divIcon({
    className: 'bus-marker', iconSize: [28, 36], iconAnchor: [14, 34],
    html: `<svg width="28" height="36" viewBox="0 0 28 36"><path d="M14 35s11-11.6 11-20A11 11 0 0 0 3 15c0 8.4 11 20 11 20z" fill="${color}" stroke="#fff" stroke-width="2"/>
      <text x="14" y="19" text-anchor="middle" font-size="11" font-weight="700" fill="#fff" font-family="Inter,system-ui">${label}</text></svg>`,
  })
}

export const LEG_COLORS = ['#1d4fd8', '#d7263d', '#0f9d58', '#7c3aed', '#ea580c']
