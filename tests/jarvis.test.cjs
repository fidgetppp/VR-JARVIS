// Run with node --test tests/jarvis.test.cjs. No microphone, API key or network required.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');
const source = read('js/jarvis.js').replace(/^import .*;$/gm, '').replace(/^export /gm, '');
const app = read('app.js');
const walkFactory = app.match(/walk: \(\) => \(\{[^\n]+?\}\),/)[0];
function rig() {
  const log = [], timers = new Map(), speech = [];
  let seq = 0;
  const env = {
    window: {}, navigator: {}, document: { hidden: false }, performance: { now: () => 100 },
    console, AbortController, clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
    setTimeout(fn, ms) { timers.set(++seq, { fn, ms }); return seq; },
    clearTimeout(id) { timers.delete(id); },
    location: { set href(url) { log.push('navigate:' + url); } },
    fetch: async url => { log.push('fetch:' + url); throw Error('offline'); },
    speechSynthesis: { cancel() {}, speak(u) { speech.push(u); } },
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    loadArc: async () => { throw Error('no models'); },
  };
  env.window.speechSynthesis = env.speechSynthesis;
  env.window.SpeechRecognition = class {
    start() { this.onaudiostart(); }
    abort() {}
    emit(text) { const result = [{ transcript: text }]; result.isFinal = true; this.onresult({ results: [result] }); }
  };
  const c = vm.createContext(env);
  const Jarvis = vm.runInContext(source + '\nJarvis', c);
  const walk = vm.runInContext('({' + walkFactory + '}).walk()', c);
  timers.clear();
  const ctx = {
    sound: { blip() {}, duck() {}, unlock() {} }, apps: {}, settings: {}, saveSettings() {},
    appIds: [...app.matchAll(/^  (\w+): create\w+,/gm)].map(m => m[1]).concat('walk'),
    launch(id) { if (id === 'walk') walk.open(); else log.push('open:' + id); },
    home: { open: () => log.push('home'), close() {} }, resetHome: () => { log.push('reset'); j.close(); },
    env: { currentId: 'forest' }, immersion: { target: 1, set: v => log.push('immersion:' + v) },
    setEnvironment: id => log.push('env:' + id), enterCoaster: () => log.push('ride'),
    recenter: () => log.push('recenter'), setHands: on => log.push('hands:' + on),
    setFollow: on => log.push('follow:' + on), handsOn: () => true, follow: () => false,
  };
  const j = Object.assign(Object.create(Jarvis.prototype), {
    ctx, state: 'idle', wake: true, fails: 0, items: [], pending: [], notices: [], tasks: [], timers: [],
    video: { videoWidth: 0 }, labels: { clear() {} }, dash: { open: false, hide() {}, show() {}, drawAll() {} },
    notify: { open: false, show() {}, hide() {} }, redraw() {},
  });
  function fire(ms) {
    const pair = [...timers].find(([, t]) => t.ms === ms);
    assert.ok(pair, 'expected timer ' + ms + ', found ' + [...timers.values()].map(t => t.ms));
    timers.delete(pair[0]); pair[1].fn();
  }
  return { j, log, speech, fire, ctx, env, timers };
}
const phrases = ['take me to walk', 'take me to to walk', 'take me to a walk', 'take me for walk',
  'take me on a walk', 'open Walk', 'go for a walk', 'walk mode', 'walk', 'open walking mode',
  'Hey Jarvis, take me to Walk!', 'Jarvis take me to the Walk app please', 'take me to the courtyard',
  'could you please take me to to walk right now?', 'launch walk', 'take me to Sponza', 'let’s go for a walk'];
for (const phrase of phrases) test('Walk: ' + phrase, async () => {
  const { j, ctx, log, fire, speech } = rig();
  ctx.apps.arc = { isOpen: true, command() { throw Error('ARC intercepted'); } };
  await j.handle(phrase);
  assert.deepEqual(log, []);
  fire(160);
  assert.equal(speech[0].text, 'Opening Walk.');
  speech[0].onend(); speech[0].onend();
  assert.deepEqual(log, ['navigate:walk.html']);
});
for (const phrase of ['play Walk on YouTube', 'how do I walk?', 'close Walk', 'tell me about the courtyard',
  'open walking mode and then go home', 'walk me through this', 'what is a walk?', 'do not take me for a walk']) {
  test('no unintended navigation: ' + phrase, () => {
    const local = rig().j.localIntent(phrase.toLowerCase());
    assert.ok(!local?.actions?.some(a => a.do === 'open' && a.app === 'walk'));
  });
}
const apps = { cinema:'cinema', planets:'planets', environments:'environments', music:'music',
  'PC screen':'desktop', display:'display', ARC:'arc', widgets:'widgets', showroom:'showroom',
  whiteboard:'whiteboard', 'white board':'whiteboard', boxing:'boxing', repulsor:'repulsor' };
for (const [name, id] of Object.entries(apps)) {
  for (const verb of ['open', 'close']) test(verb + ' ' + name, async () => {
    const { j, ctx, log } = rig();
    ctx.apps[id] = { isOpen:true, close: () => log.push('close:' + id) };
    await j.handle(verb + ' ' + name);
    assert.deepEqual(log, [verb + ':' + id]);
  });
}
const worlds = { 'mossy forest':'forest', 'waterfall grotto':'grotto', 'hidden beach':'beach',
  'alpine lake':'alpine', 'snowy forest':'snow', 'milky way':'milkyway', 'mountain summit':'summit',
  'island lake':'island', orbit:'space', horizon:'sunset', 'neon drive':'neon', 'polar night':'aurora' };
const commands = { 'take me back to normal':'reset', 'take me home':'reset', 'go home':'home',
  'recenter':'recenter', 'hand tracking off':'hands:false', 'follow me on':'follow:true',
  'immersion 50':'immersion:0.5', 'take me to the rollercoaster':'ride', 'suit up':'open:repulsor',
  'take me to my room':'immersion:0', 'change my wallpaper to the beach':'env:beach' };
for (const [name,id] of Object.entries(worlds)) commands['take me to ' + name] = 'env:' + id;
for (const [phrase, expected] of Object.entries(commands)) test(phrase, async () => {
  const { j, log } = rig();
  await j.handle(phrase);
  assert.deepEqual(log, [expected]);
});
test('no speech callback still navigates', async () => {
  const { j, fire, log } = rig();
  await j.handle('walk'); fire(1400); assert.deepEqual(log, ['navigate:walk.html']);
});
test('unavailable speech still navigates', async () => {
  const { j, env, log } = rig(); delete env.window.speechSynthesis;
  await j.handle('walk'); assert.deepEqual(log, ['navigate:walk.html']);
});
test('dismiss cancels pending navigation', async () => {
  const { j, fire, log, speech } = rig(); await j.handle('walk'); fire(160);
  j.close(); speech[0].onend(); assert.deepEqual(log, []);
});
test('next reply replaces pending Walk', async () => {
  const { j, fire, log, speech } = rig(); await j.handle('walk'); fire(160);
  await j.handle('go home'); speech[0].onend(); assert.deepEqual(log, ['home']);
});
test('paused wake phrase and repeated word reach Walk', () => {
  const { j, fire, log, speech } = rig(); j.wakeUp();
  j.rec.emit('Hey Jarvis'); j.rec.onend(); j.rec.emit('take me to to walk');
  fire(160); speech[0].onend(); assert.deepEqual(log, ['navigate:walk.html']);
});
test('lost audio recovers without end', () => {
  const { j, fire } = rig(); j.wakeUp(); const prev = j.rec;
  prev.onaudioend(); fire(650); fire(400); assert.notEqual(j.rec, prev); assert.equal(j.micState, 'wake');
});
for (const stage of ['fetch','body','arc','scan']) test(stage + ' timeout recovers', async () => {
  const { j, ctx, env, fire, log, speech } = rig();
  const never = new Promise(() => {});
  env.fetch = async () => stage === 'body' ? { ok:true, json: () => never } : never;
  if (stage === 'arc') ctx.apps.arc = { isOpen:true, command: () => never };
  if (stage === 'scan') j.performScan = () => { j.setState('scanning'); return never; };
  const done = stage === 'scan' ? j.scan('scan') : j.handle('tell me a story');
  await new Promise(resolve => setImmediate(resolve));
  fire(stage === 'scan' ? 25000 : 15000);
  await done; fire(160); assert.match(speech[0].text, /too long/);
  speech[0].onend(); fire(350); assert.equal(j.micState, 'wake');
  j.rec.emit('Jarvis, go home'); j.rec.onspeechend(); assert.deepEqual(log, ['home']);
});
test('late remote response after reset cannot launch an app', async () => {
  const { j, env, log } = rig(); let resolve;
  env.fetch = () => new Promise(r => { resolve = r; });
  const old = j.handle('tell me a story');
  await j.handle('take me back to normal');
  resolve({ ok:true, json: async () => ({ actions:[{do:'open', app:'cinema'}] }) });
  await old; await new Promise(r => setImmediate(r));
  assert.deepEqual(log, ['reset']);
});
test('offline fallback gives a spoken error and rearms', async () => {
  const { j, fire, speech } = rig(); await j.handle('tell me a story');
  fire(160); assert.match(speech[0].text, /reach/); speech[0].onend(); fire(350);
  assert.equal(j.micState, 'wake');
});
test('other local routes and game delegation', () => {
  const { j, ctx } = rig();
  for (const [phrase, action] of [['scan','scan'],['open hud','hud'],['close hud','hud'],['play music','music'],
    ['pause music','music_stop'],['search youtube for lofi','youtube'],['close everything','close_all']]) {
    assert.equal(j.localIntent(phrase).actions[0].do, action, phrase);
  }
  ctx.apps.boxing = { isOpen:true, voiceMatch: cmd => cmd === 'pause' ? 'Paused.' : null };
  assert.equal(j.localIntent('pause').actions[0].do, 'app');
});
