import * as THREE from 'three';
import { canvasPlane, font, makeButton, makeWindow, pillButton, placeInFront, Presence } from '../ui.js';
import { drawIcon } from '../icons.js';

const COLORS = ['#1b2941', '#1962dc', '#008467', '#d53a4a', '#7b42cb'];
const PAPER = '#f9fbff';

export function createWhiteboard(ctx) {
  const gaze = ctx.gaze;
  let color = COLORS[0];
  let thick = false;
  let erasing = false;
  let pen = null;
  let previous = null;
  const history = [];

  const win = makeWindow(ctx, {
    w: 1.26, h: 0.88, ppm: 600, onClose: close,
    draw(c, W, H, u) {
      drawIcon(c, 'whiteboard', 5 * u, 4.4 * u, 4.5 * u, { color: '#80f2e0' });
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillStyle = '#fff';
      c.font = font(650, 3.2 * u);
      c.fillText('Whiteboard', 8.5 * u, 4.5 * u);
      c.textAlign = 'right';
      c.fillStyle = '#d2e5ed';
      c.font = font(500, 2.35 * u);
      const hint = gaze.usingHand ? 'Pinch to draw · Release to stop' : 'Tap to start · Tap again to stop';
      c.fillText(pen ? (erasing ? 'Erasing' : 'Drawing') : hint, W - 3.5 * u, 4.5 * u);
    },
  });
  ctx.world.add(win.group);

  // Draw directly into one texture. Store paths for undo instead of copying a
  // screenful of pixels on each pinch. The window survives closing and reopening.
  const paper = canvasPlane(1.2, 0.675, null, { ppm: 600 });
  paper.position.y = 0.0125;
  win.content.add(paper);
  const texture = paper.material.map;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  const canvas = texture.image;
  const ink = canvas.getContext('2d');
  const { width, height } = canvas;
  ink.lineCap = ink.lineJoin = 'round';

  function blank() {
    ink.fillStyle = PAPER;
    ink.fillRect(0, 0, width, height);
    texture.needsUpdate = true;
  }
  blank();

  function mark(stroke, from, to) {
    ink.fillStyle = ink.strokeStyle = stroke.color;
    ink.lineWidth = stroke.width;
    ink.beginPath();
    if (from) {
      ink.moveTo(from.x, from.y);
      ink.lineTo(to.x, to.y);
      ink.stroke();
    } else {
      ink.arc(to.x, to.y, stroke.width / 2, 0, Math.PI * 2);
      ink.fill();
    }
    texture.needsUpdate = true;
  }

  function finish() {
    if (!pen) return;
    pen = previous = null;
    win.redraw();
  }

  function sample(hit) {
    if (!hit?.uv || hit.object !== paper) { finish(); return; }
    const point = { x: hit.uv.x * width, y: (1 - hit.uv.y) * height };
    if (previous && Math.hypot(point.x - previous.x, point.y - previous.y) < 1.5) return;
    pen.stroke.points.push(point);
    mark(pen.stroke, previous, point);
    previous = point;
  }

  function start(pointer, held) {
    if (!presence.open || pen || gaze.drag || pointer.hovered !== paper || !pointer.hit?.uv) return;
    const stroke = { color: erasing ? PAPER : color, width: erasing ? 42 : thick ? 12 : 5, points: [] };
    history.push(stroke);
    pen = { pointer, held, stroke };
    sample(pointer.hit);
    win.redraw();
  }

  // Direct hits take priority over nearby magnetic toolbar buttons. Never begin
  // a stroke just because the head pointer rested on the page.
  gaze.add(paper, {
    enabled: () => presence.open, dwell: false, noSnap: true,
    onPress: () => start(gaze.primary, true),
    onRelease: () => { if (pen?.held && pen.pointer.pressed !== paper) finish(); },
    onSelect: () => { if (pen) finish(); else start(gaze.primary, false); },
  });

  function undo() {
    history.pop();
    blank();
    // A clear is itself undoable, including after adding new marks.
    for (let i = history.lastIndexOf(null) + 1; i < history.length; i++) {
      const stroke = history[i];
      const pts = stroke.points;
      for (let j = 0; j < pts.length; j++) mark(stroke, pts[j - 1], pts[j]);
    }
  }

  const tools = [];
  function addTool(button, x) {
    button.position.set(x, -0.382, 0.003);
    win.content.add(button);
    tools.push(button);
  }
  function use(action) {
    return () => {
      if (!presence.open) return;
      finish();
      action();
      for (const button of tools) button.userData.redraw();
    };
  }
  COLORS.forEach((value, i) => {
    addTool(makeButton(ctx, {
      w: 0.078, h: 0.078,
      onSelect: use(() => { color = value; erasing = false; }),
      draw(c, W, H) {
        const active = !erasing && color === value;
        c.beginPath();
        c.arc(W / 2, H / 2, W * 0.41, 0, Math.PI * 2);
        c.fillStyle = value;
        c.fill();
        c.lineWidth = W * (active ? 0.055 : 0.02);
        c.strokeStyle = active ? '#fff' : 'rgba(255,255,255,0.5)';
        c.stroke();
        if (active) drawIcon(c, 'check', W / 2, H / 2, W * 0.56, { weight: 3 });
      },
    }), -0.55 + i * 0.092);
  });
  function tool(x, label, action, active) {
    addTool(pillButton(ctx, { w: 0.155, h: 0.068, label, active, accent: '#80f2e0', onSelect: use(action) }), x);
  }
  tool(-0.035, () => thick ? 'Thick' : 'Thin', () => { thick = !thick; erasing = false; });
  tool(0.145, 'Eraser', () => { erasing = !erasing; }, () => erasing);
  tool(0.325, 'Undo', undo);
  tool(0.505, 'Clear', () => {
    if (history.length && history.at(-1)) history.push(null);
    blank();
  });

  const presence = new Presence(win.group);
  let usingHand = gaze.usingHand;
  function close() {
    finish();
    if (gaze.drag?.obj === win.group) gaze.endDrag();
    presence.hide();
  }

  return {
    get isOpen() { return presence.open; },
    open() {
      finish();
      ctx.home.close();
      placeInFront(ctx, win.group, 1.55);
      presence.show();
      ctx.sound.whoosh();
    },
    close,
    update(t, dt) {
      presence.update(dt);
      if (!presence.open) return;
      if (usingHand !== gaze.usingHand) { usingHand = gaze.usingHand; win.redraw(); }
      if (!pen) return;
      const { pointer, held } = pen;
      if (!pointer.active || gaze.drag || (held && pointer.pressed !== paper)) { finish(); return; }
      sample(pointer.hit);
    },
  };
}
