import '../../../vendor/leaflet/leaflet.js';
import { endpoint } from '../../config/maps.js';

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

export function renderMap(canvas, select, warn, onTileLoading) {
    const map = L.map(canvas, { minZoom: 5, maxZoom: 19 }).setView([52, 19], 6);
    const overlay = L.layerGroup().addTo(map);
    const resize = () => map.invalidateSize({ pan: false });
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    const credit = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Powered by <a href="https://www.geoapify.com/">Geoapify</a>';
    map.attributionControl.addAttribution(credit);
    let tiles, bounds;
    let showLabels = false;
    const markers = new Map();
    function fit() {
        if (bounds?.isValid()) {
            const right = showLabels ? Math.min(150, Math.round(canvas.clientWidth / 3)) : 40;
            map.fitBounds(bounds, { paddingTopLeft: [40, 40], paddingBottomRight: [right, 40], maxZoom: 16, animate: false });
        }
    }
    function draw(list, lines, withTiles) {
        map.closePopup();
        overlay.clearLayers();
        markers.clear();
        bounds = L.latLngBounds([]);
        showLabels = list.some(visit => visit.point && visit.facility);
        for (const { geometry } of lines) {
            const color = getComputedStyle(canvas).getPropertyValue('--primary-color').trim();
            const road = L.geoJSON(geometry, { style: { color, weight: 5, opacity: .94 } }).addTo(overlay);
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
            tiles = L.tileLayer(endpoint + '/tile/{z}/{x}/{y}.png', {
                maxZoom: 19, crossOrigin: 'anonymous', updateWhenIdle: true, keepBuffer: 1
            }).on({
                loading: () => onTileLoading(true),
                load: () => onTileLoading(false),
                tileerror: warn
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
                iconSize: [size, 34], html: badge });
            const address = group[0].address || 'Brak adresu';
            const marker = L.marker(group[0].point, { icon, title: [lab && group.find(v => v.lab).lab, numbers, address].filter(Boolean).join(' – ') })
                .on('click', () => select(group[0], group)).addTo(overlay);
            const names = [...new Set(group.map(v => v.facility).filter(Boolean))];
            if (names.length) {
                const name = document.createElement('span');
                name.className = 'qe-map-facility';
                name.style.insetInlineStart = (size / 2 + Math.max(12, numbers.length * 3.5 + 6)) + 'px';
                name.textContent = names.join(' · ');
                name.title = name.textContent;
                marker.getElement().append(name);
            }
            for (const v of group) markers.set(v, marker);
        }
    }
    function focus(v, content) {
        for (const marker of markers.values()) {
            const active = marker === markers.get(v);
            marker.getElement()?.classList.toggle('active', active);
            marker.setZIndexOffset(active ? 1000 : 0);
        }
        map.closePopup();
        if (!v.point) return;
        map.setView(v.point, Math.max(14, map.getZoom()), { animate: false });
        L.popup({ offset: [0, -12], maxWidth: 260 }).setLatLng(v.point).setContent(content).openOn(map);
    }
    return { resize, draw, focus, fit, destroy() { observer.disconnect(); map.remove(); } };
}
