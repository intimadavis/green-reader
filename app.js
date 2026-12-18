'use strict';
/* Green Reader — personal lidar putt reader.
   Greens are built into the app (data/willow-creek.js) from public data:
   USGS 3DEP lidar elevation (public domain) and OpenStreetMap green outlines (ODbL). No API key, no downloads. */

const ROOT = document.body.dataset.root || '';
const SLUG = (window.COURSE && window.COURSE.slug) || 'willow-creek';
const LS = {stimp: 'gr.stimp', mode: 'gr.mode', hole: 'gr.hole.' + SLUG};
const COURSES = [
  ['willow-creek', 'Willow Creek Golf Club', 'Knoxville · 18 greens'], ['fox-den', 'Fox Den Country Club', 'Farragut · 18 greens'],
  ['dead-horse-lake', 'Dead Horse Lake Golf Course', 'Knoxville · 18 greens'], ['egwani-farms', 'Egwani Farms Golf Course', 'Rockford · 18 greens'],
  ['toqua', 'Toqua Golf Course', 'Loudon · 18 greens']
];
const D2R = Math.PI / 180, CM_PER_IN = 2.54, M_PER_FT = 0.3048, CUP_M = 0.108;
/* remove anything the old GolfKit version stored (API key, downloaded greens) */
try { for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k && (k === 'gr.key' || k === 'gr.course' || k.startsWith('gr.c.'))) localStorage.removeItem(k); } } catch (e) {}
const ls = {get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} }};

const S = {
  course: window.COURSE, hole: null, M: null,
  mode: ls.get(LS.mode) || 'elev', arrows: true, contour: 2,
  stimp: +(ls.get(LS.stimp) || 10),
  ball: null, cup: null, place: 'ball', read: null,
  zoom: 1, tx: 0, ty: 0
};
const $ = id => document.getElementById(id);
const MODELS = {};

/* ---------------- green model ---------------- */
function bearingRad(a, b){ const dn = (b[0]-a[0])*110540, de = (b[1]-a[1])*111320*Math.cos(a[0]*D2R); return Math.atan2(de, dn); }
function sideWord(deg){ deg = ((deg % 360) + 360) % 360;
  return ['the back','the back-right','the right','the front-right','the front','the front-left','the left','the back-left'][Math.round(deg/45) % 8]; }

function buildModel(h){
  const g = h.grid, R = g.rows, C = g.columns, cse = g.cellSizeM.east, csn = g.cellSizeM.north;
  const mask = g.greenMask.map(s => Array.from(s, ch => ch === '1' ? 1 : 0));
  const raw = g.heightsCm, z = [];
  for (let r = 0; r < R; r++) { const row = new Float32Array(C);
    for (let c = 0; c < C; c++) { const inG = mask[r][c]; let s = 0, k = 0;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) { const rr = r+dr, cc = c+dc;
        if (rr < 0 || cc < 0 || rr >= R || cc >= C) continue; if (inG && !mask[rr][cc]) continue;
        const w = (dr === 0 && dc === 0) ? 2 : 1; s += raw[rr][cc]*w; k += w; }
      row[c] = s/k; }
    z.push(row); }
  const lat0 = (h.f[0]+h.b[0])/2, lng0 = (h.f[1]+h.b[1])/2, cos0 = Math.cos(lat0*D2R);
  const ab = bearingRad(h.f, h.b), ca = Math.cos(ab), sa = Math.sin(ab);
  const P = (lng, lat) => { const e = (lng-lng0)*111320*cos0, nn = (lat-lat0)*110540; return [e*ca - nn*sa, -(e*sa + nn*ca)]; };
  const cn = g.cornersLngLat, p0 = P(cn.nw[0], cn.nw[1]), pE = P(cn.ne[0], cn.ne[1]), pS = P(cn.sw[0], cn.sw[1]);
  const ex = [(pE[0]-p0[0])/C, (pE[1]-p0[1])/C], ey = [(pS[0]-p0[0])/R, (pS[1]-p0[1])/R];
  function bil(A, gx, gy){ let fx = gx-0.5, fy = gy-0.5;
    if (fx < 0) fx = 0; if (fy < 0) fy = 0; if (fx > C-1) fx = C-1; if (fy > R-1) fy = R-1;
    const c0 = Math.min(C-2, Math.floor(fx)), r0 = Math.min(R-2, Math.floor(fy)), tx = fx-c0, ty = fy-r0;
    return A[r0][c0]*(1-tx)*(1-ty) + A[r0][c0+1]*tx*(1-ty) + A[r0+1][c0]*(1-tx)*ty + A[r0+1][c0+1]*tx*ty; }
  const zAt = (gx, gy) => bil(z, gx, gy), mAt = (gx, gy) => bil(mask, gx, gy);
  const grad = (gx, gy) => { const hh = 0.6; return [(zAt(gx+hh,gy)-zAt(gx-hh,gy))/(2*hh*cse), (zAt(gx,gy+hh)-zAt(gx,gy-hh))/(2*hh*csn)]; };
  const toScreen = (gx, gy) => [p0[0]+gx*ex[0]+gy*ey[0], p0[1]+gx*ex[1]+gy*ey[1]];
  const fromScreen = (sx, sy) => { const dx = sx-p0[0], dy = sy-p0[1], det = ex[0]*ey[1]-ex[1]*ey[0]; return [(dx*ey[1]-dy*ey[0])/det, (ex[0]*dy-ex[1]*dx)/det]; };
  const dirToScreen = (vx, vy) => { const s = [vx*ex[0]+vy*ey[0], vx*ex[1]+vy*ey[1]], L = Math.hypot(s[0], s[1]) || 1; return [s[0]/L, s[1]/L]; };
  const downhillScreen = gr => dirToScreen(-gr[0]/cse, -gr[1]/csn);
  let zmin = Infinity, zmax = -Infinity, lo = null, hi = null, cnt = 0, over3 = 0, over5 = 0, smax = 0, sgx = 0, sgy = 0;
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) { if (!mask[r][c]) continue;
    const v = z[r][c]; cnt++;
    if (v < zmin) { zmin = v; lo = [c+0.5, r+0.5]; } if (v > zmax) { zmax = v; hi = [c+0.5, r+0.5]; }
    const gr = grad(c+0.5, r+0.5), s = Math.hypot(gr[0], gr[1]); if (s > 3) over3++; if (s > 5) over5++; if (s > smax) smax = s;
    sgx += gr[0]; sgy += gr[1];
    for (const [a, b] of [[c,r],[c+1,r],[c,r+1],[c+1,r+1]]) { const p = toScreen(a, b);
      bounds[0] = Math.min(bounds[0], p[0]); bounds[1] = Math.min(bounds[1], p[1]); bounds[2] = Math.max(bounds[2], p[0]); bounds[3] = Math.max(bounds[3], p[1]); } }
  const mg = [sgx/cnt, sgy/cnt], dS = downhillScreen(mg);
  return {R, C, cse, csn, z, mask, zAt, mAt, grad, toScreen, fromScreen, downhillScreen, p0, ex, ey, zmin, zmax, lo, hi, bounds, heat: {},
    stats: {mean: Math.hypot(mg[0], mg[1]), tiltDeg: Math.atan2(dS[0], -dS[1])/D2R, smax, over5: over5/cnt, pin: 1-over3/cnt, reliefIn: (zmax-zmin)/CM_PER_IN}};
}

/* ---------------- heat map raster ---------------- */
const ELEV = [[0,[33,49,140]],[0.16,[34,113,181]],[0.32,[49,163,188]],[0.48,[95,190,120]],[0.64,[210,225,80]],[0.8,[250,160,55]],[1,[205,30,35]]];
const SLOPE = [[0,[22,96,58]],[1.5,[60,160,80]],[2.5,[170,212,80]],[3.5,[250,222,70]],[4.5,[248,150,50]],[6,[226,60,40]],[8,[160,20,110]],[12,[110,10,90]]];
function ramp(st, t){ if (t <= st[0][0]) return st[0][1];
  for (let i = 1; i < st.length; i++) if (t <= st[i][0]) { const [t0,c0] = st[i-1], [t1,c1] = st[i], u = (t-t0)/(t1-t0);
    return [c0[0]+(c1[0]-c0[0])*u, c0[1]+(c1[1]-c0[1])*u, c0[2]+(c1[2]-c0[2])*u]; }
  return st[st.length-1][1]; }
function heat(M, mode, Sx, contourIn){
  const key = mode+'|'+Sx+'|'+contourIn; if (M.heat[key]) return M.heat[key];
  const W = M.C*Sx, H = M.R*Sx, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(W, H), d = img.data;
  const zz = new Float32Array(W*H), mm = new Float32Array(W*H);
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) { const i = py*W+px; zz[i] = M.zAt((px+0.5)/Sx, (py+0.5)/Sx); mm[i] = M.mAt((px+0.5)/Sx, (py+0.5)/Sx); }
  const det = M.ex[0]*M.ey[1]-M.ex[1]*M.ey[0];
  let lx = (-M.ey[1] + M.ey[0])/det*M.cse, ly = (-M.ex[0] + M.ex[1])/det*M.csn; const ll = Math.hypot(lx, ly) || 1; lx /= ll; ly /= ll;
  const L = [lx*0.6, ly*0.6, 0.8], pmx = M.cse/Sx, pmy = M.csn/Sx, EX = 5, step = contourIn*CM_PER_IN, span = Math.max(1, M.zmax-M.zmin);
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const i = py*W+px, xl = px > 0 ? i-1 : i, xr = px < W-1 ? i+1 : i, yu = py > 0 ? i-W : i, yd = py < H-1 ? i+W : i;
    const dzx = (zz[xr]-zz[xl])/((xr-xl)*pmx || 1), dzy = (zz[yd]-zz[yu])/(((yd-yu)/W)*pmy || 1);
    const nx = -dzx/100*EX, ny = -dzy/100*EX, sh = Math.max(0, (nx*L[0]+ny*L[1]+L[2])/Math.hypot(nx, ny, 1));
    let col;
    if (mm[i] >= 0.5) {
      col = mode === 'slope' ? ramp(SLOPE, Math.hypot(dzx, dzy)) : ramp(ELEV, (zz[i]-M.zmin)/span);
      const f = 0.62 + 0.45*sh; col = [col[0]*f, col[1]*f, col[2]*f];
      if (step > 0) { const k = Math.floor((zz[i]-M.zmin)/step), kr = px < W-1 ? Math.floor((zz[i+1]-M.zmin)/step) : k, kd = py < H-1 ? Math.floor((zz[i+W]-M.zmin)/step) : k;
        if (k !== kr || k !== kd) { const a = Math.max(k, kr, kd) % 5 === 0 ? 0.55 : 0.32; col = [col[0]*(1-a), col[1]*(1-a), col[2]*(1-a)]; } }
      if ((px < W-1 && mm[i+1] < 0.5) || (px > 0 && mm[i-1] < 0.5) || (py < H-1 && mm[i+W] < 0.5) || (py > 0 && mm[i-W] < 0.5)) col = [245, 245, 235];
    } else { const f = 0.55 + 0.55*sh, fr = Math.min(1, (0.5-mm[i])*4); col = [(70-18*fr)*f, (112-30*fr)*f, (62-16*fr)*f]; }
    d[i*4] = col[0]; d[i*4+1] = col[1]; d[i*4+2] = col[2]; d[i*4+3] = 255;
  }
  ctx.putImageData(img, 0, 0); M.heat[key] = cv; return cv;
}

/* ---------------- putt physics ---------------- */
const stimpDecel = st => 1.83*1.83/(2*st*M_PER_FT);
function simulate(M, B, ang, v, a0){
  let x = B[0], y = B[1], vx = v*Math.cos(ang), vy = v*Math.sin(ang);
  const dt = 0.008, path = [[x, y]], G = 9.81*5/7, Wm = M.C*M.cse, Hm = M.R*M.csn;
  for (let i = 0; i < 3000; i++) {
    const g = M.grad(x/M.cse, y/M.csn), agx = -G*g[0]/100, agy = -G*g[1]/100, sp = Math.hypot(vx, vy);
    if (sp < 0.02 && Math.hypot(agx, agy) <= a0) break;
    let fx = 0, fy = 0; if (sp > 1e-6) { fx = -a0*vx/sp; fy = -a0*vy/sp; }
    const nvx = vx + (agx+fx)*dt, nvy = vy + (agy+fy)*dt;
    if (sp > 1e-6 && nvx*vx + nvy*vy < 0 && Math.hypot(agx, agy) <= a0) break;
    vx = nvx; vy = nvy; x += vx*dt; y += vy*dt;
    if (i % 3 === 0) path.push([x, y]);
    if (x < 0 || y < 0 || x > Wm || y > Hm) break;
  }
  path.push([x, y]); return path;
}
function solvePutt(M, B, Hc, stimp){
  const a0 = stimpDecel(stimp), dx = Hc[0]-B[0], dy = Hc[1]-B[1], D = Math.hypot(dx, dy), base = Math.atan2(dy, dx), ux = dx/D, uy = dy/D, PAST = 0.45, TOL = 0.004;
  const evalPath = path => { let cross = null;
    for (let i = 1; i < path.length; i++) { const p = path[i]; if ((p[0]-B[0])*ux + (p[1]-B[1])*uy >= D) { cross = (p[0]-B[0])*(-uy) + (p[1]-B[1])*ux; break; } }
    const e = path[path.length-1]; return {cross, along: (e[0]-B[0])*ux + (e[1]-B[1])*uy, lat: (e[0]-B[0])*(-uy) + (e[1]-B[1])*ux}; };
  // for one start line: find the speed that finishes 18 in past the hole, and how far left/right it passes the hole
  const tryAng = ang => {
    let lo = 0.05, hi = 8;
    for (let j = 0; j < 18; j++) { const mid = (lo+hi)/2; if (evalPath(simulate(M, B, ang, mid, a0)).along < D+PAST) lo = mid; else hi = mid; }
    const path = simulate(M, B, ang, hi, a0), r = evalPath(path);
    return {ang, v: hi, path, miss: r.cross !== null ? r.cross : r.lat, reached: r.cross !== null};
  };
  let best = null, cur = tryAng(base);
  const keep = t => { if (!best || (t.reached && !best.reached) || (t.reached === best.reached && Math.abs(t.miss) < Math.abs(best.miss))) best = t; };
  keep(cur);
  // 1) fast: Newton-style correction (works for almost every putt)
  for (let it = 0; it < 10 && Math.abs(best.miss) > TOL; it++) { cur = tryAng(cur.ang - Math.atan2(cur.miss, D)*0.9); keep(cur); }
  // 2) robust: scan start lines left/right, then bisect where the miss changes sign
  if (!(best.reached && Math.abs(best.miss) <= TOL)) {
    let bracket = null;
    const offs = []; for (let k = 0; k <= 14; k++) { offs.push(k*0.09); if (k) offs.push(-k*0.09); }
    const samples = offs.map(o => { const t = tryAng(base + o); keep(t); return t; }).sort((a, b) => a.ang - b.ang);
    for (let i = 1; i < samples.length; i++) { const a = samples[i-1], b = samples[i];
      if (a.reached && b.reached && Math.sign(a.miss) !== Math.sign(b.miss)) { if (!bracket || Math.abs(a.ang-base) < Math.abs(bracket[0].ang-base)) bracket = [a, b]; } }
    if (bracket) { let [a, b] = bracket;
      for (let j = 0; j < 14; j++) { const m = tryAng((a.ang+b.ang)/2); keep(m); if (Math.abs(m.miss) <= TOL) break; if (Math.sign(m.miss) === Math.sign(a.miss)) a = m; else b = m; } }
  }
  const {ang, v, path, miss} = best, ok = best.reached && Math.abs(miss) <= 0.02;
  let maxDev = 0;
  for (const p of path) { if ((p[0]-B[0])*ux + (p[1]-B[1])*uy > D) break; const l = (p[0]-B[0])*(-uy) + (p[1]-B[1])*ux; if (Math.abs(l) > Math.abs(maxDev)) maxDev = l; }
  return {ok, path, ang, base, D, v, aimLat: D*Math.sin(ang-base), playsLikeM: v*v/(2*a0) - PAST, maxDev, miss};
}

/* ---------------- view / drawing ---------------- */
const cv = $('cv'), ctx = cv.getContext('2d');
let DPR = 1, CW = 0, CH = 0, base = null;
function resize(){
  DPR = Math.min(3, window.devicePixelRatio || 1); CW = cv.clientWidth; CH = cv.clientHeight;
  cv.width = Math.round(CW*DPR); cv.height = Math.round(CH*DPR); fitBase(); draw();
}
function fitBase(){
  if (!S.M) return; const b = S.M.bounds, side = 28, top = 24, bot = 56, w = b[2]-b[0], h = b[3]-b[1];
  const k = Math.min((CW-2*side)/w, (CH-top-bot)/h);
  base = {k, ox: (CW - w*k)/2, oy: top + (CH - top - bot - h*k)/2, minx: b[0], miny: b[1]};
}
const V = s => [((s[0]-base.minx)*base.k + base.ox)*S.zoom + S.tx, ((s[1]-base.miny)*base.k + base.oy)*S.zoom + S.ty];
const Vinv = (X, Y) => { const bx = (X-S.tx)/S.zoom, by = (Y-S.ty)/S.zoom; return [(bx-base.ox)/base.k + base.minx, (by-base.oy)/base.k + base.miny]; };
const mToS = P => S.M.toScreen(P[0]/S.M.cse, P[1]/S.M.csn);

function label(t, x, y, o = {}){
  ctx.font = (o.bold ? '700 ' : '600 ') + (o.size || 12) + 'px -apple-system,sans-serif'; ctx.textAlign = o.align || 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.strokeText(t, x, y); ctx.fillStyle = o.color || '#fff'; ctx.fillText(t, x, y);
}
function arrow(x, y, dx, dy, len, col, w){
  const x1 = x-dx*len/2, y1 = y-dy*len/2, x2 = x+dx*len/2, y2 = y+dy*len/2, hl = Math.max(4, len*0.38), a = Math.atan2(dy, dx);
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
  ctx.moveTo(x2, y2); ctx.lineTo(x2-hl*Math.cos(a-0.45), y2-hl*Math.sin(a-0.45)); ctx.moveTo(x2, y2); ctx.lineTo(x2-hl*Math.cos(a+0.45), y2-hl*Math.sin(a+0.45));
  ctx.lineCap = 'round'; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = w+2.2; ctx.stroke(); ctx.strokeStyle = col; ctx.lineWidth = w; ctx.stroke();
}
function draw(){
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.fillStyle = '#2f4a2c'; ctx.fillRect(0, 0, CW, CH);
  const M = S.M; if (!M || !base) return;
  const k = base.k*S.zoom, o = V(M.p0), Sx = 10, off = heat(M, S.mode, Sx, S.contour);
  ctx.save(); ctx.setTransform(DPR*k*M.ex[0]/Sx, DPR*k*M.ex[1]/Sx, DPR*k*M.ey[0]/Sx, DPR*k*M.ey[1]/Sx, DPR*o[0], DPR*o[1]);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(off, 0, 0); ctx.restore();
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  if (S.arrows) { const st = k*M.cse > 26 ? 1 : 2;
    for (let gy = 1; gy < M.R; gy += st) for (let gx = 1; gx < M.C; gx += st) {
      if (M.mAt(gx, gy) < 0.75) continue; const gr = M.grad(gx, gy), s = Math.hypot(gr[0], gr[1]); if (s < 0.4) continue;
      const p = V(M.toScreen(gx, gy)); if (p[0] < -20 || p[1] < -20 || p[0] > CW+20 || p[1] > CH+20) continue;
      const d = M.downhillScreen(gr), len = Math.min(40, k*M.cse*st*(0.35 + 0.6*Math.min(1, s/5)));
      arrow(p[0], p[1], d[0], d[1], len, s >= 5 ? '#ff4d6d' : s >= 3.5 ? '#ffb347' : s >= 2 ? '#fff3a8' : '#ffffff', s >= 3.5 ? 2.2 : 1.6); } }
  for (const [pt, t, c] of [[M.hi, 'HIGH', '#ff6b4a'], [M.lo, 'LOW', '#4ac8ff']]) { const p = V(M.toScreen(pt[0], pt[1]));
    ctx.beginPath(); ctx.arc(p[0], p[1], 5, 0, 7); ctx.fillStyle = c; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke(); label(t, p[0], p[1]-12, {size: 10, color: c}); }
  label('▲ FRONT · you approach from here ▲', CW/2, CH-12, {size: 12, bold: true});
  const px10 = 10*M_PER_FT*k; ctx.fillStyle = '#fff'; ctx.fillRect(12, CH-34, px10, 3); label('10 ft', 12+px10/2, CH-44, {size: 10});
  drawPutt(k);
}
function drawPutt(k){
  if (!S.ball && !S.cup) return; const r = S.read;
  if (r && S.ball) { const b = V(mToS(S.ball));
    const ap = V(mToS([S.ball[0] + r.D*1.06*Math.cos(r.ang), S.ball[1] + r.D*1.06*Math.sin(r.ang)]));
    ctx.save(); ctx.setLineDash([7, 6]); ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.beginPath(); ctx.moveTo(b[0], b[1]); ctx.lineTo(ap[0], ap[1]); ctx.stroke(); ctx.restore();
    ctx.beginPath(); ctx.arc(ap[0], ap[1], 4.5, 0, 7); ctx.fillStyle = '#fff'; ctx.fill(); label('AIM', ap[0], ap[1]-12, {size: 10, bold: true, color: '#ffe14d'});
    ctx.beginPath(); r.path.forEach((p, i) => { const s = V(mToS(p)); i ? ctx.lineTo(s[0], s[1]) : ctx.moveTo(s[0], s[1]); });
    ctx.lineJoin = 'round'; ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.stroke(); ctx.lineWidth = 3.2; ctx.strokeStyle = '#ffe14d'; ctx.stroke(); }
  if (S.cup) { const c = V(mToS(S.cup)), rr = Math.max(4.5, CUP_M/2*k);
    ctx.beginPath(); ctx.arc(c[0], c[1], rr, 0, 7); ctx.fillStyle = '#111'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(c[0], c[1]); ctx.lineTo(c[0], c[1]-30); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(c[0], c[1]-30); ctx.lineTo(c[0]+15, c[1]-25); ctx.lineTo(c[0], c[1]-20); ctx.fillStyle = '#ff3b3b'; ctx.fill(); }
  if (S.ball) { const b = V(mToS(S.ball)); ctx.beginPath(); ctx.arc(b[0], b[1], Math.max(5, 0.0214*k), 0, 7); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#000'; ctx.stroke(); }
}

/* ---------------- read panel ---------------- */
const ftin = m => { const i = Math.round(Math.abs(m)/0.0254); if (i < 12) return i + ' in'; const f = Math.floor(i/12), r = i % 12; return f + ' ft' + (r ? ' ' + r + ' in' : ''); };
function showRead(){
  const M = S.M, aim = $('aim'), det = $('detail');
  if (!M) return;
  if (!S.ball) { aim.textContent = 'Tap your ball'; det.innerHTML = greenSummary(); return; }
  if (!S.cup) { aim.textContent = 'Now tap the hole'; det.innerHTML = 'Your best guess is fine. Press and drag the ball or hole any time to fine-tune.'; return; }
  const r = S.read; if (!r) { aim.textContent = 'Reading…'; return; }
  const zb = M.zAt(S.ball[0]/M.cse, S.ball[1]/M.csn), zc = M.zAt(S.cup[0]/M.cse, S.cup[1]/M.csn), dzIn = (zc-zb)/CM_PER_IN;
  const bs = mToS(S.ball), cs = mToS(S.cup), as = mToS([S.ball[0]+r.D*Math.cos(r.ang), S.ball[1]+r.D*Math.sin(r.ang)]);
  const cross = (cs[0]-bs[0])*(as[1]-bs[1]) - (cs[1]-bs[1])*(as[0]-bs[0]);
  const side = cross > 0 ? 'right' : 'left', amt = Math.abs(r.aimLat);
  const call = aimCall(amt, side), straight = call.straight;
  aim.innerHTML = r.ok ? `<em>${call.text}</em> <span class="hint">${call.sub}</span>`
    : `<em>No line holds at this speed</em> <span class="hint">too steep: lag it below the hole. Closest: ${call.text}</span>`;
  const slope = dzIn > 0.4 ? 'Uphill' : dzIn < -0.4 ? 'Downhill' : 'Level';
  // Same check GolfKit applies: a line over ground steeper than 5% (tier, ridge or bank) reads less reliably.
  let steepest = 0; const nS = Math.max(2, Math.ceil(r.D/0.25));
  for (let k = 0; k <= nS; k++) { const t = k/nS, gx = (S.ball[0] + (S.cup[0]-S.ball[0])*t)/M.cse, gy = (S.ball[1] + (S.cup[1]-S.ball[1])*t)/M.csn;
    const g = M.grad(gx, gy); steepest = Math.max(steepest, Math.hypot(g[0], g[1])); }
  const warn = steepest > 5 ? `<div class="warn">⚠ This putt crosses a ${steepest.toFixed(0)}% slope (tier or bank). Treat the read as approximate.</div>` : '';
  det.innerHTML = warn + `<div class="grid4">
    <div><b>${(r.D/M_PER_FT).toFixed(1)} ft</b><span>distance</span></div>
    <div><b>${(r.playsLikeM/M_PER_FT).toFixed(1)} ft</b><span>hit it like</span></div>
    <div><b>${slope} ${Math.abs(dzIn).toFixed(1)}″</b><span>elevation</span></div>
    <div><b>${straight ? 'Straight' : (cross > 0 ? 'R → L' : 'L → R')}</b><span>break ${ftin(r.maxDev)}</span></div></div>`;
}
/* Aim callout in caddie language, to the nearest inch.
   Cup is 4.25 in wide, so its edge is 2.125 in from centre. amtM = aim offset from cup centre (metres). */
function aimCall(amtM, side){
  const inch = amtM/0.0254, EDGE = 2.125;
  const sd = side === 'right' ? 'right' : 'left', Cap = sd === 'right' ? 'Right' : 'Left';
  if (inch < 0.5)  return {straight: true, text: 'Dead straight', sub: 'centre cup'};
  if (inch < 1.5)  return {straight: false, text: Cap + ' centre', sub: '1 in ' + sd + ' of centre'};
  if (inch < 2.75) return {straight: false, text: Cap + ' edge', sub: Math.round(inch) + ' in ' + sd + ' of centre'};
  const out = Math.max(1, Math.round(inch - EDGE));
  const ft = Math.floor(out/12), i = out % 12;
  const txt = (ft ? ft + ' ft' + (i ? ' ' + i + ' in' : '') : i + ' in') + ' outside ' + sd;
  return {straight: false, text: txt, sub: 'outside the ' + sd + ' edge'};
}
function greenSummary(){ const s = S.M.stats;
  return `Falls toward <b>${sideWord(s.tiltDeg)}</b> at ${s.mean.toFixed(1)}% · ${(s.reliefIn/12).toFixed(1)} ft high-to-low · steepest ${s.smax.toFixed(1)}%`; }
let solveTimer = null;
function resolve(){ S.read = null; showRead(); draw(); if (!(S.ball && S.cup)) return;
  clearTimeout(solveTimer); solveTimer = setTimeout(() => { S.read = solvePutt(S.M, S.ball, S.cup, S.stimp); showRead(); draw(); }, 30); }

/* ---------------- touch: tap to place, drag to pan, pinch to zoom ---------------- */
const ptrs = new Map(); let pinch = null, moved = false, drag = null;
function markerAt(X, Y){ // which marker (if any) is under a finger at canvas point X,Y
  let best = null, bd = 34;
  for (const [name, P] of [['cup', S.cup], ['ball', S.ball]]) { if (!P) continue; const p = V(mToS(P)), d = Math.hypot(p[0]-X, p[1]-Y); if (d < bd) { bd = d; best = name; } }
  return best;
}
function toMetric(clientX, clientY){ const M = S.M, rect = cv.getBoundingClientRect(), s = Vinv(clientX-rect.left, clientY-rect.top), g = M.fromScreen(s[0], s[1]);
  if (g[0] < 0 || g[1] < 0 || g[0] > M.C || g[1] > M.R) return null; return [g[0]*M.cse, g[1]*M.csn]; }
cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, {x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t: Date.now()});
  if (ptrs.size === 1) { moved = false; const rect = cv.getBoundingClientRect(); drag = S.M && base ? markerAt(e.clientX-rect.left, e.clientY-rect.top) : null; if (drag) { setPlace(drag); S.read = null; } }
  if (ptrs.size === 2) drag = null;
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = {d: Math.hypot(a.x-b.x, a.y-b.y), mx: (a.x+b.x)/2, my: (a.y+b.y)/2, z: S.zoom, tx: S.tx, ty: S.ty}; moved = true; } });
cv.addEventListener('pointermove', e => { const p = ptrs.get(e.pointerId); if (!p) return; const dx = e.clientX-p.x, dy = e.clientY-p.y; p.x = e.clientX; p.y = e.clientY;
  if (ptrs.size === 2 && pinch) { const [a, b] = [...ptrs.values()], d = Math.hypot(a.x-b.x, a.y-b.y), mx = (a.x+b.x)/2, my = (a.y+b.y)/2, rect = cv.getBoundingClientRect();
    const z = Math.max(1, Math.min(8, pinch.z*d/pinch.d)), m0x = pinch.mx-rect.left, m0y = pinch.my-rect.top;
    const cx = (m0x-pinch.tx)/pinch.z, cy = (m0y-pinch.ty)/pinch.z; S.zoom = z; S.tx = (mx-rect.left) - cx*z; S.ty = (my-rect.top) - cy*z; draw(); return; }
  if (ptrs.size === 1) { if (Math.hypot(e.clientX-p.x0, e.clientY-p.y0) > 9) moved = true;
    if (drag && moved) { const P = toMetric(e.clientX, e.clientY); if (P) { S[drag] = P; S.read = null; draw(); $('aim').textContent = drag === 'ball' ? 'Moving ball…' : 'Moving hole…'; } return; }
    if (moved && S.zoom > 1) { S.tx += dx; S.ty += dy; draw(); } } });
function endPtr(e){ const p = ptrs.get(e.pointerId); ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null;
  if (drag && ptrs.size === 0) { const d = drag; drag = null; if (moved) { if (S.ball && S.cup && Math.hypot(S.ball[0]-S.cup[0], S.ball[1]-S.cup[1]) < 0.3) S[d] = null; resolve(); return; } }
  if (p && ptrs.size === 0 && !moved && Date.now()-p.t < 700) tap(e.clientX, e.clientY); }
cv.addEventListener('pointerup', endPtr); cv.addEventListener('pointercancel', e => { ptrs.delete(e.pointerId); pinch = null; if (drag) { drag = null; resolve(); } });
function tap(clientX, clientY){
  if (!S.M || !base) return; const P = toMetric(clientX, clientY); if (!P) return;
  if (S.place === 'ball') { S.ball = P; if (!S.cup) setPlace('cup'); } else { S.cup = P; }
  if (S.ball && S.cup && Math.hypot(S.ball[0]-S.cup[0], S.ball[1]-S.cup[1]) < 0.3) { S.cup = null; }
  resolve();
}
function setPlace(p){ S.place = p; document.querySelectorAll('[data-place]').forEach(b => b.classList.toggle('on', b.dataset.place === p)); }
document.querySelectorAll('[data-place]').forEach(b => b.onclick = () => setPlace(b.dataset.place));
$('fitBtn').onclick = () => { S.zoom = 1; S.tx = S.ty = 0; draw(); };
function setMode(m){ S.mode = m; ls.set(LS.mode, m); document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === m)); draw(); }
document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => setMode(b.dataset.mode));
$('stimp').value = S.stimp; $('stimpv').textContent = S.stimp;
$('stimp').oninput = e => { S.stimp = +e.target.value; $('stimpv').textContent = S.stimp; ls.set(LS.stimp, S.stimp); resolve(); };

/* ---------------- holes ---------------- */
function msg(html){ $('msg').innerHTML = html || ''; }
function renderHoleBar(){
  const wrap = $('holes'); wrap.innerHTML = '';
  S.course.holes.forEach(h => { const b = document.createElement('button'); b.className = 'hb' + (S.hole === h.n ? ' on' : '');
    b.innerHTML = `<b>${h.n}</b><small>Par ${h.p}</small>`; b.onclick = () => openHole(h.n); wrap.appendChild(b); });
}
function openHole(n){
  const h = S.course.holes.find(x => x.n === n); if (!h) return;
  S.hole = n; ls.set(LS.hole, n); S.ball = S.cup = S.read = null; setPlace('ball'); S.zoom = 1; S.tx = S.ty = 0;
  S.M = MODELS[n] || (MODELS[n] = buildModel(h));
  fitBase(); msg(''); showRead(); draw(); renderHoleBar();
  const el = $('holes').children[S.course.holes.findIndex(x => x.n === n)]; if (el) el.scrollIntoView({inline: 'center', behavior: 'smooth', block: 'nearest'});
}
function start(){
  if (!S.course) { msg('<div><b>Course data missing.</b><br>Reload the app.</div>'); return; }
  $('courseName').textContent = S.course.name; $('sub').textContent = 'Tap to change course ▾';
  setMode(S.mode); renderHoleBar();
  const saved = +(ls.get(LS.hole) || 0); openHole(S.course.holes.some(h => h.n === saved) ? saved : S.course.holes[0].n);
  ls.set('gr.last', SLUG);
  $('pickList').innerHTML = COURSES.map(([slug, name, sub]) => `<a class="crs${slug === SLUG ? ' on' : ''}" href="${ROOT}${slug}/">${name}${slug === SLUG ? ' ✓' : ''}<small>${sub}</small></a>`).join('');
}

/* ---------------- about ---------------- */
$('gear').onclick = () => $('settings').classList.add('show');
$('courseBtn').onclick = () => $('picker').classList.add('show');
$('closePick').onclick = () => $('picker').classList.remove('show');
$('picker').onclick = e => { if (e.target === $('picker')) $('closePick').onclick(); };
$('closeSet').onclick = () => $('settings').classList.remove('show');
$('settings').onclick = e => { if (e.target === $('settings')) $('closeSet').onclick(); };

/* keep the screen awake while reading putts */
let wake = null;
async function keepAwake(){ try { if ('wakeLock' in navigator && document.visibilityState === 'visible') wake = await navigator.wakeLock.request('screen'); } catch (e) {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });

window.addEventListener('resize', resize);
resize(); keepAwake(); start();
