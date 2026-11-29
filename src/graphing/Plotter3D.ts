import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { compileFastEvaluator, parseExpression } from '../engines/parser/Parser';
import { AngleMode, Plot3DSurface, Shading3DMode } from '../types/math';

export function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function sampleColorRamp(t: number, mode: Shading3DMode): THREE.Color {
  const c = new THREE.Color();
  const clamped = Math.max(0, Math.min(1, t));

  if (mode === 'coolwarm') {
    // Cool cobalt -> off-white -> warm amber/crimson
    if (clamped < 0.5) {
      const k = clamped * 2;
      c.setRGB(0.15 + 0.75 * k, 0.35 + 0.55 * k, 0.85 + 0.1 * k);
    } else {
      const k = (clamped - 0.5) * 2;
      c.setRGB(0.9 - 0.05 * k, 0.9 - 0.55 * k, 0.95 - 0.78 * k);
    }
    return c;
  }

  if (mode === 'contour') {
    // Banded topographic contours
    const bands = 14;
    const band = Math.floor(clamped * bands) / bands;
    const edge = Math.abs((clamped * bands) % 1 - 0.5) > 0.44 ? 0.35 : 1;
    c.setHSL(0.58 - band * 0.48, 0.72, (0.28 + band * 0.42) * edge);
    return c;
  }

  // Viridis-inspired calibrated scientific ramp
  const stops: Array<[number, number, number]> = [
    [0.267, 0.005, 0.329],
    [0.229, 0.322, 0.545],
    [0.128, 0.567, 0.551],
    [0.369, 0.788, 0.383],
    [0.993, 0.906, 0.144],
  ];
  const scaled = clamped * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = stops[idx];
  const b = stops[idx + 1];
  c.setRGB(
    a[0] + (b[0] - a[0]) * frac,
    a[1] + (b[1] - a[1]) * frac,
    a[2] + (b[2] - a[2]) * frac,
  );
  return c;
}

export class Plotter3DController {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private plotGroup: THREE.Group;
  private axesGroup: THREE.Group;
  private labelsGroup: THREE.Group;
  private isDark: boolean;
  private showLabels = true;
  private isSoftwareGl: boolean;
  private frameId = 0;
  private renderBusy = false;
  private renderDirty = false;
  private disposed = false;

  constructor(container: HTMLElement, isDark: boolean) {
    this.container = container;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = false;

    const w = Math.max(300, container.clientWidth);
    const h = Math.max(240, container.clientHeight);
    this.renderer.setSize(w, h);
    container.appendChild(this.renderer.domElement);

    this.isDark = isDark;
    this.scene = new THREE.Scene();
    this.setTheme(isDark);

    // Procedural Studio Environment Map (RoomEnvironment)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 200);
    this.camera.position.set(12.2, 10.2, 12.2);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 3;
    this.controls.maxDistance = 45;
    this.controls.target.set(0, 0, 0);
    this.controls.addEventListener('change', () => this.requestRender());

    // 3-point warm/cool scientific lighting rig
    const keyLight = new THREE.DirectionalLight(0xfff5e4, 1.5);
    keyLight.position.set(10, 16, 10);
    this.scene.add(keyLight);

    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x334155, 0.85);
    this.scene.add(hemiLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
    rimLight.position.set(-10, -4, -10);
    this.scene.add(rimLight);

    this.axesGroup = this.buildCompositeAxesRig(isDark);
    this.scene.add(this.axesGroup);

    this.labelsGroup = this.buildAxisLabelsRig(isDark);
    this.labelsGroup.visible = this.showLabels;
    this.scene.add(this.labelsGroup);

    this.plotGroup = new THREE.Group();
    this.scene.add(this.plotGroup);

    this.requestRender();
  }

  public setShowLabels(show: boolean): void {
    this.showLabels = show;
    if (this.labelsGroup) {
      this.labelsGroup.visible = show;
    }
    this.requestRender();
  }

  public setTheme(isDark: boolean): void {
    this.isDark = isDark;
    const bg = isDark ? 0x0b0e17 : 0xf1f5f9;
    this.scene.background = new THREE.Color(bg);
    this.scene.fog = new THREE.Fog(bg, 24, 60);
    if (this.axesGroup) {
      this.scene.remove(this.axesGroup);
      this.disposeGroup(this.axesGroup);
      this.axesGroup = this.buildCompositeAxesRig(isDark);
      this.scene.add(this.axesGroup);
    }
    if (this.labelsGroup) {
      this.scene.remove(this.labelsGroup);
      this.disposeGroup(this.labelsGroup);
      this.labelsGroup = this.buildAxisLabelsRig(isDark);
      this.labelsGroup.visible = this.showLabels;
      this.scene.add(this.labelsGroup);
    }
    this.requestRender();
  }

  /**
   * Builds a composite multi-part coordinate stage rig (base grid, calibrated axis rods, and directional cones).
   */
  private buildCompositeAxesRig(isDark: boolean): THREE.Group {
    const group = new THREE.Group();
    const gridColorMajor = isDark ? 0x334155 : 0xcbd5e1;
    const gridColorMinor = isDark ? 0x1e293b : 0xe2e8f0;
    const grid = new THREE.GridHelper(12, 12, gridColorMajor, gridColorMinor);
    grid.position.y = -0.02;
    group.add(grid);

    const axisLen = 6.2;
    const rodGeo = new THREE.CylinderGeometry(0.03, 0.03, axisLen * 2, 12);
    const tipGeo = new THREE.ConeGeometry(0.11, 0.32, 14);

    const mkAxis = (color: number, rotZ: number, rotX: number, tipPos: [number, number, number]) => {
      const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.2 });
      const rod = new THREE.Mesh(rodGeo, mat);
      rod.rotation.set(rotX, 0, rotZ);
      const tip = new THREE.Mesh(tipGeo, mat);
      tip.position.set(...tipPos);
      tip.rotation.set(rotX, 0, rotZ);
      group.add(rod, tip);
    };

    // Mathematical convention mapped to Three.js Y-up:
    // Math X -> Three X (Coral), Math Y -> Three Z (Emerald), Math Z (Height) -> Three Y (Sky)
    mkAxis(0xef4444, -Math.PI / 2, 0, [axisLen, 0, 0]); // Math X
    mkAxis(0x10b981, 0, Math.PI / 2, [0, 0, axisLen]); // Math Y
    mkAxis(0x0284c7, 0, 0, [0, axisLen, 0]); // Math Z (vertical height)

    // Calibrated axis tick rings at ±2 and ±4
    const tickMat = new THREE.MeshStandardMaterial({
      color: isDark ? 0x94a3b8 : 0x475569,
      roughness: 0.45,
      metalness: 0.15,
    });
    const tickGeo = new THREE.BoxGeometry(0.06, 0.16, 0.06);
    for (const v of [-4, -2, 2, 4]) {
      const tx = new THREE.Mesh(tickGeo, tickMat);
      tx.position.set(v, 0, 0);
      const ty = new THREE.Mesh(tickGeo, tickMat);
      ty.position.set(0, 0, v);
      const tz = new THREE.Mesh(tickGeo, tickMat);
      tz.rotation.z = Math.PI / 2;
      tz.position.set(0, v, 0);
      group.add(tx, ty, tz);
    }

    return group;
  }

  private createTextSprite(
    text: string,
    options: {
      accentColor?: string;
      isAxisTitle?: boolean;
      scaleX?: number;
      scaleY?: number;
      isDark: boolean;
    },
  ): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = options.isAxisTitle ? 256 : 128;
    canvas.height = options.isAxisTitle ? 128 : 64;
    const ctx = canvas.getContext('2d')!;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    if (options.isAxisTitle) {
      const bw = 176;
      const bh = 86;
      const bx = (w - bw) / 2;
      const by = (h - bh) / 2;
      ctx.fillStyle = options.isDark ? 'rgba(15, 23, 42, 0.94)' : 'rgba(255, 255, 255, 0.96)';
      ctx.strokeStyle = options.accentColor ?? '#38bdf8';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 22);
      ctx.fill();
      ctx.stroke();

      ctx.font = '700 50px "JetBrains Mono", monospace';
      ctx.fillStyle = options.accentColor ?? (options.isDark ? '#f8fafc' : '#0f172a');
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, w / 2, h / 2 + 2);
    } else {
      ctx.font = '600 32px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 7;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = options.isDark ? 'rgba(11, 14, 23, 0.92)' : 'rgba(241, 245, 249, 0.92)';
      ctx.strokeText(text, w / 2, h / 2 + 1);
      ctx.fillStyle = options.isDark ? '#cbd5e1' : '#334155';
      ctx.fillText(text, w / 2, h / 2 + 1);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();

    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: true,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.scale.set(options.scaleX ?? (options.isAxisTitle ? 1.25 : 0.95), options.scaleY ?? (options.isAxisTitle ? 0.62 : 0.48), 1);
    return sprite;
  }

  private buildAxisLabelsRig(isDark: boolean): THREE.Group {
    const group = new THREE.Group();
    const axisEnd = 6.75;

    const xLabel = this.createTextSprite('X', { accentColor: '#ef4444', isAxisTitle: true, isDark });
    xLabel.position.set(axisEnd, 0, 0);
    const yLabel = this.createTextSprite('Y', { accentColor: '#10b981', isAxisTitle: true, isDark });
    yLabel.position.set(0, 0, axisEnd);
    const zLabel = this.createTextSprite('Z', { accentColor: '#0284c7', isAxisTitle: true, isDark });
    zLabel.position.set(0.82, 5.95, 0);
    group.add(xLabel, yLabel, zLabel);

    const originLabel = this.createTextSprite('0', { isDark, scaleX: 0.72, scaleY: 0.36 });
    originLabel.position.set(0.32, -0.34, 0.32);
    group.add(originLabel);

    for (const v of [-4, -2, 2, 4]) {
      const tx = this.createTextSprite(String(v), { isDark });
      tx.position.set(v, -0.36, 0);
      const ty = this.createTextSprite(String(v), { isDark });
      ty.position.set(0, -0.36, v);
      const tz = this.createTextSprite(String(v), { isDark });
      tz.position.set(0.42, v, 0);
      group.add(tx, ty, tz);
    }

    return group;
  }

  public updateSurfaces(surfaces: Plot3DSurface[], angleMode: AngleMode): void {
    this.disposeGroup(this.plotGroup);
    this.plotGroup.clear();

    for (const s of surfaces) {
      if (!s.visible || !s.exprZ.trim()) continue;
      try {
        if (s.type === 'curve') {
          this.addSpaceCurve(s, angleMode);
        } else {
          this.addSurfaceMesh(s, angleMode);
        }
      } catch {
        // Ignore invalid expressions while editing
      }
    }

    this.requestRender();
  }

  private addSurfaceMesh(s: Plot3DSurface, angleMode: AngleMode): void {
    const res = Math.max(20, Math.min(72, s.resolution));
    const uMin = s.uMin;
    const uMax = s.uMax;
    const vMin = s.vMin;
    const vMax = s.vMax;

    const evalZ = compileFastEvaluator(parseExpression(s.exprZ), angleMode);
    const evalX = s.exprX ? compileFastEvaluator(parseExpression(s.exprX), angleMode) : null;
    const evalY = s.exprY ? compileFastEvaluator(parseExpression(s.exprY), angleMode) : null;

    const positions: number[] = [];
    const heights: number[] = [];
    const indices: number[] = [];

    let minH = Infinity;
    let maxH = -Infinity;

    for (let i = 0; i <= res; i++) {
      const u = uMin + (i / res) * (uMax - uMin);
      for (let j = 0; j <= res; j++) {
        const v = vMin + (j / res) * (vMax - vMin);
        let mx = 0;
        let my = 0;
        let mz = 0;

        if (s.type === 'surface') {
          mx = u;
          my = v;
          mz = evalZ({ x: u, y: v, u, v });
        } else if (s.type === 'parametric') {
          mx = evalX ? evalX({ u, v }) : u;
          my = evalY ? evalY({ u, v }) : v;
          mz = evalZ({ u, v });
        } else if (s.type === 'spherical') {
          // u = theta [0, 2pi], v = phi [0, pi], exprZ = r(theta, phi)
          const r = evalZ({ theta: u, phi: v, u, v });
          mx = r * Math.sin(v) * Math.cos(u);
          my = r * Math.sin(v) * Math.sin(u);
          mz = r * Math.cos(v);
        } else if (s.type === 'cylindrical') {
          // u = theta [0, 2pi], v = r [0, 4], exprZ = z(r, theta)
          const r = v;
          mx = r * Math.cos(u);
          my = r * Math.sin(u);
          mz = evalZ({ r, theta: u, u, v });
        }

        if (!Number.isFinite(mx) || !Number.isFinite(my) || !Number.isFinite(mz)) {
          mx = u;
          my = v;
          mz = 0;
        }
        mz = Math.max(-18, Math.min(18, mz));

        // Map Math (mx, my, mz) -> Three.js (mx, mz, my) so height is Y-up
        positions.push(mx, mz, my);
        heights.push(mz);
        if (mz < minH) minH = mz;
        if (mz > maxH) maxH = mz;
      }
    }

    const spanH = Math.max(1e-4, maxH - minH);
    const colors: number[] = [];
    for (let k = 0; k < heights.length; k++) {
      const c = sampleColorRamp((heights[k] - minH) / spanH, s.shading);
      colors.push(c.r, c.g, c.b);
    }

    const stride = res + 1;
    for (let i = 0; i < res; i++) {
      for (let j = 0; j < res; j++) {
        const a = i * stride + j;
        const b = (i + 1) * stride + j;
        const c = (i + 1) * stride + (j + 1);
        const d = i * stride + (j + 1);
        indices.push(a, b, d, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      roughness: 0.42,
      metalness: 0.12,
      wireframe: s.shading === 'wireframe',
    });

    const mesh = new THREE.Mesh(geo, mat);
    this.plotGroup.add(mesh);

    if (s.wireframeOverlay && s.shading !== 'wireframe') {
      const wireMat = new THREE.MeshBasicMaterial({
        color: 0x0f172a,
        wireframe: true,
        transparent: true,
        opacity: 0.14,
      });
      const wireMesh = new THREE.Mesh(geo, wireMat);
      this.plotGroup.add(wireMesh);
    }
  }

  private addSpaceCurve(s: Plot3DSurface, angleMode: AngleMode): void {
    const evalX = compileFastEvaluator(parseExpression(s.exprX || 'cos(t)'), angleMode);
    const evalY = compileFastEvaluator(parseExpression(s.exprY || 'sin(t)'), angleMode);
    const evalZ = compileFastEvaluator(parseExpression(s.exprZ || 't/3'), angleMode);

    const pts: THREE.Vector3[] = [];
    const steps = 240;
    for (let i = 0; i <= steps; i++) {
      const t = s.uMin + (i / steps) * (s.uMax - s.uMin);
      const mx = evalX({ t });
      const my = evalY({ t });
      const mz = evalZ({ t });
      if (Number.isFinite(mx) && Number.isFinite(my) && Number.isFinite(mz)) {
        pts.push(new THREE.Vector3(mx, mz, my));
      }
    }
    if (pts.length < 2) return;
    const curve = new THREE.CatmullRomCurve3(pts);
    const geo = new THREE.TubeGeometry(curve, 180, 0.08, 8, false);
    const mat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.3, metalness: 0.25 });
    this.plotGroup.add(new THREE.Mesh(geo, mat));
  }

  public resetCamera(): void {
    this.camera.position.set(12.2, 10.2, 12.2);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
    this.requestRender();
  }

  public resize(): void {
    if (this.disposed) return;
    const w = Math.max(300, this.container.clientWidth);
    const h = Math.max(240, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.requestRender();
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  public requestRender(): void {
    if (this.disposed) return;
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }
    this.renderBusy = true;
    this.frameId = requestAnimationFrame(() => {
      if (this.disposed) return;
      this.renderDirty = false;
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      const done = () => {
        this.renderBusy = false;
        if (this.renderDirty && !this.disposed) {
          this.requestRender();
        }
      };
      if (this.isSoftwareGl) {
        this.afterDraw(done);
      } else {
        done();
      }
    });
  }

  private disposeGroup(group: THREE.Group): void {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      } else if (obj instanceof THREE.Sprite) {
        if (obj.material.map) obj.material.map.dispose();
        obj.material.dispose();
      }
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.controls.dispose();
    this.disposeGroup(this.plotGroup);
    this.disposeGroup(this.axesGroup);
    this.disposeGroup(this.labelsGroup);
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
