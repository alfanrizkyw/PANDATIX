/* Peta kawasan Lembah Pandawa: gambar peta yang bisa digeser & di-zoom, ikon wahana tetap berukuran sama di semua zoom. */
const PARK = {
  w: 1200, h: 896, img: '/img/peta-lembah-pandawa.jpg',
  /* x,y = titik tengah ikon pada gambar peta (1200 x 896) */
  pins: [
    { id: 'bumper-boat',     n: 1,  x: 165, y: 216, zona: 'Zona Air',        ic: 'anchor' },
    { id: 'taman-lumba',     n: 2,  x: 317, y: 278, zona: 'Zona Anak',       ic: 'paw' },
    { id: 'komidi-putar',    n: 3,  x: 459, y: 358, zona: 'Zona Keluarga',   ic: 'tent' },
    { id: 'dunia-air-cilik', n: 4,  x: 437, y: 473, zona: 'Zona Anak',       ic: 'umbrella' },
    { id: 'kapal-karam',     n: 5,  x: 230, y: 483, zona: 'Lembah Barat',    ic: 'sailboat' },
    { id: 'rumah-cermin',    n: 6,  x: 382, y: 519, zona: 'Lembah Barat',    ic: 'castle' },
    { id: 'kereta-mini',     n: 7,  x: 502, y: 617, zona: 'Zona Keluarga',   ic: 'train' },
    { id: 'flying-fox',      n: 8,  x: 622, y: 225, zona: 'Punggungan Atas', ic: 'zap' },
    { id: 'ombak-raksasa',   n: 9,  x: 872, y: 171, zona: 'Zona Adrenalin',  ic: 'rocket' },
    { id: 'tornado-air',     n: 10, x: 981, y: 403, zona: 'Zona Air',        ic: 'tornado' },
    { id: 'kolam-ombak',     n: 11, x: 796, y: 563, zona: 'Zona Air',        ic: 'waves' },
    { id: 'seluncur-naga',   n: 12, x: 884, y: 535, zona: 'Zona Air',        ic: 'droplets' },
    { id: 'bianglala',       n: 13, x: 959, y: 697, zona: 'Punggungan Atas', ic: 'ferris' }
  ]
};
const PARK_COL = { Ekstrem: '#C7372F', Air: '#13809F', Santai: '#1B6B44', Anak: '#8B5E3C' };
const PARK_IC = {
  rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
  sailboat: '<path d="M22 18H2a4 4 0 0 0 4 4h12a4 4 0 0 0 4-4Z"/><path d="M21 14 10 2 3 14h18Z"/><path d="M10 2v16"/>',
  zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  waves: '<path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/>',
  droplets: '<path d="M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.1 3 12.25c0 2.22 1.8 4.05 4 4.05z"/><path d="M12.56 6.6A10.97 10.97 0 0 0 14 3.02c.5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a6.98 6.98 0 0 1-11.91 4.97"/>',
  tornado: '<path d="M21 4H3"/><path d="M18 8H6"/><path d="M19 12H9"/><path d="M16 16h-6"/><path d="M11 20H9"/>',
  castle: '<path d="M22 20v-9H2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2Z"/><path d="M18 11V4H6v7"/><path d="M15 22v-4a3 3 0 0 0-3-3v0a3 3 0 0 0-3 3v4"/><path d="M22 11V9"/><path d="M2 11V9"/><path d="M6 4V2"/><path d="M18 4V2"/><path d="M10 4V2"/><path d="M14 4V2"/>',
  train: '<path d="M8 3.1V7a4 4 0 0 0 8 0V3.1"/><path d="m9 15-1-1"/><path d="m15 15 1-1"/><path d="M9 19c-2.8 0-5-2.2-5-5v-4a8 8 0 0 1 16 0v4c0 2.8-2.2 5-5 5Z"/><path d="m8 19-2 3"/><path d="m16 19 2 3"/>',
  paw: '<circle cx="11" cy="4" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="20" cy="16" r="2"/><path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z"/>',
  ferris: '<circle cx="12" cy="12" r="2"/><path d="M12 2v4"/><path d="m6.8 15-3.5 2"/><path d="m20.7 7-3.5 2"/><path d="M6.8 9 3.3 7"/><path d="m20.7 17-3.5-2"/><path d="m9 22 3-8 3 8"/><path d="M8 22h8"/><path d="M18 18.7a9 9 0 1 0-12 0"/>',
  anchor: '<path d="M12 22V8"/><path d="M5 12H2a10 10 0 0 0 20 0h-3"/><circle cx="12" cy="5" r="3"/>',
  tent: '<path d="M3.5 21 14 3"/><path d="M20.5 21 10 3"/><path d="M15.5 21 12 15l-3.5 6"/><path d="M2 21h20"/>',
  umbrella: '<path d="M22 12a10.06 10.06 1 0 0-20 0Z"/><path d="M12 12v8a2 2 0 0 0 4 0"/><path d="M12 2v1"/>'
};
const compactMap = () => window.matchMedia('(max-width:719px)').matches;
const parkPin = id => PARK.pins.find(p => p.id === id);
const isEN = () => window.LANG === 'en';
const tP = (id, en) => isEN() ? en : id;
const pinName = w => w ? (window.PTX ? window.PTX.wn(w) : w.nama) : '';
const parkIcon = k => `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PARK_IC[k] || ''}</svg>`;

/* HTML peta: gambar + ikon wahana. Posisi geser/zoom diatur parkMount(). */
function parkMapHTML(o) {
  const mine = new Set(o.mine || []), used = new Set(o.used || []), wahana = o.wahana || [];
  const pins = PARK.pins.map(p => {
    const w = wahana.find(x => x.id === p.id), col = PARK_COL[(w || {}).kategori] || '#1B6B44';
    const cls = 'pm-pin' + (mine.has(p.id) ? ' mine' : '') + (used.has(p.id) ? ' used' : '') + (o.sel === p.id ? ' sel' : '');
    return `<button type="button" class="${cls}" data-id="${p.id}" style="left:${p.x}px;top:${p.y}px;--c:${col}" aria-label="${(pinName(w) || p.id).replace(/"/g, '&quot;')}" onclick="pickPin('${p.id}')">${parkIcon(p.ic)}</button>`;
  }).join('');
  return `<div class="pm-view" tabindex="0" role="group" aria-label="${tP('Peta kawasan Lembah Pandawa. Geser untuk melihat sekeliling, ketuk ikon untuk melihat wahana.', 'Pandawa Valley map. Drag to look around, tap an icon to see the ride.')}">
  <div class="pm-stage" style="width:${PARK.w}px;height:${PARK.h}px"><img src="${PARK.img}" width="${PARK.w}" height="${PARK.h}" alt="" draggable="false">${pins}</div>
  <div class="pm-zoom"><button type="button" data-z="1" aria-label="${tP('Perbesar', 'Zoom in')}">+</button><button type="button" data-z="-1" aria-label="${tP('Perkecil', 'Zoom out')}">&minus;</button></div></div>`;
}

/* posisi terakhir tiap peta (tab tiket / modal) supaya tidak melompat saat layar digambar ulang */
const PM_KEEP = { tab: null, modal: null };

/* geser 1 jari / mouse, cubit 2 jari, tombol +/-, Ctrl+scroll, panah keyboard */
function parkMount(view, selId) {
  if (!view || view._pm) return;
  const stage = view.querySelector('.pm-stage'), key = view.closest('#parkBody') ? 'modal' : 'tab';
  const st = view._pm = { s: 1, x: 0, y: 0 };
  const pts = new Map();
  let drag = null, pinch = null, moved = false, ready = false;
  const lim = () => { const vw = view.clientWidth, vh = view.clientHeight, smin = Math.max(vw / PARK.w, vh / PARK.h); return { vw, vh, smin, smax: Math.max(smin * 3.4, 1.1) } };
  const apply = anim => {
    const { vw, vh } = lim();
    st.x = Math.min(0, Math.max(vw - PARK.w * st.s, st.x)); st.y = Math.min(0, Math.max(vh - PARK.h * st.s, st.y));
    stage.style.transition = anim ? 'transform .34s cubic-bezier(.22,.9,.3,1)' : 'none';
    stage.style.transform = `translate(${st.x}px,${st.y}px) scale(${st.s})`;
    stage.style.setProperty('--inv', (1 / st.s).toFixed(4));
    PM_KEEP[key] = { s: st.s, x: st.x, y: st.y };
  };
  const zoomTo = (ns, px, py, anim) => {
    const { smin, smax } = lim(); ns = Math.min(smax, Math.max(smin, ns));
    const k = ns / st.s; st.x = px - (px - st.x) * k; st.y = py - (py - st.y) * k; st.s = ns; apply(anim);
  };
  const local = e => { const r = view.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } };
  const init = () => {
    const { vw, vh, smin, smax } = lim(), k = PM_KEEP[key];
    if (k) { st.s = Math.min(smax, Math.max(smin, k.s)); st.x = k.x; st.y = k.y }
    else {
      st.s = Math.min(smax, Math.max(smin, vw / 520));
      const p = parkPin(selId), cx = p ? p.x : PARK.w * .5, cy = p ? p.y : PARK.h * .45;
      st.x = vw / 2 - cx * st.s; st.y = vh / 2 - cy * st.s;
    }
    apply(false);
  };
  /* peta baru punya ukuran setelah tampil (modal), jadi inisialisasi menunggu ukuran nyata */
  new ResizeObserver(() => {
    if (!lim().vw) return;
    if (!ready) { ready = true; init() } else { const { smin, smax } = lim(); st.s = Math.min(smax, Math.max(smin, st.s)); apply(false) }
  }).observe(view);

  view.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) { moved = false; drag = { x0: e.clientX, y0: e.clientY, sx: st.x, sy: st.y } }
    else if (pts.size === 2) {
      const [a, b] = [...pts.values()]; drag = null; moved = true;
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s: st.s };
    }
  });
  view.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size >= 2 && pinch) {
      const [a, b] = [...pts.values()], r = view.getBoundingClientRect();
      zoomTo(pinch.s * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top, false);
    } else if (drag) {
      const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
      if (!moved && Math.hypot(dx, dy) > 6) { moved = true; view.classList.add('drag'); try { view.setPointerCapture(e.pointerId) } catch (_) { } }
      if (moved) { st.x = drag.sx + dx; st.y = drag.sy + dy; apply(false) }
    }
  });
  const up = e => {
    if (!pts.delete(e.pointerId)) return;
    if (pts.size < 2) pinch = null;
    if (pts.size === 1) { const [p] = [...pts.values()]; drag = { x0: p.x, y0: p.y, sx: st.x, sy: st.y } }
    if (!pts.size) { drag = null; view.classList.remove('drag') }
  };
  view.addEventListener('pointerup', up);
  view.addEventListener('pointercancel', up);
  /* setelah menggeser, ketukan yang menyusul tidak boleh ikut memilih ikon */
  view.addEventListener('click', e => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false } }, true);
  view.addEventListener('wheel', e => { if (!(e.ctrlKey || e.metaKey)) return; e.preventDefault(); const p = local(e); zoomTo(st.s * Math.exp(-e.deltaY * .0025), p.x, p.y, false) }, { passive: false });
  view.addEventListener('dblclick', e => { if (e.target.closest('.pm-pin, .pm-zoom')) return; const p = local(e); zoomTo(st.s * 1.7, p.x, p.y, true) });
  view.querySelectorAll('.pm-zoom button').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation(); const { vw, vh } = lim(); zoomTo(st.s * (b.dataset.z === '1' ? 1.5 : 1 / 1.5), vw / 2, vh / 2, true);
  }));
  view.addEventListener('keydown', e => {
    if (e.target !== view) return;
    const step = 80, { vw, vh } = lim(), m = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
    if (m) { e.preventDefault(); st.x += m[0]; st.y += m[1]; apply(true) }
    else if (e.key === '+' || e.key === '=') zoomTo(st.s * 1.4, vw / 2, vh / 2, true);
    else if (e.key === '-') zoomTo(st.s / 1.4, vw / 2, vh / 2, true);
  });
  /* dipakai pickPin: kalau ikon terpilih dekat tepi/di luar layar, peta digeser pelan ke arahnya */
  view._pmFocus = id => {
    const p = parkPin(id), { vw, vh } = lim(); if (!p || !vw) return;
    const sx = st.x + p.x * st.s, sy = st.y + p.y * st.s, m = 56;
    if (sx < m || sx > vw - m || sy < m || sy > vh - m) { st.x = vw / 2 - p.x * st.s; st.y = vh / 2 - p.y * st.s; apply(true) }
  };
}
