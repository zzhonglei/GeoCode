/**
 * geocode.draw and geocode.select on a map page: the user draws shapes, or selects features of a layer the page drew,
 * and confirms; the answer goes to the agent through upstream's openchamber.submit, as a page that waits for an answer
 * sends one. A classic script, run in the page before the kit's bridge (pageMapKit.ts), which calls
 * `self.geocodeDrawKit(env)` once with what it shares: MapLibre, the kit's text and config (pageMaps.ts), and its
 * line for what went wrong. The agent reads how to call them in packages/web/server/lib/agent-tool/runtime.ts
 * (RENDER_PAGE_AWAIT_DESCRIPTION); change both together.
 */
self.geocodeDrawKit = ({ maplibregl, text: T, config, report }) => {
  const DRAW_TOOLS = ['polygon', 'rectangle', 'point'];
  const R = 6378137;
  const rad = (d) => (d * Math.PI) / 180;
  const fill = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => values[key]);
  const r6 = (v) => Math.round(v * 1e6) / 1e6;
  // Three significant figures, a narrow space between thousands from five digits on.
  const sig = (v) => {
    const n = Number(v.toPrecision(3));
    return n >= 1e4 ? Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ') : String(n);
  };
  const fmtArea = (km2) => (km2 < 0.1 ? `${sig(km2 * 100)} ${T.hectares}` : `${sig(km2)} km²`);
  const fmtLength = (m) => (m < 1000 ? `${sig(m)} m` : `${sig(m / 1000)} km`);
  // On the sphere of WGS 84's radius, as turf measures: near enough for a tip, and the same everywhere on the globe.
  const ringArea = (ring) => {
    let a = 0;
    for (let i = 0; i < ring.length - 1; i++) {
      a += (rad(ring[i + 1][0]) - rad(ring[i][0])) * (2 + Math.sin(rad(ring[i][1])) + Math.sin(rad(ring[i + 1][1])));
    }
    return Math.abs((a * R * R) / 2) / 1e6;
  };
  const distance = ([l1, p1], [l2, p2]) => 2 * R * Math.asin(Math.sqrt(Math.sin(rad(p2 - p1) / 2) ** 2 + Math.cos(rad(p1)) * Math.cos(rad(p2)) * Math.sin(rad(l2 - l1) / 2) ** 2));
  const MAC = /Mac/.test(navigator.platform);
  const MOD = MAC ? '⌘' : 'Ctrl+';
  const SHIFT = MAC ? '⇧' : 'Shift+';
  const DELETE = MAC ? '⌫' : 'Del';
  const post = (message) => parent.postMessage(message, '*');
  const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  // Colors: the UI blocks' series (uiBlocks/colors.ts, whose turns and tones come in config), from the page's accent,
  // which the chat keeps in step with the theme
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgb = (color) => {
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = '#000';
    probe.fillStyle = color;
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
    return `rgb(${r},${g},${b})`;
  };
  const theme = () => {
    const css = getComputedStyle(document.documentElement);
    const accent = css.getPropertyValue('--primary').trim() || '#3b82f6';
    const dark = css.colorScheme.includes('dark');
    const tone = config.tone[dark ? 'dark' : 'light'];
    const series = [accent, ...config.turns.map((turn) => `oklch(from ${accent} ${tone.lightness} ${tone.chroma} calc(h + ${turn}))`)].map(rgb);
    return { series, halo: dark ? 'rgba(0,0,0,.6)' : '#ffffff', ink: dark ? '#ffffff' : '#1d1d1f' };
  };
  const themed = new Set();
  window.addEventListener('message', (event) => {
    if (event.source !== parent || event.data?.type !== config.themeType) return;
    // After upstream's bootstrap (htmlRender.ts), whose listener comes first, has written the new variables.
    requestAnimationFrame(() => themed.forEach((render) => render()));
  });

  // Whether the page still waits: upstream's state, as its own answer script reads it
  let asked = JSON.parse(document.getElementById(config.answerElement)?.textContent ?? 'null') ?? { waiting: false, answer: null };
  const askers = new Set();
  window.addEventListener('message', (event) => {
    if (event.source !== parent || event.data?.type !== config.answerStateType) return;
    asked = { waiting: event.data.waiting === true, answer: event.data.answer ?? null };
    askers.forEach((update) => update());
  });

  // The chat: the same page in another frame, full screen
  const shared = { welcome: null, onSync: null };
  window.addEventListener('message', (event) => {
    const d = event.data;
    if (event.source !== parent || !d) return;
    if (d.type === 'geocode/draw-welcome') shared.welcome?.(d);
    if (d.type === 'geocode/draw-sync') shared.onSync?.(d.state);
  });

  // Sized in the app's rem (--oc-rem), not the page's, which the agent writing the page sets. The tools wrap short of
  // the top-right corner: 72px leaves its controls, 32px wide in px as MapLibre's own, and the corners' margins.
  const STYLE = `
.gk-panel,.gk-tip{--gk:calc(var(--oc-rem,16px)/16)}
.gk-panel{background:var(--card);color:var(--card-foreground,var(--foreground));border-radius:calc(var(--radius,8px) + 2*var(--gk));font-family:var(--font-sans);font-size:calc(12.5*var(--gk));line-height:1.4;
  box-shadow:0 0 0 1px color-mix(in srgb,var(--foreground) 8%,transparent),0 1px 2px rgba(0,0,0,.06),0 4px 14px rgba(0,0,0,.08)}
.gk-panel button{font:inherit;color:inherit;background:none;border:0;cursor:pointer;margin:0;padding:0}
.gk-hidden{display:none!important}
.gk-tools{padding:calc(4*var(--gk));max-width:calc(100vw - 72px)}
.gk-row{display:flex;flex-wrap:wrap;align-items:center;gap:calc(2*var(--gk))}
.gk-tool{position:relative;width:calc(30*var(--gk));height:calc(30*var(--gk));border-radius:calc(6*var(--gk));display:grid;place-items:center;color:var(--muted-foreground)!important}
.gk-tool svg{width:calc(17*var(--gk));height:calc(17*var(--gk))}
.gk-tool:hover:not(:disabled){background:var(--muted);color:var(--foreground)!important}
.gk-tool[aria-pressed=true]{background:color-mix(in srgb,var(--primary) 14%,transparent);color:var(--primary)!important}
.gk-tool:disabled{opacity:.3;cursor:default}
.gk-panel [data-label]:hover::after{content:attr(data-label);position:absolute;top:calc(100% + calc(6*var(--gk)));left:50%;transform:translateX(-50%);z-index:5;padding:calc(3*var(--gk)) calc(7*var(--gk));border-radius:calc(5*var(--gk));
  background:var(--foreground);color:var(--background);font-size:calc(11.5*var(--gk));white-space:nowrap;pointer-events:none}
.gk-ctrl [data-label]:hover::after{top:50%;left:auto;right:calc(100% + calc(6*var(--gk)));transform:translateY(-50%)}
.gk-vr{width:1px;height:calc(18*var(--gk));background:var(--border);margin:0 calc(3*var(--gk))}
.gk-classes{margin-top:calc(4*var(--gk));padding-top:calc(4*var(--gk));border-top:1px solid var(--border);display:flex;flex-direction:column;gap:1px}
.gk-list{display:flex;flex-direction:column;gap:1px}
.gk-classes.gk-compact .gk-list{display:none}
.gk-classes.gk-compact.gk-open .gk-list{display:flex;margin-top:calc(3*var(--gk));padding-top:calc(3*var(--gk));border-top:1px solid var(--border)}
.gk-class{display:flex;align-items:center;gap:calc(8*var(--gk));height:calc(28*var(--gk));padding:0 calc(8*var(--gk))!important;border-radius:calc(6*var(--gk));text-align:left;width:100%}
.gk-class:hover,.gk-class[aria-pressed=true]{background:var(--muted)}
.gk-class[aria-pressed=true]{font-weight:500}
.gk-class i{width:calc(10*var(--gk));height:calc(10*var(--gk));border-radius:calc(3*var(--gk));background:var(--c);box-shadow:inset 0 0 0 1px rgba(0,0,0,.12);flex:none}
.gk-class span{flex:1;white-space:nowrap}
.gk-class b{font-weight:400;color:var(--muted-foreground);font-variant-numeric:tabular-nums;min-width:1.5em;text-align:right}
.gk-current svg{width:calc(14*var(--gk));height:calc(14*var(--gk));color:var(--muted-foreground);transition:transform .15s}
.gk-open .gk-current svg{transform:rotate(180deg)}
.gk-note{padding:calc(4*var(--gk)) calc(8*var(--gk)) calc(2*var(--gk));color:var(--muted-foreground);font-size:calc(11.5*var(--gk));max-width:calc(190*var(--gk))}
.gk-note:empty{display:none}
.gk-text{height:calc(30*var(--gk));padding:0 calc(10*var(--gk))!important;border-radius:calc(6*var(--gk))}
.gk-text:hover:not(:disabled){background:var(--muted)}
.gk-text:disabled{color:var(--muted-foreground);opacity:.6;cursor:default}
.gk-ctrl{display:flex;flex-direction:column}
.gk-ctrl button{position:relative;width:32px;height:32px;display:grid;place-items:center}
.gk-ctrl button:hover{background:var(--muted)}
.gk-ctrl button:first-child{border-radius:calc(var(--radius,8px) + 2px) calc(var(--radius,8px) + 2px) 0 0}
.gk-ctrl button:last-child{border-radius:0 0 calc(var(--radius,8px) + 2px) calc(var(--radius,8px) + 2px)}
.gk-ctrl button:only-child{border-radius:calc(var(--radius,8px) + 2px)}
.gk-ctrl button+button{border-top:1px solid var(--border)}
.gk-ctrl svg{width:16px;height:16px}
.gk-foot{display:flex;align-items:center;gap:calc(12*var(--gk));padding:calc(5*var(--gk)) calc(5*var(--gk)) calc(5*var(--gk)) calc(12*var(--gk));max-width:calc(100vw - 40px)}
.gk-sum{display:flex;align-items:center;gap:calc(10*var(--gk));font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.gk-sum.gk-empty{color:var(--muted-foreground)}
.gk-sum .gk-area{color:var(--muted-foreground)}
.gk-ok{height:calc(30*var(--gk));padding:0 calc(16*var(--gk))!important;border-radius:calc(6*var(--gk));background:var(--primary)!important;color:var(--primary-foreground)!important;font-weight:500;flex:none}
.gk-ok:disabled{opacity:.35;cursor:default}
.gk-badge{display:flex;gap:calc(6*var(--gk));align-items:center;padding:calc(5*var(--gk)) calc(10*var(--gk))}
.gk-badge svg{width:calc(14*var(--gk));height:calc(14*var(--gk));color:var(--primary)}
.gk-tip{position:absolute;z-index:4;pointer-events:none;left:0;top:0;padding:calc(4*var(--gk)) calc(8*var(--gk));border-radius:calc(6*var(--gk));background:var(--foreground);color:var(--background);white-space:nowrap;
  font-family:var(--font-sans);font-size:calc(12*var(--gk));line-height:1.45;transform:translate(16px,16px);transition:opacity .12s;box-shadow:0 2px 8px rgba(0,0,0,.2)}
.gk-tip.gk-off,.gk-tip:empty{opacity:0}
.gk-tip.gk-left{transform:translate(calc(-100% - 14px),16px)}.gk-tip.gk-up{transform:translate(16px,calc(-100% - 14px))}.gk-tip.gk-left.gk-up{transform:translate(calc(-100% - 14px),calc(-100% - 14px))}
.gk-tip b{font-weight:600;font-variant-numeric:tabular-nums}
.gk-tip span{opacity:.72}
.maplibregl-canvas:focus,.maplibregl-canvas:focus-visible{outline:none}`;
  const svg = (d) => `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const ICON = {
    select: svg('<path d="M5 3.5 15 9.2l-4.4 1.2 2.6 4.6-1.9 1.1-2.6-4.6L5.5 14.6Z"/>'),
    rectangle: svg('<rect x="3.5" y="5" width="13" height="10" rx="1.2"/>'),
    polygon: svg('<path d="M6 4h7.5l3 6.5-4 5.5H5l-1.5-7Z"/>'),
    point: svg('<circle cx="10" cy="10" r="5.5"/><circle cx="10" cy="10" r="2.2" fill="currentColor" stroke="none"/>'),
    undo: svg('<path d="M7 5 3.5 8.5 7 12"/><path d="M3.5 8.5h8.5a4.5 4.5 0 0 1 0 9H9"/>'),
    redo: svg('<path d="M13 5l3.5 3.5L13 12"/><path d="M16.5 8.5H8a4.5 4.5 0 0 0 0 9h3"/>'),
    remove: svg('<path d="M4 6h12M8 6V4.5h4V6M5.5 6l.7 10h7.6l.7-10"/>'),
    plus: svg('<path d="M10 4.5v11M4.5 10h11"/>'),
    minus: svg('<path d="M4.5 10h11"/>'),
    full: svg('<path d="M4 8V4h4M12 4h4v4M16 12v4h-4M8 16H4v-4"/>'),
    check: svg('<path d="M4.5 10.5 8.5 14.5 15.5 6"/>'),
    chevron: svg('<path d="M6 8l4 4 4-4"/>'),
  };

  let used = false;

  /**
   * What both lay over the map, once it has loaded: zoom and full screen, the tip at the pointer, the summary and the
   * confirm button, a badge once answered. `onReady(welcome)` runs when the chat has said whether this is the full
   * screen frame and handed what the other frame drew.
   */
  const frame = (map, onReady) => {
    if (!document.getElementById('gk-style')) {
      const style = document.createElement('style');
      style.id = 'gk-style';
      style.textContent = STYLE;
      document.head.append(style);
    }
    const panel = (className, html, position) => {
      const element = document.createElement('div');
      element.className = `maplibregl-ctrl gk-panel ${className}`;
      element.innerHTML = html;
      map.addControl({ onAdd: () => element, onRemove: () => element.remove() }, position);
      return element;
    };
    // The page's own zoom buttons, when it added MapLibre's, stand: a second pair would only crowd the corner.
    // SAFETY: _controls is MapLibre's list of added controls; without it the kit adds its own pair.
    const zoomed = (map._controls ?? []).some((control) => control instanceof maplibregl.NavigationControl);
    const ctrl = panel('gk-ctrl', `${zoomed ? '' : `<button data-z="in" data-label="${T.zoomIn}">${ICON.plus}</button><button data-z="out" data-label="${T.zoomOut}">${ICON.minus}</button>`}<button data-z="full" data-label="${T.fullscreen}">${ICON.full}</button>`, 'top-right');
    ctrl.onclick = (e) => {
      const z = e.target.closest('button')?.dataset.z;
      if (z === 'in') map.zoomIn();
      if (z === 'out') map.zoomOut();
      if (z === 'full') post({ type: 'geocode/fullscreen' });
    };
    const badge = panel('gk-badge gk-hidden', `${ICON.check}${T.answered}`, 'top-left');
    const foot = panel('gk-foot', '<span class="gk-sum gk-empty"></span><button class="gk-ok" disabled></button>', 'bottom-right');
    foot.querySelector('.gk-ok').textContent = T.confirm;
    const tip = document.createElement('div');
    tip.className = 'gk-tip gk-off';
    map.getContainer().append(tip);
    map.getCanvasContainer().addEventListener('mouseleave', () => tip.classList.add('gk-off'));
    // A click no longer zooms in two steps, nor does the right button turn the map: both draw. ⇧ with a click adds
    // to the selection rather than zooming to a box. The wheel zooms with ⌘ (Ctrl on Windows) held, so scrolling the
    // chat passes over.
    map.doubleClickZoom.disable();
    map.dragRotate.disable();
    map.touchZoomRotate.disableRotation();
    map.boxZoom.disable();
    map.scrollZoom.enable();
    map.cooperativeGestures.enable();
    map.getCanvasContainer().addEventListener('contextmenu', (e) => e.preventDefault());
    shared.welcome = (welcome) => {
      shared.welcome = null;
      // Full screen: the map grows to fill the window, and the wheel zooms freely.
      if (welcome.contained) {
        ctrl.querySelector('[data-z=full]').remove();
        map.cooperativeGestures.disable();
        const container = map.getContainer();
        const rest = document.documentElement.scrollHeight - container.offsetHeight;
        // Room for the full-screen view's own title and margins, set in the app's rem.
        const chrome = 120 * ((Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--oc-rem')) || 16) / 16);
        container.style.height = `${Math.max(container.offsetHeight, welcome.height - rest - chrome)}px`;
        map.resize();
      }
      onReady(welcome);
    };
    post({ type: 'geocode/draw-hello' });
    const showTip = (point, html) => {
      tip.innerHTML = html || '';
      tip.classList.toggle('gk-off', !html || !point);
      if (!html || !point) return;
      const box = map.getContainer();
      tip.style.left = `${point.x}px`;
      tip.style.top = `${point.y}px`;
      tip.classList.toggle('gk-left', point.x + 16 + tip.offsetWidth > box.clientWidth - 8);
      // Clear of the foot, above the credits in the bottom corner, while it shows.
      const floor = foot.offsetHeight > 0 ? foot.getBoundingClientRect().top - box.getBoundingClientRect().top - 8 : box.clientHeight - 8;
      tip.classList.toggle('gk-up', point.y + 16 + tip.offsetHeight > floor);
    };
    return { panel, foot, sum: foot.querySelector('.gk-sum'), ok: foot.querySelector('.gk-ok'), badge, showTip };
  };

  /**
   * Sends the answer as a page's own button would. Why it did not go stays in the footer until the next change.
   * `ui.render` redraws what holds the footer.
   */
  const submit = (ui, data, summary, done) => {
    const words = summary.length > config.summaryLimit ? `${summary.slice(0, config.summaryLimit - 1)}…` : summary;
    ui.busy = true;
    ui.ok.disabled = true;
    // SAFETY: openchamber is upstream's answer script in every page the chat draws (components/chat/message/parts/htmlRender.ts).
    window.openchamber.submit(data, words).then(() => {
      ui.busy = false;
      done();
    }, (error) => {
      ui.busy = false;
      ui.note = asked.waiting ? String(error?.message ?? error) : T.notWaiting;
      ui.render();
    });
  };
  /** The footer: what is drawn or selected, or why the last answer did not go. */
  const showFoot = (ui, html, empty, ready) => {
    if (ui.busy) return;
    ui.sum.innerHTML = ui.note ? escape(ui.note) : html;
    ui.sum.classList.toggle('gk-empty', empty || !!ui.note);
    ui.ok.disabled = !ready;
  };

  /** Whether one more answer still fits what the chat takes; the footer says so when it does not. */
  const fits = (data) => JSON.stringify(data).length <= config.answerLimit;

  const once = (name) => {
    if (!used) return (used = true);
    report(fill(T.onePerPage, { name }));
    return false;
  };

  // geocode.draw
  const draw = (map, options) => {
    if (!once('geocode.draw')) return;
    // The name the agent is taught for the tools it offers (agent-tool/runtime.ts).
    const wanted = options?.shapes;
    const named = (Array.isArray(wanted) ? wanted : []).filter((tool, i, all) => DRAW_TOOLS.includes(tool) && all.indexOf(tool) === i);
    const drawTools = named.length ? named : DRAW_TOOLS;
    // A class is its name; one written as an object, as a style's class often is, goes by its name or label.
    const given = (Array.isArray(options?.classes) ? options.classes : [])
      .map((c) => (Object(c) === c ? c.name ?? c.label : c))
      .filter((c) => c !== undefined && c !== null && c !== '')
      .map(String);
    const classes = given.length ? given : null;
    map.once('load', () => drawOn(map, drawTools, classes));
  };

  const drawOn = (map, drawTools, classes) => {
    const ui = frame(map, (welcome) => {
      if (welcome.state?.kind === 'draw') take(welcome.state, true);
      render();
    });
    const tools = ['select', ...drawTools];
    const panel = ui.panel('gk-tools', `<div class="gk-row">${tools.map((t) => `<button class="gk-tool" data-tool="${t}" data-label="${T.tools[t]}">${ICON[t]}</button>`).join('')}<span class="gk-vr"></span>`
      + `<button class="gk-tool" data-act="undo" data-label="${T.undo} ${MOD}Z">${ICON.undo}</button><button class="gk-tool" data-act="redo" data-label="${T.redo} ${MOD}${SHIFT}Z">${ICON.redo}</button><button class="gk-tool" data-act="remove">${ICON.remove}</button></div>`
      + (classes ? `<div class="gk-classes${classes.length > 5 ? ' gk-compact' : ''}">${classes.length > 5 ? `<button class="gk-class gk-current"><i></i><span></span><b></b>${ICON.chevron}</button>` : ''}`
        + `<div class="gk-list">${classes.map((c, i) => `<button class="gk-class" data-cls="${i}"><i></i><span>${escape(c)}</span><b></b></button>`).join('')}</div><div class="gk-note"></div></div>` : ''), 'top-left');
    let tool = drawTools[0], cls = 0, feats = [], undos = [], redos = [], active = null, sel = new Set(), cursor = null, pointer = null, hover = null, nextId = 1, colors = theme();
    let answered = asked.answer !== null && asked.answer !== undefined;

    const rectRing = ([x1, y1], [x2, y2]) => {
      const w = Math.min(x1, x2), e = Math.max(x1, x2), s = Math.min(y1, y2), n = Math.max(y1, y2);
      return [[w, s], [e, s], [e, n], [w, n], [w, s]];
    };
    const geometry = (f) => (f.kind === 'point'
      ? { type: 'Point', coordinates: f.coords }
      : { type: 'Polygon', coordinates: [f.kind === 'rectangle' ? rectRing(f.coords[0], f.coords[1]) : [...f.coords, f.coords[0]]] });
    const colorOf = (i) => colors.series[classes ? i % colors.series.length : 0];
    const areaOf = (f) => (f.kind === 'point' ? 0 : ringArea(geometry(f).coordinates[0]));
    const near = (ll, point) => {
      const p = map.project(ll);
      return Math.hypot(p.x - point.x, p.y - point.y) < 12;
    };
    const at = (e) => [r6(e.lngLat.lng), r6(e.lngLat.lat)];
    const data = () => ({ type: 'FeatureCollection', features: feats.map((f) => ({ type: 'Feature', properties: classes ? { class: classes[f.cls] } : {}, geometry: geometry(f) })) });

    const EMPTY = { type: 'FeatureCollection', features: [] };
    map.addSource('geocode-draw', { type: 'geojson', data: EMPTY });
    map.addSource('geocode-draw-live', { type: 'geojson', data: EMPTY });
    const isPolygon = ['==', ['geometry-type'], 'Polygon'], isPoint = ['==', ['geometry-type'], 'Point'];
    const isSel = ['==', ['get', 'sel'], 1], isHover = ['==', ['get', 'hover'], 1], part = (name) => ['==', ['get', 'part'], name];
    const layers = [
      { id: 'geocode-draw-fill', type: 'fill', source: 'geocode-draw', filter: isPolygon, paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['case', isSel, 0.42, isHover, 0.34, 0.24] } },
      { id: 'geocode-draw-casing', type: 'line', source: 'geocode-draw', filter: isPolygon, layout: { 'line-join': 'round' }, paint: { 'line-width': ['case', isSel, 7.5, 5.5], 'line-opacity': 0.9 } },
      { id: 'geocode-draw-line', type: 'line', source: 'geocode-draw', filter: isPolygon, layout: { 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['case', isSel, 3.5, isHover, 3, 2.5] } },
      { id: 'geocode-draw-ring', type: 'circle', source: 'geocode-draw', filter: ['all', isPoint, ['any', isSel, isHover]], paint: { 'circle-color': ['get', 'color'], 'circle-opacity': ['case', isSel, 0.4, 0.22], 'circle-radius': 14 } },
      { id: 'geocode-draw-point', type: 'circle', source: 'geocode-draw', filter: isPoint, paint: { 'circle-color': ['get', 'color'], 'circle-radius': ['case', isSel, 7.5, 6.5], 'circle-stroke-color': '#fff', 'circle-stroke-width': ['case', isSel, 3, 2.5] } },
      { id: 'geocode-draw-vertex', type: 'circle', source: 'geocode-draw-live', filter: part('selected'), paint: { 'circle-color': '#fff', 'circle-radius': 3.5, 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 2 } },
      { id: 'geocode-draw-live-fill', type: 'fill', source: 'geocode-draw-live', filter: part('fill'), paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.18 } },
      { id: 'geocode-draw-live-casing', type: 'line', source: 'geocode-draw-live', filter: part('edge'), layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-width': 5.5, 'line-opacity': 0.9 } },
      { id: 'geocode-draw-live-edge', type: 'line', source: 'geocode-draw-live', filter: part('edge'), layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 2.5 } },
      { id: 'geocode-draw-live-rubber', type: 'line', source: 'geocode-draw-live', filter: part('rubber'), paint: { 'line-color': ['get', 'color'], 'line-width': 2, 'line-dasharray': [2, 2] } },
      { id: 'geocode-draw-live-vertex', type: 'circle', source: 'geocode-draw-live', filter: part('vertex'), paint: { 'circle-color': ['case', ['==', ['get', 'first'], 1], ['get', 'color'], '#fff'], 'circle-radius': ['case', ['==', ['get', 'first'], 1], 7, 4.5], 'circle-stroke-color': ['case', ['==', ['get', 'first'], 1], '#fff', ['get', 'color']], 'circle-stroke-width': 2 } },
    ];
    layers.forEach((layer) => map.addLayer(layer));
    const paintHalo = () => ['geocode-draw-casing', 'geocode-draw-live-casing'].forEach((id) => map.setPaintProperty(id, 'line-color', colors.halo));
    paintHalo();
    themed.add(() => {
      colors = theme();
      paintHalo();
      render();
    });

    const open = () => !answered && asked.waiting;
    ui.render = () => render();
    const counted = () => (classes
      ? classes.map((_, i) => [i, feats.filter((f) => f.cls === i).length])
      : drawTools.map((k) => [k, feats.filter((f) => f.kind === k).length])).filter(([, n]) => n);
    const totalArea = () => feats.reduce((s, f) => s + areaOf(f), 0);
    const areaText = () => (totalArea() > 0 ? fill(T.about, { value: fmtArea(totalArea()) }) : '');
    const summary = () => [counted().map(([k, n]) => (classes ? `${classes[k]} ${n}` : fill(T.count[k][n === 1 ? 0 : 1], { n }))).join(T.and), areaText()].filter(Boolean).join(' · ');

    const tipHtml = () => {
      if (answered || !asked.waiting || !cursor) return '';
      if (tool === 'select') {
        if (hover !== null) return `<span>${fill(sel.has(hover) ? T.tips.selected : T.tips.select, { shift: SHIFT })}</span>`;
        return sel.size ? '' : `<span>${fill(T.tips.selectIdle, { mod: MOD })}</span>`;
      }
      if (active?.kind === 'rectangle') {
        const [a] = active.pts;
        const w = distance([a[0], cursor[1]], cursor), h = distance(a, [a[0], cursor[1]]);
        return `<b>${fmtLength(w)} × ${fmtLength(h)} · ${fmtArea(ringArea(rectRing(a, cursor)))}</b><br><span>${T.tips.rectangleEnd}</span>`;
      }
      if (active?.kind === 'polygon') {
        const closing = active.pts.length >= 3 && near(active.pts[0], pointer);
        const ring = closing ? active.pts : [...active.pts, cursor];
        const measure = ring.length >= 3 ? fmtArea(ringArea([...ring, ring[0]])) : fmtLength(distance(active.pts[active.pts.length - 1], cursor));
        return `<b>${measure}</b><br><span>${closing ? T.tips.close : active.pts.length >= 3 ? T.tips.finish : T.tips.add}</span>`;
      }
      return `<span>${classes ? `${escape(classes[cls])} · ` : ''}${T.tips.start[tool]}</span>`;
    };

    function render() {
      map.getSource('geocode-draw').setData({ type: 'FeatureCollection', features: feats.map((f) => ({ type: 'Feature', properties: { fid: f.id, color: colorOf(f.cls), sel: sel.has(f.id) ? 1 : 0, hover: f.id === hover ? 1 : 0 }, geometry: geometry(f) })) });
      const live = [];
      const add = (color, name, geom, extra) => live.push({ type: 'Feature', properties: { color, part: name, ...extra }, geometry: geom });
      for (const f of feats) if (sel.has(f.id) && f.kind !== 'point') geometry(f).coordinates[0].slice(0, -1).forEach((p) => add(colorOf(f.cls), 'selected', { type: 'Point', coordinates: p }));
      if (active) {
        const color = colorOf(cls), pts = active.pts;
        if (active.kind === 'rectangle' && cursor) {
          const ring = rectRing(pts[0], cursor);
          add(color, 'fill', { type: 'Polygon', coordinates: [ring] });
          add(color, 'edge', { type: 'LineString', coordinates: ring });
        }
        if (active.kind === 'polygon') {
          if (cursor && pts.length >= 2) add(color, 'fill', { type: 'Polygon', coordinates: [[...pts, cursor, pts[0]]] });
          if (pts.length >= 2) add(color, 'edge', { type: 'LineString', coordinates: pts });
          if (cursor) add(color, 'rubber', { type: 'LineString', coordinates: pts.length >= 2 ? [pts[pts.length - 1], cursor, pts[0]] : [pts[0], cursor] });
          pts.forEach((p, i) => add(color, 'vertex', { type: 'Point', coordinates: p }, { first: i === 0 && pts.length >= 3 ? 1 : 0 }));
        }
      }
      map.getSource('geocode-draw-live').setData({ type: 'FeatureCollection', features: live });
      ui.showTip(pointer, tipHtml());
      // A page no longer waiting, and not answered here: the map stays, the tools go.
      const editable = open();
      panel.classList.toggle('gk-hidden', !editable);
      ui.foot.classList.toggle('gk-hidden', !editable);
      ui.badge.classList.toggle('gk-hidden', !answered);
      const sending = fits(data());
      showFoot(ui, !feats.length ? (classes ? T.emptyClasses : T.empty)
        : !sending ? T.tooMuch
          : (classes ? `<span>${fill(T.total, { n: feats.length })}</span>` : `<span>${escape(counted().map(([k, n]) => fill(T.count[k][n === 1 ? 0 : 1], { n })).join(T.and))}</span>`) + (areaText() ? `<span class="gk-area">${areaText()}</span>` : ''),
      !feats.length || !sending, feats.length > 0 && !active && sending);
      panel.querySelectorAll('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === tool)));
      // With shapes selected, a class is theirs; otherwise it is the one the next shape is drawn in.
      const shown = sel.size ? new Set(feats.filter((f) => sel.has(f.id)).map((f) => f.cls)) : new Set([cls]);
      panel.querySelectorAll('[data-cls]').forEach((b) => {
        const i = Number(b.dataset.cls);
        b.setAttribute('aria-pressed', String(shown.has(i)));
        b.style.setProperty('--c', colorOf(i));
        b.querySelector('b').textContent = feats.filter((f) => f.cls === i).length || '';
      });
      const current = panel.querySelector('.gk-current');
      if (current) {
        const only = shown.size === 1 ? [...shown][0] : null;
        current.style.setProperty('--c', only === null ? 'transparent' : colorOf(only));
        current.querySelector('span').textContent = only === null ? T.severalClasses : classes[only];
        current.querySelector('b').textContent = only === null ? '' : feats.filter((f) => f.cls === only).length || '';
      }
      const note = panel.querySelector('.gk-note');
      if (note) note.textContent = sel.size ? fill(T.classNote, { n: sel.size }) : '';
      panel.querySelector('[data-act=undo]').disabled = !active && !undos.length;
      panel.querySelector('[data-act=redo]').disabled = !redos.length;
      const remove = panel.querySelector('[data-act=remove]');
      remove.disabled = !sel.size;
      remove.dataset.label = sel.size ? `${fill(T.remove, { n: sel.size })} ${DELETE}` : T.removeNone;
      map.getCanvas().style.cursor = !editable ? '' : tool === 'select' ? (hover !== null ? 'pointer' : 'default') : 'crosshair';
    }

    // What the other frame of this page needs to go on from here: in the chat and full screen, the same drawing.
    const share = () => post({ type: 'geocode/draw-state', state: { kind: 'draw', feats, nextId, tool, cls, active: active && { kind: active.kind, pts: active.pts }, view: { center: map.getCenter().toArray(), zoom: map.getZoom() } } });
    const take = (state, withView) => {
      feats = state.feats;
      nextId = state.nextId;
      tool = tools.includes(state.tool) ? state.tool : tool;
      cls = state.cls;
      active = state.active;
      sel = new Set();
      if (withView) map.jumpTo(state.view);
    };
    shared.onSync = (state) => {
      if (state?.kind !== 'draw') return;
      take(state, false);
      render();
    };

    // Every change to the shapes can be undone: drawing, deleting, a class changed.
    const change = (fn) => {
      undos.push(JSON.stringify(feats));
      redos = [];
      fn();
    };
    const commit = (f) => change(() => feats.push({ ...f, id: nextId++, cls }));
    const hit = (p) => map.queryRenderedFeatures([[p.x - 5, p.y - 5], [p.x + 5, p.y + 5]], { layers: ['geocode-draw-point', 'geocode-draw-line', 'geocode-draw-fill'] })[0]?.properties.fid ?? null;
    const finishPolygon = () => {
      if (active?.kind !== 'polygon' || active.pts.length < 3) return;
      commit({ kind: 'polygon', coords: active.pts });
      active = null;
    };
    const removeSelected = () => {
      if (!sel.size) return;
      change(() => (feats = feats.filter((f) => !sel.has(f.id))));
      sel = new Set();
    };
    const restore = (from, to) => {
      if (!from.length) return;
      to.push(JSON.stringify(feats));
      feats = JSON.parse(from.pop());
      sel = new Set([...sel].filter((id) => feats.some((f) => f.id === id)));
    };
    const undo = () => {
      if (active?.kind === 'polygon' && active.pts.length > 1) active.pts.pop();
      else if (active) active = null;
      else restore(undos, redos);
    };
    const setTool = (t) => {
      tool = t;
      active = null;
      hover = null;
      if (t !== 'select') sel = new Set();
    };
    const changed = () => {
      ui.note = null;
      render();
      share();
    };

    map.on('click', (e) => {
      if (!open()) return;
      if (tool === 'select') {
        const h = hit(e.point);
        if (h === null) {
          if (!e.originalEvent.shiftKey) sel = new Set();
        } else if (e.originalEvent.shiftKey) {
          sel = new Set(sel);
          if (sel.has(h)) sel.delete(h);
          else sel.add(h);
        } else sel = new Set([h]);
        return render();
      }
      if (active?.kind === 'rectangle') {
        const p = map.project(active.pts[0]);
        if (Math.abs(p.x - e.point.x) < 4 || Math.abs(p.y - e.point.y) < 4) return;
        commit({ kind: 'rectangle', coords: [active.pts[0], at(e)] });
        active = null;
      } else if (active?.kind === 'polygon') {
        if (active.pts.length >= 3 && near(active.pts[0], e.point)) finishPolygon();
        else active.pts.push(at(e));
      } else if (tool === 'point') commit({ kind: 'point', coords: at(e) });
      else active = { kind: tool, pts: [at(e)] };
      changed();
    });
    // The right button ends the polygon in hand, as in QGIS; one of fewer than three vertices goes.
    map.on('contextmenu', () => {
      if (!open() || active?.kind !== 'polygon') return;
      if (active.pts.length >= 3) finishPolygon();
      else active = null;
      changed();
    });
    map.on('mousemove', (e) => {
      if (!open()) return;
      cursor = at(e);
      pointer = e.point;
      hover = tool === 'select' ? hit(e.point) : null;
      render();
    });
    map.on('moveend', () => open() && share());
    window.addEventListener('keydown', (e) => {
      // Keys typed in the page's own fields are theirs, as upstream's bootstrap leaves them.
      if (!open() || e.isComposing || e.target.isContentEditable || e.target.closest?.('input,textarea,select')) return;
      const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
      if (mod && (key === 'y' || (key === 'z' && e.shiftKey))) {
        e.preventDefault();
        if (!active) restore(redos, undos);
      } else if (mod && key === 'z') {
        e.preventDefault();
        undo();
      } else if (mod && key === 'a') {
        e.preventDefault();
        setTool('select');
        sel = new Set(feats.map((f) => f.id));
      } else if (e.key === 'Escape') {
        if (active) active = null;
        else sel = new Set();
      } else if (e.key === 'Enter') finishPolygon();
      else if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        if (active) undo();
        else removeSelected();
      } else return;
      changed();
    });
    panel.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const classList = panel.querySelector('.gk-classes');
      if (b.classList.contains('gk-current')) return classList.classList.toggle('gk-open');
      if (b.dataset.tool) setTool(b.dataset.tool);
      if (b.dataset.cls) {
        classList.classList.remove('gk-open');
        const i = Number(b.dataset.cls);
        if (sel.size && feats.some((f) => sel.has(f.id) && f.cls !== i)) change(() => feats.forEach((f) => { if (sel.has(f.id)) f.cls = i; }));
        if (!sel.size) cls = i;
      }
      if (b.dataset.act === 'undo') undo();
      if (b.dataset.act === 'redo' && !active) restore(redos, undos);
      if (b.dataset.act === 'remove') removeSelected();
      changed();
    };
    ui.ok.onclick = () => submit(ui, data(), summary(), () => {
      answered = true;
      active = null;
      sel = new Set();
      hover = null;
      render();
    });

    // The answer drawn back: on a page loaded again, and on one answered in the other frame.
    const drawBack = () => {
      const answer = asked.answer;
      if (!Array.isArray(answer?.features) || feats.length) return;
      feats = answer.features.flatMap((f) => {
        const c = classes ? Math.max(0, classes.indexOf(f.properties?.class)) : 0;
        if (f.geometry?.type === 'Point') return [{ id: nextId++, kind: 'point', coords: f.geometry.coordinates, cls: c }];
        const ring = f.geometry?.coordinates?.[0];
        if (!Array.isArray(ring)) return [];
        const rect = ring.length === 5 && ring[0][1] === ring[1][1] && ring[1][0] === ring[2][0] && ring[2][1] === ring[3][1];
        return [{ id: nextId++, kind: rect ? 'rectangle' : 'polygon', coords: rect ? [ring[0], ring[2]] : ring.slice(0, -1), cls: c }];
      });
    };
    askers.add(() => {
      answered = asked.answer !== null && asked.answer !== undefined;
      if (answered) drawBack();
      render();
    });
    if (answered) {
      drawBack();
      const bounds = new maplibregl.LngLatBounds();
      feats.forEach((f) => (f.kind === 'point' ? [f.coords] : geometry(f).coordinates[0]).forEach((p) => bounds.extend(p)));
      if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 60, maxZoom: 15, duration: 0 });
    }
    render();
  };

  // geocode.select
  const select = (map, layerId, options) => {
    if (!once('geocode.select')) return;
    const label = options?.label === undefined || options?.label === null ? null : String(options.label);
    // A page adds its layer once its data is read, often after the map has loaded: the tools wait for it, and say so
    // when it never comes.
    map.once('load', () => {
      let late = 0;
      const attach = () => {
        const layer = map.getLayer(layerId);
        if (!layer) return false;
        map.off('styledata', attach);
        clearTimeout(late);
        selectOn(map, layerId, layer.source, label);
        return true;
      };
      if (attach()) return;
      map.on('styledata', attach);
      late = setTimeout(() => report(fill(T.noLayer, { layer: String(layerId) })), 10_000);
    });
  };

  const selectOn = (map, layerId, source, label) => {
    const ui = frame(map, (welcome) => {
      if (welcome.state?.kind === 'select') ids = welcome.state.ids;
      render();
    });
    const panel = ui.panel('gk-tools', '<button class="gk-text" data-act="clear"></button>', 'top-left');
    panel.querySelector('button').textContent = T.clear;
    let ids = [], hover = null, pointer = null, colors = theme(), missing = false;
    let answered = asked.answer !== null && asked.answer !== undefined;
    const names = new Map();
    const nameOf = (id) => names.get(id) ?? fill(T.feature, { id });
    const none = ['literal', []];
    map.addLayer({ id: 'geocode-select-fill', type: 'fill', source, filter: ['in', ['id'], none], paint: { 'fill-opacity': 0.42 } });
    map.addLayer({ id: 'geocode-select-hover', type: 'line', source, filter: ['==', ['id'], -1], layout: { 'line-join': 'round' }, paint: { 'line-width': 2 } });
    map.addLayer({ id: 'geocode-select-casing', type: 'line', source, filter: ['in', ['id'], none], layout: { 'line-join': 'round' }, paint: { 'line-width': 5.5 } });
    map.addLayer({ id: 'geocode-select-line', type: 'line', source, filter: ['in', ['id'], none], layout: { 'line-join': 'round' }, paint: { 'line-width': 2.5 } });
    // Points, which fills and lines do not draw: a ring when hovered, the series colour when selected.
    const isPoint = ['==', ['geometry-type'], 'Point'];
    map.addLayer({ id: 'geocode-select-point-hover', type: 'circle', source, filter: ['all', isPoint, ['==', ['id'], -1]], paint: { 'circle-radius': 10, 'circle-opacity': 0, 'circle-stroke-width': 2 } });
    map.addLayer({ id: 'geocode-select-point', type: 'circle', source, filter: ['all', isPoint, ['in', ['id'], none]], paint: { 'circle-radius': 7, 'circle-stroke-width': 2.5 } });
    const paint = () => {
      map.setPaintProperty('geocode-select-fill', 'fill-color', colors.series[0]);
      map.setPaintProperty('geocode-select-line', 'line-color', colors.series[0]);
      map.setPaintProperty('geocode-select-casing', 'line-color', colors.halo);
      map.setPaintProperty('geocode-select-hover', 'line-color', colors.ink);
      map.setPaintProperty('geocode-select-point', 'circle-color', colors.series[0]);
      map.setPaintProperty('geocode-select-point', 'circle-stroke-color', colors.halo);
      map.setPaintProperty('geocode-select-point-hover', 'circle-stroke-color', colors.ink);
    };
    paint();
    themed.add(() => {
      colors = theme();
      paint();
    });
    const summary = () => (ids.length ? fill(T.selected, { n: ids.length, names: ids.map(nameOf).join(T.and) }) : '');
    const open = () => !answered && asked.waiting;
    function render() {
      for (const id of ['geocode-select-fill', 'geocode-select-casing', 'geocode-select-line']) map.setFilter(id, ['in', ['id'], ['literal', ids]]);
      const hovered = !open() || hover === null ? -1 : hover;
      map.setFilter('geocode-select-hover', ['==', ['id'], hovered]);
      map.setFilter('geocode-select-point-hover', ['all', isPoint, ['==', ['id'], hovered]]);
      map.setFilter('geocode-select-point', ['all', isPoint, ['in', ['id'], ['literal', ids]]]);
      ui.showTip(pointer, !open() || hover === null ? '' : `<b>${escape(nameOf(hover))}</b><br><span>${ids.includes(hover) ? T.tips.unselectFeature : T.tips.selectFeature}</span>`);
      panel.classList.toggle('gk-hidden', !open());
      ui.foot.classList.toggle('gk-hidden', !open());
      ui.badge.classList.toggle('gk-hidden', !answered);
      const sending = fits({ ids });
      showFoot(ui, escape(!ids.length ? T.emptySelect : !sending ? T.tooMuch : summary()), !ids.length || !sending, ids.length > 0 && sending);
      panel.querySelector('button').disabled = !ids.length;
    }
    const share = () => post({ type: 'geocode/draw-state', state: { kind: 'select', ids } });
    shared.onSync = (state) => {
      if (state?.kind !== 'select') return;
      ids = state.ids;
      render();
    };
    const featureAt = (p) => {
      const f = map.queryRenderedFeatures(p, { layers: [layerId] })[0];
      if (!f) return null;
      // A feature without an id cannot be told apart from the others, nor named to the agent.
      if (f.id === undefined) {
        if (!missing) report(fill(T.noIds, { layer: layerId }));
        missing = true;
        return null;
      }
      if (label && f.properties[label] !== undefined) names.set(f.id, String(f.properties[label]));
      return f;
    };
    map.on('mousemove', (e) => {
      if (!open()) return;
      const f = featureAt(e.point);
      pointer = e.point;
      map.getCanvas().style.cursor = f ? 'pointer' : '';
      hover = f?.id ?? null;
      render();
    });
    ui.render = () => render();
    const changed = () => {
      ui.note = null;
      render();
      share();
    };
    map.on('click', (e) => {
      if (!open()) return;
      const f = featureAt(e.point);
      if (!f) return;
      ids = ids.includes(f.id) ? ids.filter((i) => i !== f.id) : [...ids, f.id];
      changed();
    });
    panel.onclick = () => {
      ids = [];
      changed();
    };
    ui.ok.onclick = () => submit(ui, { ids }, summary(), () => {
      answered = true;
      hover = null;
      render();
    });
    const drawBack = () => {
      if (!Array.isArray(asked.answer?.ids)) return;
      ids = asked.answer.ids;
      if (label) map.once('idle', () => {
        map.querySourceFeatures(source).forEach((f) => f.id !== undefined && f.properties[label] !== undefined && names.set(f.id, String(f.properties[label])));
        render();
      });
    };
    askers.add(() => {
      answered = asked.answer !== null && asked.answer !== undefined;
      if (answered) drawBack();
      render();
    });
    if (answered) drawBack();
    render();
  };

  // Whether the page waits for an answer: the bridge's line then says the user can answer in the chat instead.
  return { draw, select, waiting: () => asked.waiting };
};
