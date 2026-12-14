// Three.js engineering viewer: Z-up aircraft frame (x aft, y starboard, z up),
// perspective/orthographic cameras, engineering view presets, render modes,
// component pivots for hinge deflection, section clipping and helpers.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CSS2DRenderer, CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { featureEdges } from '../mesh/edges.js';

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

export const VIEW_DIRS = {
  iso: [-1, -1.15, 0.8],
  isoRear: [1.1, -1.0, 0.75],
  front: [-1, 0, 0],
  rear: [1, 0, 0],
  top: [0, 0, 1],
  bottom: [0, 0, -1],
  left: [0, -1, 0],
  right: [0, 1, 0],
};

export function toBufferGeometry(mesh, crease = 32) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(mesh.positions), 3));
  g.setIndex(new THREE.BufferAttribute(Uint32Array.from(mesh.indices), 1));
  const flat = crease ? toCreasedNormals(g, (crease * Math.PI) / 180) : g;
  // Map each non-indexed vertex back to its source vertex (for scalar fields).
  if (crease) {
    const src = new Uint32Array(mesh.indices.length);
    src.set(mesh.indices);
    flat.userData.srcIndex = src;
  }
  flat.userData.indexed = g;
  flat.computeBoundingSphere();
  return flat;
}

export class Viewer {
  constructor(container, opts = {}) {
    this.container = container;
    let renderer = null;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: !!opts.preserveDrawingBuffer, logarithmicDepthBuffer: false });
    } catch (e) {
      renderer = null;
    }
    // Without WebGL the scene graph, picking and overlays still exist (the analysis,
    // charts and exports keep working); only drawing is skipped.
    this.gl = !!renderer;
    if (!renderer) {
      const el = document.createElement('div');
      el.className = 'nogl';
      el.textContent = 'The 3D view needs WebGL, which is turned off or unavailable in this browser. The analysis, charts and exports still work.';
      const noop = () => {};
      renderer = { domElement: el, setPixelRatio: noop, setSize: noop, render: noop, dispose: noop };
    }
    this.renderer = renderer;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.localClippingEnabled = true;
    container.appendChild(this.renderer.domElement);
    if (this.gl) this.renderer.domElement.style.display = 'block';

    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'labels';
    Object.assign(this.labels.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });
    container.appendChild(this.labels.domElement);

    this.scene = new THREE.Scene();
    this.bg = new THREE.Color(opts.background || '#0f141c');
    this.scene.background = this.bg;
    if (this.gl) {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    }
    this.scene.environmentIntensity = 0.55;

    const hemi = new THREE.HemisphereLight('#e9f0ff', '#3a3f47', 0.9);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight('#ffffff', 1.6);
    sun.position.set(-6, -9, 14);
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight('#b9c8ff', 0.45);
    fill.position.set(12, 10, -4);
    this.scene.add(fill);

    this.target = new THREE.Vector3(10, 0, 0.3);
    this.persp = new THREE.PerspectiveCamera(32, 1, 0.05, 2000);
    this.ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, -500, 500);
    this.camera = this.persp;
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.target.copy(this.target);
    this.controls.screenSpacePanning = true;

    this.aircraft = new THREE.Group();
    this.aircraft.name = 'aircraft';
    this.scene.add(this.aircraft);
    this.overlays = new THREE.Group();
    this.scene.add(this.overlays);
    this.objects = new Map(); // id -> { pivot, mesh, comp, ... }
    this.clipPlanes = [];
    this.renderMode = 'shaded';
    this.tickers = new Set();
    this.tPrev = performance.now();
    this.size = { w: 1, h: 1 };
    this.onFrame = null;

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      requestAnimationFrame(loop);
      this.frame();
    };
    loop();
  }

  frame() {
    const now = performance.now();
    const dt = Math.min((now - this.tPrev) / 1000, 0.1);
    this.tPrev = now;
    this.controls.update();
    for (const t of this.tickers) t(dt);
    if (this.onFrame) this.onFrame(dt);
    if (!this.gl) return;
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  }

  resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.size = { w, h };
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = w + 'px';
    this.renderer.domElement.style.height = h + 'px';
    this.labels.setSize(w, h);
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
    this.updateOrtho();
  }

  updateOrtho() {
    const { w, h } = this.size;
    const half = this.orthoHalf || 12;
    const a = w / h;
    this.ortho.left = -half * a;
    this.ortho.right = half * a;
    this.ortho.top = half;
    this.ortho.bottom = -half;
    this.ortho.updateProjectionMatrix();
  }

  setProjection(kind) {
    const prev = this.camera;
    const next = kind === 'ortho' ? this.ortho : this.persp;
    if (prev === next) return;
    next.position.copy(prev.position);
    next.up.copy(prev.up);
    if (next === this.ortho) {
      const d = prev.position.distanceTo(this.controls.target);
      this.orthoHalf = d * Math.tan((this.persp.fov * Math.PI) / 360);
      this.ortho.zoom = 1;
      this.updateOrtho();
    } else if (prev === this.ortho) {
      const half = (this.orthoHalf || 12) / this.ortho.zoom;
      const d = half / Math.tan((this.persp.fov * Math.PI) / 360);
      const dir = prev.position.clone().sub(this.controls.target).normalize();
      next.position.copy(this.controls.target).addScaledVector(dir, d);
    }
    next.lookAt(this.controls.target);
    this.camera = next;
    this.controls.object = next;
    this.controls.update();
  }

  setView(name, fit = 1) {
    const d = new THREE.Vector3(...(VIEW_DIRS[name] || VIEW_DIRS.iso)).normalize();
    const box = this.bounds || new THREE.Box3(new THREE.Vector3(0, -7.05, -1.1), new THREE.Vector3(20.1, 7.05, 2.6));
    const c = box.getCenter(new THREE.Vector3());
    const r = box.getSize(new THREE.Vector3()).length() * 0.5 * fit;
    // fit the bounding sphere inside the narrower of the two fields of view
    const vHalf = (this.persp.fov * Math.PI) / 360;
    const hHalf = Math.atan(Math.tan(vHalf) * (this.size.w / this.size.h));
    const dist = r / Math.sin(Math.min(vHalf, hHalf));
    this.controls.target.copy(c);
    const up = Math.abs(d.z) > 0.99 ? new THREE.Vector3(-1, 0, 0) : new THREE.Vector3(0, 0, 1);
    for (const cam of [this.persp, this.ortho]) {
      cam.up.copy(up);
      cam.position.copy(c).addScaledVector(d, dist);
      cam.lookAt(c);
    }
    // Fit ortho to the projected extent of the box.
    const right = new THREE.Vector3().crossVectors(up, d).normalize();
    const upv = new THREE.Vector3().crossVectors(d, right).normalize();
    let hw = 0;
    let hh = 0;
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const p = new THREE.Vector3(x, y, z).sub(c);
      hw = Math.max(hw, Math.abs(p.dot(right)));
      hh = Math.max(hh, Math.abs(p.dot(upv)));
    }
    const a = this.size.w / this.size.h;
    this.orthoHalf = Math.max(hh, hw / a) * 1.08 * fit;
    this.ortho.zoom = 1;
    this.updateOrtho();
    this.controls.update();
  }

  materialFor(comp) {
    if (comp.glass) {
      return new THREE.MeshStandardMaterial({ color: '#7a6332', metalness: 0.95, roughness: 0.12, envMapIntensity: 1.4, side: THREE.FrontSide });
    }
    return new THREE.MeshStandardMaterial({
      color: comp.color || '#a0a8b0',
      metalness: 0.28,
      roughness: 0.52,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
  }

  setAircraft(build) {
    for (const o of this.objects.values()) {
      o.pivot.removeFromParent();
      o.mesh.geometry.dispose();
    }
    this.objects.clear();
    this.build = build;
    const box = new THREE.Box3();
    for (const comp of build.components) {
      const geom = toBufferGeometry(comp.mesh);
      const mat = this.materialFor(comp);
      mat.clippingPlanes = this.clipPlanes;
      mat.clipShadows = true;
      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = comp.id;
      mesh.userData.comp = comp;
      const pivot = new THREE.Group();
      pivot.name = 'pivot:' + comp.id;
      if (comp.hinge) {
        pivot.position.fromArray(comp.hinge.origin);
        mesh.position.set(-comp.hinge.origin[0], -comp.hinge.origin[1], -comp.hinge.origin[2]);
      }
      pivot.add(mesh);
      this.aircraft.add(pivot);
      const entry = { comp, pivot, mesh, baseColor: new THREE.Color(mat.color), deflection: 0, visible: true };
      this.objects.set(comp.id, entry);
      geom.computeBoundingBox();
      box.union(geom.boundingBox);
    }
    this.bounds = box;
    this.applyRenderMode();
  }

  setDeflection(id, deg) {
    const o = this.objects.get(id);
    if (!o || !o.comp.hinge) return;
    o.deflection = deg;
    const ax = new THREE.Vector3(...o.comp.hinge.axis).normalize();
    o.pivot.quaternion.setFromAxisAngle(ax, (deg * Math.PI) / 180);
  }

  setVisible(id, v) {
    const o = this.objects.get(id);
    if (!o) return;
    o.visible = v;
    o.pivot.visible = v;
  }

  ensureEdges(o, kind) {
    const key = kind === 'mesh' ? 'wire' : 'feat';
    if (!o[key]) {
      const src = o.mesh.geometry.userData.indexed;
      let g;
      if (kind === 'mesh') g = new THREE.WireframeGeometry(src);
      else {
        g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(featureEdges(o.comp.mesh, 28), 3));
      }
      const m = new THREE.LineBasicMaterial({ color: kind === 'mesh' ? '#1b2430' : '#0b0f14', transparent: true, opacity: kind === 'mesh' ? 0.55 : 0.75, clippingPlanes: this.clipPlanes });
      o[key] = new THREE.LineSegments(g, m);
      o[key].raycast = () => {};
      o.mesh.add(o[key]);
    }
    return o[key];
  }

  setRenderMode(mode) {
    this.renderMode = mode;
    this.applyRenderMode();
  }

  applyRenderMode() {
    const mode = this.renderMode;
    for (const o of this.objects.values()) {
      const mat = o.mesh.material;
      const wire = mode === 'mesh' || mode === 'wireframe';
      const feat = mode === 'shaded' || mode === 'xray' || mode === 'hidden';
      if (wire) this.ensureEdges(o, 'mesh');
      if (feat) this.ensureEdges(o, 'feat');
      if (o.wire) {
        o.wire.visible = wire;
        o.wire.material.color.set(mode === 'wireframe' ? '#9fb3c8' : '#1b2430');
        o.wire.material.opacity = mode === 'wireframe' ? 0.5 : 0.45;
      }
      if (o.feat) {
        o.feat.visible = feat;
        o.feat.material.color.set(mode === 'xray' ? '#cfe0ff' : '#0b0f14');
        o.feat.material.opacity = mode === 'shaded' ? 0.35 : 0.9;
      }
      mat.visible = mode !== 'wireframe';
      mat.transparent = mode === 'xray';
      mat.opacity = mode === 'xray' ? 0.18 : 1;
      mat.depthWrite = mode !== 'xray';
      mat.side = mode === 'xray' ? THREE.DoubleSide : THREE.FrontSide;
      if (!o.scalar) {
        if (mode === 'hidden') {
          mat.color.set('#f4f5f6');
          mat.metalness = 0;
          mat.roughness = 1;
          mat.emissive?.set('#bfc3c8');
        } else {
          mat.color.copy(o.highlight ? new THREE.Color('#ffe600') : o.baseColor);
          if (!o.comp.glass) {
            mat.metalness = 0.28;
            mat.roughness = 0.52;
          }
          mat.emissive?.set('#000000');
        }
      }
      mat.needsUpdate = true;
    }
  }

  setBackground(color) {
    this.bg.set(color);
    this.scene.background = this.bg;
  }

  // colors: Float32Array (r,g,b per SOURCE vertex of the component mesh) or null
  setScalarColors(id, colors) {
    const o = this.objects.get(id);
    if (!o) return;
    const g = o.mesh.geometry;
    const src = g.userData.srcIndex;
    if (!colors) {
      o.scalar = false;
      o.mesh.material.vertexColors = false;
      this.applyRenderMode();
      return;
    }
    let attr = g.getAttribute('color');
    const n = src.length;
    if (!attr || attr.count !== n) {
      attr = new THREE.BufferAttribute(new Float32Array(3 * n), 3);
      g.setAttribute('color', attr);
    }
    const a = attr.array;
    for (let i = 0; i < n; i++) {
      const v = 3 * src[i];
      a[3 * i] = colors[v];
      a[3 * i + 1] = colors[v + 1];
      a[3 * i + 2] = colors[v + 2];
    }
    attr.needsUpdate = true;
    o.scalar = true;
    const m = o.mesh.material;
    m.vertexColors = true;
    m.color.set('#ffffff');
    m.metalness = 0.05;
    m.roughness = 0.75;
    m.emissive?.set('#000000');
    m.needsUpdate = true;
  }

  // Ray pick against visible aircraft meshes. Returns { point, id, srcVertex, normal } or null.
  pick(clientX, clientY) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    const ray = this.raycaster || (this.raycaster = new THREE.Raycaster());
    ray.setFromCamera(ndc, this.camera);
    const meshes = [];
    for (const o of this.objects.values()) if (o.visible) meshes.push(o.mesh);
    const hits = ray.intersectObjects(meshes, false);
    for (const h of hits) {
      if (this.clipPlanes.length && this.clipPlanes.some((pl) => pl.distanceToPoint(h.point) < 0)) continue;
      const g = h.object.geometry;
      const src = g.userData.srcIndex;
      const corner = h.face ? [h.face.a, h.face.b, h.face.c] : [];
      // nearest corner to the hit point
      let best = corner[0];
      let bd = Infinity;
      const pos = g.getAttribute('position');
      const local = h.object.worldToLocal(h.point.clone());
      for (const c of corner) {
        const d = local.distanceToSquared(new THREE.Vector3(pos.getX(c), pos.getY(c), pos.getZ(c)));
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      return { point: h.point.clone(), id: h.object.name, srcVertex: src ? src[best] : best, normal: h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : null };
    }
    return null;
  }

  highlight(id) {
    for (const o of this.objects.values()) o.highlight = o.comp.id === id;
    this.applyRenderMode();
  }

  addLabel(text, pos, cls = 'tag') {
    const el = document.createElement('div');
    el.className = cls;
    el.textContent = text;
    const obj = new CSS2DObject(el);
    obj.position.fromArray(pos);
    return obj;
  }

  dispose() {
    this.running = false;
    this.ro.disconnect();
    this.renderer.dispose();
  }
}
