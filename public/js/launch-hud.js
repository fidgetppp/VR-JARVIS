// One head-locked image for both eyes and the live view. The animation measures
// the intro, not network progress: each experience handles its own asset loading.
import * as THREE from 'three';
import { APPS } from './home.js';

const TAU = Math.PI * 2;
const cyan = '#77efff';
const amber = '#ff9151';
const clamp = x => Math.max(0, Math.min(1, x));

export class LaunchHud {
  constructor() {
    this.scene = new THREE.Scene();
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = 768;
    this.c = this.canvas.getContext('2d');
    this.map = new THREE.CanvasTexture(this.canvas);
    this.map.colorSpace = THREE.SRGBColorSpace;
    this.map.generateMipmaps = false;
    this.map.minFilter = THREE.LinearFilter;
    const layer = { transparent: true, depthTest: false, depthWrite: false, toneMapped: false };
    const quad = new THREE.PlaneGeometry(2, 2);
    this.black = new THREE.MeshBasicMaterial({ ...layer, color: 0x000000 });
    this.face = new THREE.Mesh(quad, new THREE.MeshBasicMaterial({ ...layer, map: this.map }));
    this.face.renderOrder = 1;
    this.scene.add(new THREE.Mesh(quad, this.black), this.face);
    this.visible = false;
  }

  start(id) {
    this.title = id === 'coaster' ? 'SheiKra 360°' : APPS.find(app => app.id === id)?.name || id;
    this.started = performance.now();
    this.lastDraw = -Infinity;
    this.reveal = null;
    this.visible = true;
  }

  finish() { this.reveal = performance.now(); }
  cancel() { this.visible = false; }

  update(now, aspect) {
    if (!this.visible) return;
    const elapsed = Math.max(0, now - this.started);
    const out = this.reveal === null ? 0 : clamp((now - this.reveal) / 260);
    if (out >= 1) { this.visible = false; return; }
    this.black.opacity = clamp(elapsed / 115) * (1 - out);
    this.face.material.opacity = clamp((elapsed - 75) / 180) * (1 - out) ** 2;
    const scale = 0.96 + 0.04 * clamp(elapsed / 450) + 0.06 * out;
    this.face.scale.set(scale * Math.min(1, 1 / aspect), scale * Math.min(1, aspect), 1);
    if (now - this.lastDraw < 1000 / 30) return;
    this.lastDraw = now;
    this.paint(elapsed / 1000);
    this.map.needsUpdate = true;
  }

  paint(t) {
    const c = this.c;
    c.clearRect(0, 0, 768, 768);
    c.save();
    c.translate(384, 338);
    const power = 1 - (1 - clamp(t / 1.15)) ** 3;
    const arc = (r, from, to, width, color) => {
      c.beginPath();
      c.arc(0, 0, r, from, to);
      c.strokeStyle = color;
      c.lineWidth = width;
      c.stroke();
    };
    const text = (value, y, size, color) => {
      c.fillStyle = color;
      c.font = '700 ' + size + 'px Orbitron, sans-serif';
      c.textAlign = 'center';
      c.fillText(value, 0, y, 640);
    };
    text('J A R V I S', -235, 26, cyan);
    const halo = c.createRadialGradient(0, 0, 4, 0, 0, 218);
    halo.addColorStop(0, '#efffff');
    halo.addColorStop(0.18, '#49e6ff');
    halo.addColorStop(0.35, '#066586');
    halo.addColorStop(1, 'rgba(0,100,145,0)');
    c.fillStyle = halo;
    c.fillRect(-218, -218, 436, 436);
    arc(189, 0, TAU, 2, '#164253');
    arc(189, -Math.PI / 2, TAU * power - Math.PI / 2, 4, cyan);
    for (let i = 0; i < 96; i++) {
      const a = TAU * i / 96;
      arc(i % 8 ? 176 : 172, a, a + 0.012, i % 8 ? 7 : 15, i % 8 ? '#3b869d' : '#ecffff');
    }
    for (let i = 0; i < 3; i++) {
      const a = TAU * i / 3 + t * 1.6;
      arc(151, a, a + 1.55, 6, amber);
      arc(140, -a, -a + 0.88, 2, '#b9faff');
    }
    for (let i = 0; i < 12; i++) {
      const a = TAU * i / 12 - t * 0.6;
      arc(110, a, a + 0.42, 30, '#0b3444');
      arc(110, a, a + 0.42, 18, i < 12 * power ? cyan : '#195a73');
      arc(84, a, a + 0.36, 4, '#fff');
    }
    arc(66, 0, TAU, 9, '#021421');
    arc(54, 0, TAU, 3, '#fff');
    c.shadowBlur = 24;
    c.shadowColor = cyan;
    arc(30 + 3 * Math.sin(7 * t), 0, TAU, 12, '#f6ffff');
    c.shadowBlur = 0;
    for (const side of [-1, 1]) {
      for (let i = 0; i < 11; i++) {
        c.fillStyle = i === 5 ? amber : '#34758a';
        c.fillRect(225 * side, 15 * (i - 5), side * (i === 5 ? 74 : 12 + 15 * (i % 2)), 3);
      }
    }
    text(this.title.toUpperCase(), 273, 44, '#edfcff');
    c.font = '600 29px Rajdhani, sans-serif';
    c.fillStyle = cyan;
    c.fillText('We’re getting started', 0, 322); // centred below the destination
    c.restore();
  }
}
