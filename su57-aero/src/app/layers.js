// Three.js overlay layers for the engineering viewer.
import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { colorize, rgba8 } from './colormap.js';

const DEG = Math.PI / 180;

export function label(text, cls = 'tag') {
  const el = document.createElement('div');
  el.className = cls;
  el.textContent = text;
  return new CSS2DObject(el);
}

export function disposeGroup(g) {
  g.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of ms) {
        if (m.map) m.map.dispose();
        m.dispose();
      }
    }
    if (o.element && o.element.remove) o.element.remove();
  });
  g.clear();
}

// ------------------------------------------------------------------ streamlines
const lineVS = `
attribute vec3 color;
attribute float tof;
varying vec3 vColor;
varying float vT;
#include <clipping_planes_pars_vertex>
void main() {
  vColor = color;
  vT = tof;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <clipping_planes_vertex>
}`;
const lineFS = `
uniform float time;
uniform float pulse;
uniform float opacity;
varying vec3 vColor;
varying float vT;
#include <clipping_planes_pars_fragment>
void main() {
  #include <clipping_planes_fragment>
  float ph = fract(vT * 0.9 - time * 0.35);
  float glow = pulse * smoothstep(0.82, 1.0, ph);
  gl_FragColor = vec4(vColor + glow * 0.55, opacity + glow * (1.0 - opacity));
  #include <colorspace_fragment>
}`;

export class StreamlineLayer {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = 'streamlines';
    scene.add(this.group);
    this.material = new THREE.ShaderMaterial({
      uniforms: { time: { value: 0 }, pulse: { value: 1 }, opacity: { value: 0.85 } },
      vertexShader: lineVS,
      fragmentShader: lineFS,
      transparent: true,
      depthWrite: false,
      clipping: true,
    });
    this.lines = [];
    this.range = { lo: 0.6, hi: 1.6 };
  }
  clear() {
    for (const c of [...this.group.children]) {
      c.geometry.dispose();
      this.group.remove(c);
    }
    this.lines = [];
  }
  add(lines, colorOf) {
    for (const l of lines) {
      const n = l.speed.length;
      if (n < 2) continue;
      const pos = new Float32Array(6 * (n - 1));
      const tof = new Float32Array(2 * (n - 1));
      const val = new Float32Array(2 * (n - 1));
      for (let i = 0; i < n - 1; i++) {
        pos.set(l.pts.subarray(3 * i, 3 * i + 6), 6 * i);
        tof[2 * i] = l.time[i];
        tof[2 * i + 1] = l.time[i + 1];
        val[2 * i] = l.speed[i];
        val[2 * i + 1] = l.speed[i + 1];
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('tof', new THREE.BufferAttribute(tof, 1));
      g.setAttribute('color', new THREE.BufferAttribute(colorOf(val), 3));
      g.userData.val = val;
      const seg = new THREE.LineSegments(g, this.material);
      seg.raycast = () => {};
      this.group.add(seg);
      this.lines.push(l);
    }
  }
  recolor(colorOf) {
    for (const c of this.group.children) {
      c.geometry.getAttribute('color').array.set(colorOf(c.geometry.userData.val));
      c.geometry.getAttribute('color').needsUpdate = true;
    }
  }
  tick(dt) {
    this.material.uniforms.time.value += dt;
  }
}

// ------------------------------------------------------------------ slice plane
export class SliceLayer {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = 'slice';
    scene.add(this.group);
  }
  clear() {
    disposeGroup(this.group);
  }
  show(r, scaleOpts, opts = {}) {
    this.clear();
    const { plane, vals, vecs } = r;
    const { nu, nv, u0, u1, v0, v1, value, axis } = plane;
    const data = rgba8(vals, scaleOpts, 0);
    const tex = new THREE.DataTexture(data, nu, nv, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    const w = u1 - u0;
    const h = v1 - v0;
    const geo = new THREE.PlaneGeometry(w, h);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false, opacity: opts.opacity ?? 0.92 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.raycast = () => {};
    const cu = (u0 + u1) / 2;
    const cv = (v0 + v1) / 2;
    if (axis === 'x') {
      // plane normal x; u = y, v = z
      mesh.rotation.set(Math.PI / 2, Math.PI / 2, 0, 'YXZ');
      mesh.position.set(value, cu, cv);
      mesh.rotation.set(0, 0, 0);
      mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)));
    } else if (axis === 'y') {
      mesh.position.set(cu, value, cv);
      mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0)));
    } else {
      mesh.position.set(cu, cv, value);
    }
    this.group.add(mesh);
    // outline
    const corners = [[u0, v0], [u1, v0], [u1, v1], [u0, v1], [u0, v0]].map(([u, v]) => toWorld(axis, value, u, v));
    const og = new THREE.BufferGeometry().setFromPoints(corners);
    const ol = new THREE.Line(og, new THREE.LineBasicMaterial({ color: opts.ink || '#20201e', transparent: true, opacity: 0.6 }));
    ol.raycast = () => {};
    this.group.add(ol);
    if (vecs) {
      const step = Math.max(1, Math.round(nu / 34));
      const pts = [];
      let vmax = 0;
      for (let j = 0; j < nv; j += step) for (let i = 0; i < nu; i += step) {
        const k = j * nu + i;
        if (!Number.isFinite(vals[k])) continue;
        vmax = Math.max(vmax, Math.hypot(vecs[2 * k], vecs[2 * k + 1]));
      }
      const du = (u1 - u0) / (nu - 1);
      const sc = (0.9 * step * du) / Math.max(vmax, 1e-6);
      for (let j = 0; j < nv; j += step) for (let i = 0; i < nu; i += step) {
        const k = j * nu + i;
        if (!Number.isFinite(vals[k])) continue;
        const u = u0 + i * du;
        const v = v0 + (j * (v1 - v0)) / (nv - 1);
        const a = vecs[2 * k] * sc;
        const b = vecs[2 * k + 1] * sc;
        const p0 = toWorld(axis, value + 0.01, u, v);
        const p1 = toWorld(axis, value + 0.01, u + a, v + b);
        pts.push(p0, p1);
        // arrow head
        const L = Math.hypot(a, b);
        if (L > 1e-4) {
          const ux = a / L, uy = b / L;
          const hl = Math.min(0.35 * L, 0.12);
          pts.push(p1, toWorld(axis, value + 0.01, u + a - hl * (ux * 0.8 - uy * 0.5), v + b - hl * (uy * 0.8 + ux * 0.5)));
          pts.push(p1, toWorld(axis, value + 0.01, u + a - hl * (ux * 0.8 + uy * 0.5), v + b - hl * (uy * 0.8 - ux * 0.5)));
        }
      }
      const vg = new THREE.BufferGeometry().setFromPoints(pts);
      const vl = new THREE.LineSegments(vg, new THREE.LineBasicMaterial({ color: opts.ink || '#20201e', transparent: true, opacity: 0.75 }));
      vl.raycast = () => {};
      this.group.add(vl);
    }
  }
}

function toWorld(axis, value, u, v) {
  if (axis === 'x') return new THREE.Vector3(value, u, v);
  if (axis === 'y') return new THREE.Vector3(u, value, v);
  return new THREE.Vector3(u, v, value);
}

// ------------------------------------------------------------------ vortices
export function buildVortexLayer(vort, opts = {}) {
  const g = new THREE.Group();
  g.name = 'vortices';
  const coreMat = (c, o = 0.9) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.35, transparent: true, opacity: o, roughness: 0.6, metalness: 0 });
  const lerxColor = opts.color || '#2370cd';
  const add = (v, color, kind) => {
    if (!v || !(v.strength > 0.004)) return;
    const pts = v.pts.map((p) => new THREE.Vector3(...p));
    const curve = new THREE.CatmullRomCurve3(pts);
    const r0 = Math.min(0.18, 0.03 + 0.06 * Math.sqrt(v.strength));
    const xb = v.xBreakdown ?? Infinity;
    // split: coherent core (before breakdown) + burst (after)
    const N = 160;
    const pre = [];
    const post = [];
    for (let i = 0; i <= N; i++) {
      const p = curve.getPoint(i / N);
      (p.x <= xb ? pre : post).push(p);
    }
    if (pre.length > 2) {
      const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pre), 120, r0, 8, false), coreMat(color));
      tube.raycast = () => {};
      g.add(tube);
      if (kind === 'tip') {
        tube.material.opacity = 0.45;
        return;
      }
      // helical "smoke" filament showing the sense of rotation
      const hp = [];
      const len = pre.length;
      const sgn = Math.sign(v.gamma || 1);
      for (let i = 0; i < len; i++) {
        const p = pre[i];
        const t = i / (len - 1);
        const ph = sgn * t * Math.PI * 2 * 9;
        const rr = r0 * 2.6 + 0.25 * t;
        hp.push(new THREE.Vector3(p.x, p.y + rr * Math.cos(ph), p.z + rr * Math.sin(ph)));
      }
      const hl = new THREE.Line(new THREE.BufferGeometry().setFromPoints(hp), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.55 }));
      hl.raycast = () => {};
      g.add(hl);
    }
    if (post.length > 2 && Number.isFinite(xb)) {
      // burst: expanding, turbulent spiral (illustrative)
      const hp = [];
      for (let i = 0; i < post.length; i++) {
        const p = post[i];
        const t = i / (post.length - 1);
        const ph = t * Math.PI * 2 * 5;
        const rr = r0 * 2.5 + 0.7 * Math.sqrt(t);
        hp.push(new THREE.Vector3(p.x, p.y + rr * Math.cos(ph), p.z + rr * Math.sin(ph)));
      }
      const hl = new THREE.Line(new THREE.BufferGeometry().setFromPoints(hp), new THREE.LineDashedMaterial({ color: opts.burstColor || '#dc3c3d', dashSize: 0.25, gapSize: 0.15, transparent: true, opacity: 0.8 }));
      hl.computeLineDistances();
      hl.raycast = () => {};
      g.add(hl);
      const bp = post[0];
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r0 * 4 + 0.12, 0.025, 8, 32), new THREE.MeshBasicMaterial({ color: opts.burstColor || '#dc3c3d' }));
      ring.position.copy(bp);
      ring.rotation.y = Math.PI / 2;
      g.add(ring);
      if (kind === 'lerx' && v.side === 'R') {
        const lb = label(`Vortex breakdown x ≈ ${bp.x.toFixed(1)} m`, 'tag warn');
        lb.position.copy(bp).add(new THREE.Vector3(0, 0, 0.7));
        g.add(lb);
      }
    }
    if (kind === 'lerx' && v.side === 'R' && pre.length > 2) {
      const lb = label(`LERX vortex Γ/V∞ ≈ ${v.strength.toFixed(2)} m`, 'tag');
      lb.position.copy(pre[Math.min(pre.length - 1, Math.floor(pre.length * 0.35))]).add(new THREE.Vector3(0, 0.4, 0.5));
      g.add(lb);
    }
  };
  for (const v of vort.lerx || []) add(v, lerxColor, 'lerx');
  for (const v of vort.outer || []) add(v, opts.outerColor || '#00b894', 'outer');
  for (const v of vort.tips || []) add({ ...v, strength: Math.min(v.strength, 2) * 0.25 }, opts.tipColor || '#6a6a66', 'tip');
  return g;
}

// ------------------------------------------------------------------ shocks
export function buildShockLayer(sh, opts = {}) {
  const g = new THREE.Group();
  g.name = 'shocks';
  if (!sh) return g;
  const mk = (cone, color, op) => {
    const pts = cone.profile.map(([x, r]) => new THREE.Vector2(Math.max(r, 0.001), x - cone.apex[0]));
    const geo = new THREE.LatheGeometry(pts, 64);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op, side: THREE.DoubleSide, depthWrite: false });
    const m = new THREE.Mesh(geo, mat);
    // lathe axis is +y: rotate so it runs along +x
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0));
    m.position.set(...cone.apex);
    m.raycast = () => {};
    g.add(m);
    // a few meridians and rings instead of every facet edge
    const segs = [];
    const prof = cone.profile;
    const ring = (k) => {
      const [x, r] = prof[k];
      for (let i = 0; i < 48; i++) {
        const a0 = (i / 48) * Math.PI * 2;
        const a1 = ((i + 1) / 48) * Math.PI * 2;
        segs.push(new THREE.Vector3(x, r * Math.cos(a0), r * Math.sin(a0) + cone.apex[2]), new THREE.Vector3(x, r * Math.cos(a1), r * Math.sin(a1) + cone.apex[2]));
      }
    };
    for (let m2 = 0; m2 < 12; m2++) {
      const a = (m2 / 12) * Math.PI * 2;
      for (let k = 0; k + 1 < prof.length; k++) {
        segs.push(new THREE.Vector3(prof[k][0], prof[k][1] * Math.cos(a), prof[k][1] * Math.sin(a) + cone.apex[2]), new THREE.Vector3(prof[k + 1][0], prof[k + 1][1] * Math.cos(a), prof[k + 1][1] * Math.sin(a) + cone.apex[2]));
      }
    }
    for (const f of [0.25, 0.5, 0.75, 1]) ring(Math.min(prof.length - 1, Math.round(f * (prof.length - 1))));
    const wire = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(segs), new THREE.LineBasicMaterial({ color, transparent: true, opacity: Math.min(0.7, op * 4) }));
    wire.raycast = () => {};
    g.add(wire);
    const lb = label(cone.label, 'tag');
    const last = cone.profile[Math.floor(cone.profile.length * 0.45)];
    lb.position.set(last[0], 0, last[1] + cone.apex[2]);
    g.add(lb);
  };
  for (const c of sh.cones) mk(c, c.kind === 'bow' ? opts.bow || '#dc3c3d' : opts.tail || '#f47230', c.kind === 'bow' ? 0.1 : 0.06);
  // intake terminal shock (schematic discs at the intake mouths)
  if (sh.intake && opts.intakes) {
    for (const l of opts.intakes) {
      const d = new THREE.Mesh(new THREE.CircleGeometry(Math.sqrt(l.area / Math.PI) * 1.05, 32), new THREE.MeshBasicMaterial({ color: opts.bow || '#dc3c3d', transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }));
      d.position.set(l.x - 0.05, l.y, l.z);
      d.rotation.y = Math.PI / 2;
      d.raycast = () => {};
      g.add(d);
    }
  }
  return g;
}

// ------------------------------------------------------------------ forces
export function buildForceLayer(f, opts = {}) {
  const g = new THREE.Group();
  g.name = 'forces';
  const { Vhat, CL, CD, CY, xcp, ref, scale = 5, dragScale = 5, colors } = f;
  const cp = new THREE.Vector3(xcp ?? ref[0], ref[1], ref[2] + 0.2);
  const lhat = new THREE.Vector3().crossVectors(new THREE.Vector3(...Vhat), new THREE.Vector3(0, 1, 0)).normalize();
  const dhat = new THREE.Vector3(...Vhat).normalize();
  const arrow = (dir, len, color, text) => {
    if (!(Math.abs(len) > 1e-3)) return;
    const d = dir.clone().multiplyScalar(Math.sign(len));
    const L = Math.abs(len);
    const a = new THREE.ArrowHelper(d, cp, L, color, Math.min(0.6, 0.25 * L + 0.15), Math.min(0.35, 0.15 * L + 0.1));
    a.line.material.linewidth = 2;
    g.add(a);
    const lb = label(text, 'tag');
    lb.position.copy(cp).addScaledVector(d, L + 0.4);
    g.add(lb);
  };
  arrow(lhat, CL * scale, colors.lift, `Lift CL ${CL.toFixed(3)}`);
  arrow(dhat, CD * scale * dragScale, colors.drag, `Drag CD ${CD.toFixed(4)} (×${dragScale})`);
  arrow(new THREE.Vector3(0, 1, 0), CY * scale * 2, colors.side, `Side CY ${CY.toFixed(3)} (×2)`);
  // freestream arrow ahead of the nose
  const v0 = new THREE.Vector3(-4.5, 0, 0).addScaledVector(dhat, -1.2);
  const va = new THREE.ArrowHelper(dhat, v0, 3.2, colors.wind, 0.45, 0.25);
  g.add(va);
  const lb = label('V∞', 'tag');
  lb.position.copy(v0).addScaledVector(dhat, -0.5);
  g.add(lb);
  // reference point / CG, neutral point, centre of pressure
  const marker = (p, color, text, r = 0.16) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14), new THREE.MeshBasicMaterial({ color, depthTest: false }));
    m.renderOrder = 10;
    m.position.copy(p);
    g.add(m);
    const l2 = label(text, 'tag');
    l2.position.copy(p).add(new THREE.Vector3(0, -0.9, 0.35));
    g.add(l2);
  };
  marker(new THREE.Vector3(...ref), colors.ref, `Ref / CG x ${ref[0].toFixed(2)} m`);
  if (opts.xnp) marker(new THREE.Vector3(opts.xnp, 0, ref[2] - 0.15), colors.np, `NP x ${opts.xnp.toFixed(2)} m`, 0.12);
  if (xcp !== null && xcp !== undefined && Number.isFinite(xcp)) marker(cp, colors.cp, `CP x ${xcp.toFixed(2)} m`, 0.1);
  return g;
}

// ------------------------------------------------------------------ analysis model
export function buildLatticeLayer(lat, dCp, opts = {}) {
  const g = new THREE.Group();
  g.name = 'lattice';
  const n = lat.n;
  const C = lat.corners;
  const pos = new Float32Array(n * 6 * 3);
  const segs = [];
  for (let i = 0; i < n; i++) {
    const q = (k) => [C[12 * i + 3 * k], C[12 * i + 3 * k + 1], C[12 * i + 3 * k + 2] + 0.012];
    const [a, b, c, d] = [q(0), q(1), q(2), q(3)];
    pos.set([...a, ...b, ...c, ...a, ...c, ...d], 18 * i);
    segs.push(...a, ...b, ...b, ...c, ...c, ...d, ...d, ...a);
  }
  if (dCp) {
    const vals = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) vals.fill(dCp[i], 6 * i, 6 * i + 6);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colorize(vals, { scale: 'sequential', lo: 0, hi: opts.hi || 2 }), 3));
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.85, depthWrite: false }));
    m.raycast = () => {};
    g.add(m);
  }
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(segs), 3));
  const ls = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: opts.ink || '#1d1d1b', transparent: true, opacity: 0.55 }));
  ls.raycast = () => {};
  g.add(ls);
  return g;
}

export function buildPanelLayer(bp, cp, opts = {}) {
  const g = new THREE.Group();
  g.name = 'panels';
  const geo = new THREE.BufferGeometry();
  // non-indexed so each panel is flat-coloured
  const P = bp.positions;
  const I = bp.indices;
  const nt = I.length / 3;
  const pos = new Float32Array(9 * nt);
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) {
    const v = I[3 * t + k];
    pos[9 * t + 3 * k] = P[3 * v];
    pos[9 * t + 3 * k + 1] = P[3 * v + 1];
    pos[9 * t + 3 * k + 2] = P[3 * v + 2];
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (cp) {
    const vals = new Float32Array(3 * nt);
    for (let t = 0; t < nt; t++) vals.fill(cp[t], 3 * t, 3 * t + 3);
    geo.setAttribute('color', new THREE.BufferAttribute(colorize(vals, { scale: 'diverging', lo: opts.lo ?? -1.5, hi: opts.hi ?? 1, mid: 0 }), 3));
  }
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: !!cp, color: cp ? '#ffffff' : '#a9aeb3', flatShading: true, roughness: 0.8, metalness: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
  m.raycast = () => {};
  g.add(m);
  const w = new THREE.LineSegments(new THREE.WireframeGeometry(geo), new THREE.LineBasicMaterial({ color: opts.ink || '#1d1d1b', transparent: true, opacity: 0.35 }));
  w.raycast = () => {};
  g.add(w);
  return g;
}

// ------------------------------------------------------------------ boundary layer shell
export function buildBLShell(components, surf, exaggeration, colorOf, opts = {}) {
  const g = new THREE.Group();
  g.name = 'blshell';
  for (const c of components) {
    const s = surf[c.id];
    if (!s) continue;
    if (opts.skip && opts.skip(c)) continue;
    const m = c.mesh;
    const P = m.positions;
    const N = new Float32Array(P.length);
    const I = m.indices;
    for (let t = 0; t < I.length; t += 3) {
      const a = 3 * I[t], b = 3 * I[t + 1], cc = 3 * I[t + 2];
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[cc] - P[a], vy = P[cc + 1] - P[a + 1], vz = P[cc + 2] - P[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const k of [a, b, cc]) {
        N[k] += nx;
        N[k + 1] += ny;
        N[k + 2] += nz;
      }
    }
    const pos = new Float32Array(P.length);
    for (let i = 0; i < P.length; i += 3) {
      const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
      const d = (s.bl[i / 3] / 1000) * exaggeration;
      pos[i] = P[i] + (N[i] / l) * d;
      pos[i + 1] = P[i + 1] + (N[i + 1] / l) * d;
      pos[i + 2] = P[i + 2] + (N[i + 2] / l) * d;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(new THREE.BufferAttribute(Uint32Array.from(I), 1));
    geo.setAttribute('color', new THREE.BufferAttribute(colorOf(s.bl), 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide, roughness: 1, metalness: 0 }));
    mesh.raycast = () => {};
    if (c.hinge && opts.pivotOf) {
      const pv = opts.pivotOf(c.id);
      if (pv) {
        const wrap = new THREE.Group();
        wrap.position.copy(pv.position);
        wrap.quaternion.copy(pv.quaternion);
        mesh.position.set(-c.hinge.origin[0], -c.hinge.origin[1], -c.hinge.origin[2]);
        wrap.add(mesh);
        g.add(wrap);
        continue;
      }
    }
    g.add(mesh);
  }
  return g;
}

// ------------------------------------------------------------------ reference geometry
export function buildReference(opts) {
  const g = new THREE.Group();
  g.name = 'reference';
  const { ink = '#20201e', muted = '#7b7b76', bounds } = opts;
  // geometry axes triad at the origin (nose tip)
  const ax = new THREE.Group();
  const mk = (d, c, t) => {
    const a = new THREE.ArrowHelper(new THREE.Vector3(...d), new THREE.Vector3(0, 0, 0), 2.2, c, 0.35, 0.18);
    ax.add(a);
    const l = label(t, 'tag axis');
    l.position.set(d[0] * 2.6, d[1] * 2.6, d[2] * 2.6);
    ax.add(l);
  };
  mk([1, 0, 0], '#dc3c3d', 'x (aft)');
  mk([0, 1, 0], '#00a888', 'y (starboard)');
  mk([0, 0, 1], '#2370cd', 'z (up)');
  ax.name = 'triad';
  g.add(ax);
  // fuselage stations every metre along y=0, z=bottom
  const zb = bounds.min.z - 0.25;
  const pts = [];
  for (let x = 0; x <= Math.ceil(bounds.max.x); x++) {
    const h = x % 5 === 0 ? 0.3 : 0.12;
    pts.push(new THREE.Vector3(x, 0, zb), new THREE.Vector3(x, 0, zb - h));
    if (x % 5 === 0) {
      const l = label(`FS ${x}`, 'tag small');
      l.position.set(x, 0, zb - 0.55);
      g.add(l);
    }
  }
  pts.push(new THREE.Vector3(0, 0, zb), new THREE.Vector3(Math.ceil(bounds.max.x), 0, zb));
  const st = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: muted }));
  st.name = 'stations';
  g.add(st);
  return g;
}

export function buildSymmetryPlane(bounds, color = '#2370cd') {
  const g = new THREE.Group();
  g.name = 'symmetry';
  const w = bounds.max.x - bounds.min.x + 2;
  const h = bounds.max.z - bounds.min.z + 1.2;
  const geo = new THREE.PlaneGeometry(w, h);
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false }));
  m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0)));
  m.position.set((bounds.max.x + bounds.min.x) / 2, 0, (bounds.max.z + bounds.min.z) / 2);
  m.raycast = () => {};
  g.add(m);
  const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.6 }));
  e.quaternion.copy(m.quaternion);
  e.position.copy(m.position);
  g.add(e);
  const l = label('Symmetry plane y = 0', 'tag');
  l.position.set(bounds.min.x + 1.5, 0, bounds.max.z + 0.4);
  g.add(l);
  return g;
}

export function buildDimensions(bounds, ink = '#20201e') {
  const g = new THREE.Group();
  g.name = 'dimensions';
  const mat = new THREE.LineBasicMaterial({ color: ink });
  const line = (a, b, text, off) => {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
    const pts = [A, B];
    // end ticks
    const t = new THREE.Vector3(...off).normalize().multiplyScalar(0.3);
    pts.push(A.clone().sub(t), A.clone().add(t), B.clone().sub(t), B.clone().add(t));
    g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([pts[0], pts[1], pts[2], pts[3], pts[4], pts[5]]), mat));
    const l = label(text, 'tag dim');
    l.position.copy(A).add(B).multiplyScalar(0.5).add(new THREE.Vector3(...off).multiplyScalar(0.4));
    g.add(l);
  };
  const { min, max } = bounds;
  const L = max.x - min.x, S = max.y - min.y, H = max.z - min.z;
  line([min.x, min.y - 1.2, min.z], [max.x, min.y - 1.2, min.z], `Length ${L.toFixed(2)} m`, [0, -1, 0]);
  line([max.x + 1.2, min.y, min.z], [max.x + 1.2, max.y, min.z], `Span ${S.toFixed(2)} m`, [1, 0, 0]);
  line([max.x + 0.6, 0, min.z], [max.x + 0.6, 0, max.z], `Height ${H.toFixed(2)} m (no gear)`, [1, 0, 0]);
  return g;
}
