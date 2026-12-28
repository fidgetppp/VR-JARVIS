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
    launchHud: {
      visible: false,
      start(id) { this.visible = true; this.id = id; },
      cancel() { this.visible = false; },
      finish() { this.visible = false; },
    },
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
function finishIntro({ ctx, fire, speech, log }, id) {
  assert.equal(ctx.launchHud.visible, true);
  assert.equal(ctx.launchHud.id, id);
  assert.deepEqual(log, []);
  fire(160);
  assert.equal(speech[0].text, "We're getting started.");
  fire(1250);
  assert.deepEqual(log, [], 'still waiting for speech');
  speech[0].onend();
  assert.equal(ctx.launchHud.visible, false);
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
  assert.equal(ctx.launchHud.id, 'walk');
  assert.equal(speech[0].text, "We're getting started.");
  speech[0].onend(); speech[0].onend();
  assert.deepEqual(log, [], 'still waiting for animation');
  fire(1250);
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
  test('voice launch: ' + name, async () => {
    const r = rig();
    await r.j.handle('open ' + name);
    finishIntro(r, id);
    assert.deepEqual(r.log, ['open:' + id]);
    r.fire(150);
    assert.equal(r.j.micState, 'wake');
  });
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
  const r = rig();
  const { j, log } = r;
  await j.handle(phrase);
  if (expected === 'ride') finishIntro(r, 'coaster');
  if (expected === 'open:repulsor') finishIntro(r, 'repulsor');
  assert.deepEqual(log, [expected]);
});
test('no speech callback still navigates', async () => {
  const { j, fire, log } = rig();
  await j.handle('walk'); fire(160); fire(1250);
  assert.deepEqual(log, []);
  fire(4500); assert.deepEqual(log, ['navigate:walk.html']);
});
test('slow voice can finish after 2.5 seconds without being cut off', async () => {
  const { j, fire, timers, speech, log } = rig();
  await j.handle('open cinema');
  fire(160); fire(1250);
  assert.ok([...timers.values()].every(t => t.ms > 2500));
  assert.deepEqual(log, []);
  speech[0].onend();
  assert.deepEqual(log, ['open:cinema']);
  assert.ok(![...timers.values()].some(t => t.ms === 4500));
});
test('speech error still waits for the animation and only launches once', async () => {
  const { j, fire, speech, log } = rig();
  await j.handle('open cinema');
  fire(160); speech[0].onerror();
  assert.deepEqual(log, []);
  fire(1250); speech[0].onend();
  assert.deepEqual(log, ['open:cinema']);
});
test('unavailable speech still navigates', async () => {
  const { j, env, log, fire } = rig(); delete env.window.speechSynthesis;
  await j.handle('walk'); assert.deepEqual(log, []);
  fire(1250); assert.deepEqual(log, ['navigate:walk.html']);
});
test('dismiss cancels pending navigation', async () => {
  const { j, fire, log, speech } = rig(); await j.handle('walk'); fire(160);
  j.close(); speech[0].onend(); assert.deepEqual(log, []);
  assert.equal(j.ctx.launchHud.visible, false);
  assert.equal(j.launchIntro, null);
});
test('next reply replaces pending Walk', async () => {
  const { j, fire, log, speech } = rig(); await j.handle('walk'); fire(160);
  await j.handle('go home'); speech[0].onend(); assert.deepEqual(log, ['home']);
});
test('paused wake phrase and repeated word reach Walk', () => {
  const { j, fire, log, speech } = rig(); j.wakeUp();
  j.rec.emit('Hey Jarvis'); j.rec.onend(); j.rec.emit('take me to to walk');
  fire(160); speech[0].onend(); fire(1250); assert.deepEqual(log, ['navigate:walk.html']);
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

for (const [app, phrases] of Object.entries({
  boxing: ['start the fight','pause','resume','rematch','ring mode','real world mode','champion','easy','pro','how am i doing'],
  repulsor: ['start','pause','resume','restart','arena room','arena forest','arena beach','what wave','status'],
})) {
  const src = read('js/apps/' + app + '.js');
  const start = src.indexOf(app === 'boxing' ? '  function voiceCmd(' : '  const ARENA_WORDS');
  const fn = src.slice(start, src.indexOf('\n  }',src.indexOf('  function voiceCmd(',start))+4);
  for (const phrase of phrases) test(app + ': ' + phrase, async () => {
    const { j, ctx, log, fire, speech } = rig();
    const match = vm.runInNewContext(fn + '\nvoiceCmd', {state:'menu', score:0, wave:1, shield:100});
    ctx.apps[app] = { isOpen:true, voiceMatch: t => match(t, false), voice: t => log.push(t) };
    await j.handle(phrase);
    assert.deepEqual(log, [phrase]);
    fire(160); assert.ok(speech[0].text);
  });
}
for (const action of ['arc','timer','task','pc_open','pc_key','pc_type','pc_scroll','youtube','music','music_stop','hud','close_all']) {
  test('simulated server response: ' + action, async () => {
    const { j, ctx, env, log, fire, speech } = rig();
    const seen = [];
    ctx.apps.desktop = { openUrl: url => seen.push(url) };
    ctx.apps.music = { playMood: v => seen.push(v), stop: () => seen.push('stop') };
    ctx.apps.widgets = { isOpen: true, close: () => seen.push('closed') };
    j.dash.show = () => seen.push('shown');
    j.startTask = goal => seen.push(goal);
    j.timer = seconds => seen.push(seconds);
    env.fetch = async (url, opts) => {
      if (url === '/pc/input') { seen.push(JSON.parse(opts.body).type); return; }
      assert.equal(url, '/jarvis/ask');
      return { ok:true, json: async () => ({say:'Done', actions:[{do:action, model:'heart', seconds:45,
        goal:'Research', url:'https://example.org/', query:'cats', on:true, mood:'pulse', key:'up', text:'hello'}]}) };
    };
    await j.handle('tell me something');
    const target = { arc:'arc', music:'music', pc_open:'desktop', youtube:'desktop' }[action];
    if (target) {
      assert.deepEqual(seen, []);
      finishIntro({ctx,fire,speech,log}, target);
    }
    if (action === 'arc') { assert.equal(ctx.arcRequest.model,'heart'); assert.deepEqual(log,['open:arc']); }
    else assert.deepEqual(seen,[{timer:45,task:'Research',pc_open:'https://example.org/',pc_key:'key',pc_type:'type',
      pc_scroll:'scroll',youtube:'https://www.youtube.com/results?search_query=cats',music:'pulse',music_stop:'stop',
      hud:'shown',close_all:'closed'}[action]]);
    if (!target) { fire(160); assert.equal(speech[0].text,'Done'); }
  });
}
for (const mode of ['normal','blocked','slow','failure']) test('Walk start screen: ' + mode, async () => {
  const src = read('js/walk.js').replace(/\r/g, '');
  const boot = src.slice(src.lastIndexOf('(async () => {', src.indexOf('async function prepare(id)')), src.lastIndexOf("if (params.has('debug'))"));
  assert.ok(boot.includes('await prepare(worldId)'), 'Walk startup block missing');
  const els = { mode:{}, go:{disabled:true}, simple:{style:{}} };
  const timers = new Map();
  let message = '', complete;
  const never = new Promise(() => {});
  const done = vm.runInNewContext(boot, {
    navigator:{ xr:{ isSessionSupported: () => mode === 'blocked' ? never : true } },
    els, document:{getElementById:()=>({})}, WORLDS:[], worldId:'courtyard',
    setTimeout(fn, ms) { timers.set(ms,fn); return ms; }, clearTimeout(ms) { timers.delete(ms); },
    status(s) { message = s; },
    async load() {
      if(mode === 'failure') throw Error('offline');
      if(mode === 'slow') await new Promise(r => {complete=r;});
    },
    heightAt:()=>0,pos:{},EYE:1,UP:{},yaw0:0,innerWidth:900,innerHeight:600,
    camera:{position:{set(){}},quaternion:{setFromAxisAngle(){}},updateProjectionMatrix(){}},
    renderer:{setRenderTarget(){},render(){}}, scene:{},
  });
  if(mode === 'blocked') timers.get(3000)();
  if(mode === 'slow') {
    await new Promise(r=>setImmediate(r));
    timers.get(12000)(); assert.match(message,/Still loading/); complete();
  }
  await done;
  if(mode === 'failure') { assert.match(message,/Reload Walk/); assert.equal(els.go.disabled,true); }
  else { assert.equal(els.go.disabled,false); assert.equal(els.go.textContent,mode==='blocked'?'ENTER':'START WALKING'); }
});
test('network scan follows the camera and returns to wake', async () => {
  const {j,env,ctx,fire,speech}=rig();
  env.THREE={Quaternion:class {}};
  ctx.camera={getWorldQuaternion:q=>q};
  j.video={videoWidth:320,videoHeight:180};
  j.labels.show=()=>{};
  env.document.createElement=()=>({getContext:()=>({drawImage(){}}),toDataURL:()=>'mock'});
  env.fetch=async url=>({ok:url==='/jarvis/scan',json:async()=>({say:'Scanned',items:[]})});
  await j.handle('scan');
  await new Promise(resolve=>setImmediate(resolve));
  fire(160); assert.equal(speech[0].text,'Scanned'); speech[0].onend(); fire(350);
  assert.equal(j.micState,'wake');
});
test('new scene command cancels Walk even when confirmation is silent', async () => {
  const {j,log,fire,speech}=rig();
  await j.handle('walk'); fire(160);
  await j.handle('take me to the beach'); speech[0].onend();
  assert.deepEqual(log,['env:beach']);
});
