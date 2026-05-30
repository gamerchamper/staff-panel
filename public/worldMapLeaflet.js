/** Interactive Leaflet map for the World tab (requires global L, L.markerClusterGroup). */

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function markerRadius(joins, intensity, zoom) {
  const base = 6 + intensity * 14;
  if (zoom >= 12) return base + Math.min(10, joins * 1.5);
  if (zoom >= 8) return base + Math.min(6, joins);
  return base;
}

function buildMarkerHtml(joins, intensity, zoom) {
  const r = markerRadius(joins, intensity, zoom);
  const glow = 0.35 + intensity * 0.55;
  return `<span class="world-join-dot" style="width:${r}px;height:${r}px;--glow:${glow}"></span>`;
}

function buildTooltipHtml(m, showNames) {
  const place = [m.city, m.region, m.country].filter(Boolean).join(', ') || m.country || 'Unknown';
  const players = showNames
    ? (m.samplePlayers || [])
        .slice(0, 5)
        .map((p) => `<li>${escapeHtml(p.username)}${p.city ? ` <span class="muted">· ${escapeHtml(p.city)}</span>` : ''}</li>`)
        .join('')
    : '';
  return `<div class="world-map-tip">
    <strong>${escapeHtml(place)}</strong>
    <span class="world-map-tip-stats">${m.joins} join${m.joins === 1 ? '' : 's'} · ${m.players} player${m.players === 1 ? '' : 's'}</span>
    ${players ? `<ul class="world-map-tip-players">${players}</ul>` : ''}
    <span class="muted world-map-tip-hint">Click to zoom in</span>
  </div>`;
}

function buildHoverCardHtml(m, showNames) {
  const place = [m.city, m.region, m.country].filter(Boolean).join(', ') || m.country || 'Unknown';
  const players = showNames
    ? (m.samplePlayers || [])
        .slice(0, 6)
        .map(
          (p) =>
            `<button type="button" class="world-map-card-player" data-player="${escapeHtml(p.username)}">${escapeHtml(p.username)}</button>`
        )
        .join('')
    : '';
  return `<div class="world-map-card-head">
      <strong>${escapeHtml(place)}</strong>
      <span class="muted">${m.joins} joins · ${m.players} players${showNames ? '' : ' (names hidden)'}</span>
    </div>
  ${players ? `<div class="world-map-card-players">${players}</div>` : ''}`;
}

function zoomForMarker(m) {
  if (m.city) return 14;
  if (m.region) return 9;
  return 5;
}

export function initWorldLeafletMap(container, data, { onPlayerClick } = {}) {
  if (!container || typeof L === 'undefined') {
    return {
      flyTo: () => {},
      resetView: () => {},
      highlightSearch: () => {},
      clearSearchHighlight: () => {},
      destroy: () => {},
    };
  }

  const markers = data.markers?.length ? data.markers : data.points || [];
  const showNames = data.canViewPlayerNames !== false;
  const wrap = container.closest('.world-map-wrap');
  const hoverCard = wrap?.querySelector('#world-map-hover-card');
  const heatToggle = wrap?.querySelector('#world-map-heat-toggle');
  const resetBtn = wrap?.querySelector('#world-map-reset');

  const map = L.map(container, {
    center: [24, 0],
    zoom: 2,
    minZoom: 2,
    maxZoom: 18,
    zoomControl: false,
    worldCopyJump: true,
    preferCanvas: true,
  });

  L.control.zoom({ position: 'topright' }).addTo(map);

  const tiles = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
    attribution: '&copy; OpenStreetMap &copy; CARTO',
    subdomains: 'abcd',
    maxZoom: 19,
  }).addTo(map);

  let heatLayer = null;
  let heatVisible = true;
  let searchHighlight = null;

  function clearSearchHighlight() {
    if (searchHighlight) {
      map.removeLayer(searchHighlight);
      searchHighlight = null;
    }
  }

  function highlightSearch({ lat, lon, label } = {}) {
    clearSearchHighlight();
    if (lat == null || lon == null) return;
    const icon = L.divIcon({
      className: 'world-search-highlight-icon',
      html: '<span class="world-search-highlight"></span>',
      iconSize: [32, 32],
      iconAnchor: [16, 16],
    });
    searchHighlight = L.marker([lat, lon], { icon, zIndexOffset: 2000 });
    searchHighlight.addTo(map);
    if (label) {
      searchHighlight
        .bindTooltip(label, {
          permanent: true,
          direction: 'top',
          offset: [0, -14],
          className: 'world-map-tooltip world-search-tooltip',
        })
        .openTooltip();
    }
    map.flyTo([lat, lon], Math.max(map.getZoom(), 13), { duration: 0.75 });
  }

  function syncHeatLayer() {
    if (heatLayer) {
      map.removeLayer(heatLayer);
      heatLayer = null;
    }
    if (!heatVisible || typeof L.heatLayer !== 'function' || !markers.length) return;
    const heatData = markers.map((m) => [m.lat, m.lon, Math.max(0.15, m.intensity || 0.2)]);
    heatLayer = L.heatLayer(heatData, {
      radius: 22,
      blur: 18,
      maxZoom: 12,
      minOpacity: 0.25,
      gradient: {
        0.2: '#3d1800',
        0.45: '#b84a00',
        0.7: '#e85d04',
        1.0: '#ffcc66',
      },
    });
    heatLayer.addTo(map);
  }

  syncHeatLayer();

  const cluster =
    typeof L.markerClusterGroup === 'function'
      ? L.markerClusterGroup({
          chunkedLoading: true,
          spiderfyOnMaxZoom: true,
          showCoverageOnHover: false,
          maxClusterRadius: (z) => (z >= 10 ? 28 : z >= 6 ? 50 : 70),
          iconCreateFunction: (grp) => {
            const count = grp.getChildCount();
            const size = count > 99 ? 'lg' : count > 24 ? 'md' : 'sm';
            return L.divIcon({
              html: `<span class="world-cluster world-cluster-${size}">${count}</span>`,
              className: 'world-cluster-wrap',
              iconSize: [40, 40],
            });
          },
        })
      : L.layerGroup();

  const leafletMarkers = [];

  for (const m of markers) {
    if (m.lat == null || m.lon == null) continue;
    const joins = m.joins || m.weight || 1;
    const icon = L.divIcon({
      className: 'world-marker-icon',
      html: buildMarkerHtml(joins, m.intensity || 0.3, map.getZoom()),
      iconSize: [24, 24],
      iconAnchor: [12, 12],
    });
    const lm = L.marker([m.lat, m.lon], { icon, riseOnHover: true });
    lm._worldData = m;
    lm.bindTooltip(buildTooltipHtml({ ...m, joins, players: m.players || joins }, showNames), {
      className: 'world-map-tooltip',
      direction: 'top',
      offset: [0, -8],
      opacity: 1,
    });
    lm.on('mouseover', () => {
      if (hoverCard) {
        hoverCard.innerHTML = buildHoverCardHtml({ ...m, joins, players: m.players || joins }, showNames);
        hoverCard.classList.remove('hidden');
      }
    });
    lm.on('mouseout', () => {
      if (hoverCard && !hoverCard.matches(':hover')) hoverCard.classList.add('hidden');
    });
    lm.on('click', () => {
      map.flyTo([m.lat, m.lon], Math.max(map.getZoom() + 2, zoomForMarker(m)), { duration: 0.7 });
      if (hoverCard) {
        hoverCard.innerHTML = buildHoverCardHtml({ ...m, joins, players: m.players || joins }, showNames);
        hoverCard.classList.remove('hidden');
      }
    });
    cluster.addLayer(lm);
    leafletMarkers.push(lm);
  }

  map.addLayer(cluster);

  function updateMarkerSizes() {
    const z = map.getZoom();
    for (const lm of leafletMarkers) {
      const m = lm._worldData;
      if (!m) continue;
      const joins = m.joins || m.weight || 1;
      lm.setIcon(
        L.divIcon({
          className: 'world-marker-icon',
          html: buildMarkerHtml(joins, m.intensity || 0.3, z),
          iconSize: [24, 24],
          iconAnchor: [12, 12],
        })
      );
    }
  }

  map.on('zoomend', updateMarkerSizes);

  if (leafletMarkers.length) {
    map.fitBounds(L.featureGroup(leafletMarkers).getBounds().pad(0.12), { maxZoom: 5, animate: false });
  }

  function flyTo(lat, lon, zoom = 5) {
    if (lat == null || lon == null) return;
    map.flyTo([lat, lon], zoom, { duration: 0.85 });
  }

  function resetView() {
    clearSearchHighlight();
    if (leafletMarkers.length) {
      map.fitBounds(L.featureGroup(leafletMarkers).getBounds().pad(0.12), { maxZoom: 5, duration: 0.8 });
    } else {
      map.setView([24, 0], 2);
    }
    if (hoverCard) hoverCard.classList.add('hidden');
  }

  const onReset = () => resetView();
  const onHeat = () => {
    heatVisible = !heatVisible;
    heatToggle?.classList.toggle('active', heatVisible);
    heatToggle?.setAttribute('aria-pressed', heatVisible ? 'true' : 'false');
    syncHeatLayer();
  };
  const onCardClick = (e) => {
    const btn = e.target.closest('[data-player]');
    if (!btn || !onPlayerClick) return;
    onPlayerClick(btn.dataset.player);
  };

  resetBtn?.addEventListener('click', onReset);
  heatToggle?.addEventListener('click', onHeat);
  heatToggle?.classList.add('active');
  heatToggle?.setAttribute('aria-pressed', 'true');
  hoverCard?.addEventListener('click', onCardClick);

  setTimeout(() => map.invalidateSize(), 80);
  container._leafletMap = map;

  return {
    flyTo,
    resetView,
    highlightSearch,
    clearSearchHighlight,
    destroy() {
      map.off('zoomend', updateMarkerSizes);
      resetBtn?.removeEventListener('click', onReset);
      heatToggle?.removeEventListener('click', onHeat);
      hoverCard?.removeEventListener('click', onCardClick);
      clearSearchHighlight();
      map.removeLayer(cluster);
      if (heatLayer) map.removeLayer(heatLayer);
      map.removeLayer(tiles);
      map.remove();
      container._leafletMap = null;
    },
  };
}
