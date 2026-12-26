import '../../../vendor/leaflet/leaflet.js';
import { endpoint } from '../../config/maps.js';
import { fetchTile } from '../../services/maps-service.js';

export function flask() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'qe-flask');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', 'M9 3h6M10 3v7L4 19q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8');
    svg.append(path);
    return svg;
}

const L = globalThis.L;
if (!document.querySelector('#qe-leaflet-css')) {
    const css = document.createElement('link');
    css.id = 'qe-leaflet-css';
    css.rel = 'stylesheet';
    css.href = new URL('../../../vendor/leaflet/leaflet.css', import.meta.url).href;
    document.head.append(css);
}

// An <img> cannot send the Authorization header, so tiles are fetched and shown as blobs.
const AccountTiles = L.GridLayer.extend({
    createTile(coords, done) {
        const tile = document.createElement('img');
        tile.alt = '';
        const job = tile.job = new AbortController();
        fetchTile(coords, job.signal).then(blob => {
            if (job.signal.aborted) return;
            const url = URL.createObjectURL(blob);
            const finish = error => { URL.revokeObjectURL(url); done(error, tile); };
            tile.onload = () => finish(null);
            tile.onerror = () => finish(new Error('Uszkodzony kafelek'));
            tile.src = url;
        }).catch(error => { if (!job.signal.aborted) done(error, tile); });
        return tile;
    }
});

export function renderMap(canvas, select, warn, onTileLoading) {
    const map = L.map(canvas, { minZoom:5, maxZoom:19, trackResize:false, fadeAnimation:false, zoomAnimation:!matchMedia('(prefers-reduced-motion: reduce)').matches }).setView([52, 19], 6);
    const overlay = L.layerGroup().addTo(map);
    let popup;
    function positionPopup() {
        const box = popup?.getElement();
        if (!box || !popup.isOpen() || !canvas.clientWidth) return;
        // Pan immediately: the popup was laid out for the previous orientation.
        const rect = box.getBoundingClientRect();
        const frame = canvas.getBoundingClientRect();
        const top = frame.height > 420 ? 76 : 8;
        const x = rect.left + rect.width / 2 - frame.left - frame.width / 2;
        const y = rect.top - frame.top - Math.max(top, (frame.height - rect.height - 82) / 2);
        if (Math.abs(x) > 1 || Math.abs(y) > 1) map.panBy([x,y], { animate:false });
    }
    const resize = () => {
        if (!canvas.clientWidth || !canvas.clientHeight) return;
        map.invalidateSize({ pan:true, animate:false });
        if (popup?.isOpen()) { popup.update(); positionPopup(); }
        else fit();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    // The first pin can open a popup before Leaflet's stylesheet has arrived.
    const stylesheet = document.getElementById('qe-leaflet-css');
    if (!stylesheet?.sheet) stylesheet?.addEventListener('load', resize, { once:true });
    const credit = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Powered by <a href="https://www.geoapify.com/">Geoapify</a>';
    map.attributionControl.addAttribution(credit);
    let tiles, bounds;
    
    const markers = new Map();
    function fit() {
        if (bounds?.isValid()) {
            const right = 54;
            const tall = canvas.clientHeight > 420;
            map.fitBounds(bounds, { paddingTopLeft: [54, tall ? 94 : 48], paddingBottomRight: [right, tall ? 112 : 80], maxZoom: 16, animate: false });
        }
    }
    // Keep every pin. Move labels to a free side or reveal them at a closer zoom.
    let pendingFrame;
    function arrange() {
        cancelAnimationFrame(pendingFrame);
        pendingFrame = requestAnimationFrame(() => {
            const frame = canvas.getBoundingClientRect();
            const pins = [...new Set(markers.values())].map(m => m.getElement()).filter(Boolean);
            const used = pins.map(p => p.firstChild.getBoundingClientRect());
            const labels = pins.map(pin => pin.querySelector('.qe-map-facility')).filter(Boolean);
            for (const label of labels) label.classList.remove('name-left');
            const boxes = labels.map(label => label.getBoundingClientRect());
            const free = r => r.left >= frame.left + 3 && r.right <= frame.right - 3 &&
                !used.some(b => r.left < b.right + 2 && r.right > b.left - 2 && r.top < b.bottom + 2 && r.bottom > b.top - 2);
            labels.forEach((label,i) => {
                let box = boxes[i];
                if (!free(box)) {
                    const x = label.parentElement.getBoundingClientRect();
                    box = {left:x.left+x.right-box.right, right:x.left+x.right-box.left, top:box.top, bottom:box.bottom};
                    label.classList.add('name-left');
                }
                const visible = free(box);
                label.classList.toggle('name-crowded', !visible);
                if (visible) used.push(box);
            });
        });
    }
    map.on('moveend zoomend resize', arrange);
    function draw(list, lines, withTiles) {
        map.closePopup();
        overlay.clearLayers();
        markers.clear();
        bounds = L.latLngBounds([]);

        for (const { geometry } of lines) {
            L.geoJSON(geometry, { interactive:false, style:{ color:'#102136', weight:8, opacity:.55 } }).addTo(overlay);
            const road = L.geoJSON(geometry, { interactive:false, style: { className: 'qe-map-road', weight: 5, opacity: .94 } }).addTo(overlay);
            bounds.extend(road.getBounds());
        }
        const groups = new Map();
        for (const v of list.filter(v => v.point)) {
            const id = v.point.join(',');
            if (!groups.has(id)) groups.set(id, []);
            groups.get(id).push(v);
            bounds.extend(v.point);
        }
        fit();
        if (withTiles && endpoint && !tiles && groups.size) {
            tiles = new AccountTiles({
                maxZoom: 19, updateWhenIdle: true, keepBuffer: 1
            }).on({
                loading: () => onTileLoading(true),
                load: () => onTileLoading(false),
                tileerror: ({ error }) => warn(error),
                tileunload: ({ tile }) => tile.job.abort()
            }).addTo(map);
        }
        for (const group of groups.values()) {
            const lab = group.some(v => v.lab);
            const pickups = group.filter(v => !v.lab);
            const numbers = pickups.map(v => v.number).join('·');
            const badge = document.createElement('span');
            badge.className = 'qe-map-number';
            badge.textContent = numbers.length > 10 ? pickups[0].number + ' +' + (pickups.length - 1) : numbers;
            if (lab) badge.prepend(flask());
            const size = Math.max(34, badge.textContent.length * 7 + 16 + (lab ? 16 : 0));
            const icon = L.divIcon({ className: 'qe-map-pin' + (lab ? ' lab' : ''),
                iconSize: [Math.max(44,size), 44], html: badge });
            const address = group[0].address || 'Brak adresu';
            const marker = L.marker(group[0].point, { icon, title: [lab && group.find(v => v.lab).lab, numbers, address].filter(Boolean).join(' – ') })
                .on('click', () => select(group[0])).addTo(overlay);
            const names = [...new Set(group.map(v => v.facility).filter(Boolean))];
            if (names.length) {
                const name = document.createElement('span');
                name.className = 'qe-map-facility';
                name.style.setProperty('--pin-gap', Math.max(14, badge.textContent.length * 3.5 + 9) + 'px');
                name.textContent = names.join(' · ');
                name.title = name.textContent;
                marker.getElement().append(name);
            }
            for (const v of group) markers.set(v, marker);
        }
        arrange();
    }
    function focus(v, content) {
        if (!canvas.clientWidth || !canvas.clientHeight) return;
        for (const marker of markers.values()) {
            const active = marker === markers.get(v);
            marker.getElement()?.classList.toggle('active', active);
            marker.setZIndexOffset(active ? 1000 : 0);
        }
        map.closePopup();
        if (!v.point) return;
        map.setView(v.point, Math.max(14, map.getZoom()), { animate: false });
        popup = L.popup({ offset:[0,-12], maxWidth:260, autoPan:false }).setLatLng(v.point).setContent(content).openOn(map);
        positionPopup();
    }
    return { resize, draw, focus, fit() { map.closePopup(); fit(); }, reloadTiles: () => tiles?.redraw(), destroy() { stylesheet?.removeEventListener("load", resize); observer.disconnect(); map.off('moveend zoomend resize', arrange); cancelAnimationFrame(pendingFrame); map.remove(); } };
}
