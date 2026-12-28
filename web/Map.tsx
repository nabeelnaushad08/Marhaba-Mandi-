// A small street map. The map program itself is only loaded when a map is shown.
import { useEffect, useRef, useState } from 'react';
import { LocateFixed } from 'lucide-react';
import { GAMPOLA } from '../shared/online';
import { Act, Sheet } from './ui';

export interface Place { lat: number; lng: number }
export interface Pin extends Place { kind: 'shop' | 'home' | 'rider'; label?: string }
const ICON = {
  shop: '<path d="M4 10h16v10H4zM3 6l2-3h14l2 3v3H3z"/>', home: '<path d="M12 3 3 11h3v9h5v-6h2v6h5v-9h3z"/>',
  rider: '<circle cx="6" cy="17" r="3.2"/><circle cx="18" cy="17" r="3.2"/><path d="M8 8h5l2 5h3l1 2h-5l-2-4-3 5H7z"/>',
};
const words = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** `pick`: the map moves under a pin that stays in the middle, and this hears where it points. */
export function MapView({ pins, pick, start, high = 260 }: { pins: Pin[]; pick?: (p: Place) => void; start?: Place | null; high?: number }) {
  const box = useRef<HTMLDivElement>(null), kit = useRef<{ L: typeof import('leaflet'); map: import('leaflet').Map; layer: import('leaflet').LayerGroup } | null>(null), hear = useRef(pick), [ready, set] = useState(false), [bad, fail] = useState(false), seen = useRef('');
  hear.current = pick;
  useEffect(() => {
    let off = false;
    void Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]).then(([m]) => {
      if (off || !box.current) return;
      const L = ((m as any).default ?? m) as typeof import('leaflet'), at = start ?? pins[0] ?? GAMPOLA, map = L.map(box.current, { zoomControl: true, attributionControl: true }).setView([at.lat, at.lng], pick ? 16 : 15);
      map.attributionControl.setPrefix(false);
      const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(map); let missing = 0;
      tiles.on('tileerror', () => { if (++missing > 3) fail(true); }); tiles.on('tileload', () => { missing = 0; fail(false); });
      map.on('moveend', () => { const c = map.getCenter(); hear.current?.({ lat: c.lat, lng: c.lng }); });
      kit.current = { L, map, layer: L.layerGroup().addTo(map) }; set(true); setTimeout(() => map.invalidateSize(), 250);
    }).catch(() => fail(true));
    return () => { off = true; kit.current?.map.remove(); kit.current = null; };
  }, []);
  const key = JSON.stringify(pins);
  useEffect(() => {
    const k = kit.current; if (!k) return;
    k.layer.clearLayers();
    for (const p of pins) k.L.marker([p.lat, p.lng], { keyboard: false, title: p.label, icon: k.L.divIcon({ className: '', iconSize: [38, 46], iconAnchor: [19, 44], html: `<div class="pin ${p.kind}"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">${ICON[p.kind]}</svg></div>${p.label ? `<span class="pin-name">${words(p.label)}</span>` : ''}` }) }).addTo(k.layer);
    // Fits everything once, and again only when something new appears, so it does not fight the person's own moving about.
    const what = pins.map((p) => p.kind + p.label).join();
    if (!pick && pins.length && what !== seen.current) { seen.current = what; if (pins.length > 1) k.map.fitBounds(k.L.latLngBounds(pins.map((p) => [p.lat, p.lng])), { padding: [46, 46], maxZoom: 16 }); else k.map.setView([pins[0].lat, pins[0].lng], 16); }
  }, [key, ready]);
  const go = async () => { const p = await whereAmI(); kit.current?.map.setView([p.lat, p.lng], 17); hear.current?.(p); };
  return <div className="map" style={{ height: high }}><div ref={box} role="application" aria-label="Map" />{pick && <><div className="aim" aria-hidden="true"><div className="pin home"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" dangerouslySetInnerHTML={{ __html: ICON.home }} /></div></div><Act className="sm here" run={go}><LocateFixed size={18} />I am here now</Act></>}{bad && <span className="map-bad">The map pictures do not load. {pick ? 'You can still press "I am here now".' : ''}</span>}</div>;
}
export function whereAmI(): Promise<Place & { near: number }> {
  return new Promise((ok, no) => {
    if (!navigator.geolocation) return no(new Error('This device cannot tell where it is. Move the map instead.'));
    navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude, near: p.coords.accuracy }), (e) => no(new Error(e.code === 1 ? 'The browser may not use your location. Allow it, or move the map instead.' : 'Your place could not be found. Move the map instead.')), { enableHighAccuracy: true, timeout: 15000, maximumAge: 20000 });
  });
}
export function PinSheet({ title, start, close, save }: { title: string; start: Place | null; close: () => void; save: (p: Place) => void }) {
  const [at, set] = useState<Place>(start ?? GAMPOLA);
  return <Sheet wide title={title} onClose={close} foot={<button className="btn main-btn lg grow" onClick={() => save({ lat: Math.round(at.lat * 1e6) / 1e6, lng: Math.round(at.lng * 1e6) / 1e6 })}>This is the place</button>}><p className="soft">Move the map until the pin stands on the door.</p><MapView pins={[]} pick={set} start={start} high={Math.min(430, innerHeight * 0.5)} /></Sheet>;
}
