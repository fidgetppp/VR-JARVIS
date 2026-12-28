// JARVIS: voice assistant with an Iron-Man-style HUD.
//  · Say "Hey Jarvis, …" (wake word, on by default) or tap the JARVIS button and speak.
//    The phone's own microphone listens; the reply is spoken on the phone.
//  · Common commands run instantly on the headset; everything else goes to Claude on the PC
//    (/jarvis/ask), which answers with a spoken reply plus actions from a fixed menu.
//  · "Scan" sends a camera frame to Claude and shows what it sees.
// HUD artwork (assets/hud/*.jpg) is layered with additive blending, black = transparent.
import * as THREE from 'three';
import { clamp, damp } from './ui.js';
import { NotifyView, loadFonts } from './jarvis-hud.js';
import { HudFrame } from './hud-frame.js';
import { ScanLabels } from './scan-labels.js';
import { loadArc, customModelId } from './apps/arc.js';

// ARC's model library is ~250 KB: fetch it in the background shortly after start.
setTimeout(() => loadArc().catch(() => {}), 6000);

const APP_NAMES = {
  whiteboard: /^(?:white ?board|drawing board|sketch ?pad)$/,
  environments: /environment|world|scenery/, cinema: /cinema|movie|theat(er|re)/, planets: /planet|solar/,
  showroom: /showroom|product|drone/, music: /music|song/, widgets: /widget|clock/, display: /display|setting/,
  desktop: /pc|computer|desktop|screen|laptop/,
  arc: /^(the )?arc$|^arc |model viewer|3d models?|hologram(s)?$/,
  boxing: /boxing|boxer|^box$|fight/,
  walk: /^(?:walk(?:ing)?(?: world| mode| app)?|courtyard|sponza)$/,
  repulsor: /repulsor|game|iron ?man|suit/,
};
// Whole destinations only: a question about a ride or a song title isn't a request to board.
const COASTER = /^(?:(?:the|a|that|my|vr|360°?|three sixty|virtual|shei ?kra) )*(?:(?:(?:roller|roll a) ?)?coasters?|roller ?costers?|shei ?kra|shee ?kra|shikra|(?:theme|amusement) park ride|thrill ride|ride)(?: (?:ride|video|experience|mode|vr|360°?|again|now))*$/;

function coasterRequest(text, riding) {
  const t = text.replace(/[’']/g, '').replace(/[,\s-]+/g, ' ').trim()
    .replace(/^(?:(?:please|can you|could you|would you|lets|can we|i want to|id like to|i wanna) )+/, '')
    .replace(/(?: (?:please|for me|right now))+$/, '');
  if (riding && /^(?:stop|exit|leave|end|close|get (?:me )?off)(?: (?:the|this))? (?:ride|roller ?coaster|coaster|shei ?kra)$/.test(t)) {
    return { say: 'Back to your room.', actions: [{ do: 'environment', id: 'passthrough' }] };
  }
  const destination = t.replace(/^(?:(?:take|bring|send|put|get|transport) (?:me|us) (?:back )?(?:to|on|in|for)|go (?:back )?(?:to|on|for)|switch to|show(?: me)?|open|play|load|start|launch|ride|experience|watch|hop on|i want) /, '');
  if (COASTER.test(destination)) {
    return { say: 'Starting the roller coaster.', actions: [{ do: 'environment', id: 'coaster' }] };
  }
  return null;
}

// Checked in order: the first match wins (so "snowy forest" is the snow, not the forest).
const ENV_NAMES = [
  ['coaster', COASTER],
  ['snow', /snowy|snow forest|winter forest/], ['milkyway', /milky ?way|night sky|stars|galaxy/],
  ['grotto', /grotto|waterfall/], ['beach', /beach|sea ?side|ocean|\bcoast(?:line|al)?\b/], ['island', /island/],
  ['alpine', /alpine|frozen lake|alps/], ['summit', /summit|mountain|peak|hill ?top/],
  ['forest', /forest|woods|jungle|nature/],
  ['space', /orbit|space|planet view/], ['sunset', /horizon|sunset|lake/], ['neon', /neon|synth|retro/],
  ['aurora', /aurora|polar|snow|northern/], ['passthrough', /passthrough|real world|my room|the room|leave/],
];
const ENV_IDS = ENV_NAMES.map(([id]) => id).filter((id) => id !== 'passthrough');
function wallpaperRequest(text) {
  const match = normalizeSpeech(text).match(/^(?:please )?(?:change|set|switch) (?:my |the )?(?:wallpaper|background|environment|scenery) to (?:a |the )?(.+?)(?: please)?$/);
  if (!match || /\b(?:and|then|also)\b/.test(match[1])) return null;
  const id = ENV_NAMES.find(([, re]) => re.test(match[1]))?.[0];
  return id ? { say: 'Right away.', actions: [{ do: 'environment', id }] } : null;
}
// Match complete destinations only. Walk leaves this page, so questions,
// song titles and "close Walk" must never be treated as launches.
function walkRequest(text) {
  const t = normalizeSpeech(text).replace(/[’']/g, '')
    .replace(/^(?:(?:please|can you|could you|would you|lets|can we|i want to|id like to|i wanna) )+/, '')
    .replace(/(?: (?:please|for me|right now|now))+$/, '');
  return /^(?:(?:(?:take|bring|send|get) (?:me|us) (?:to(?: to)?|for|on|into)|go (?:to|for|on)|switch to|open|launch|start|load|show(?: me)?|enter) )?(?:(?:a|the|my) )?(?:walk(?:ing)?(?: app| mode| world| experience)?|courtyard|sponza)$/.test(t);
}

const NAMED_APPS = {
  environments: 'environments', cinema: 'cinema', planets: 'planets', arc: 'arc',
  showroom: 'showroom', repulsor: 'repulsor', 'repulsor strike': 'repulsor',
  whiteboard: 'whiteboard', 'white board': 'whiteboard', boxing: 'boxing',
  music: 'music', widgets: 'widgets', display: 'display', desktop: 'desktop', 'pc screen': 'desktop',
};

// "show me / spawn / deep dive …" a model from ARC
const ARC_ASK = /^(?:spawn|show me|show|pull up|bring up|deep dive(?: into| on)?|load|display|open|give me|let me see|i want to see)\s+(?:the |a |an |me )?(.+)$/;

// Speech engines mishear the name a lot: accept the usual variants.
const WAKE_SRC = String.raw`\b(?:(?:hey|hi|ok|okay|yo|a)[\s,.!?:-]*)?(?:jar[\s-]*v(?:is[s]?|ice|i|as|es|us)|jervis|javis|jarbis|garvis|charvis|travis)\b[,.!?:;\s-]*`;
const WAKE_ANY = new RegExp(WAKE_SRC, 'i');
function normalizeSpeech(text) {
  return text.toLowerCase().replace(/[,.!?\s]+/g, ' ').trim();
}

function resetRequest(text) {
  const t = normalizeSpeech(text)
    .replace(/^(?:(?:please|can you|could you|would you) )+/, '')
    .replace(/(?: (?:please|now))+$/, '');
  return /^(?:(?:take|bring|send|get|put) me |go |switch )?back to (?:normal(?: mode)?|(?:the |my )?home screen)$/.test(t)
    || /^(?:return (?:me )?to normal|reset (?:everything|to normal)|take me home)$/.test(t);
}
// Text after the LAST wake word in a transcript, or null if there is none.
function afterWake(text) {
  const re = new RegExp(WAKE_SRC, 'gi');
  let m;
  let last = null;
  while ((m = re.exec(text))) { last = m; if (m[0] === '') re.lastIndex++; }
  return last ? text.slice(last.index + last[0].length).trim() : null;
}

const SR = () => window.SpeechRecognition || window.webkitSpeechRecognition || null;

// ---------------------------------------------------------------------------
// Voice priming. iOS only grants the microphone and lets speechSynthesis talk when they are
// first used inside a tap. app.js calls this from the Start button; the recognizer started
// here is adopted by JARVIS as its wake-word listener.
// ---------------------------------------------------------------------------
let primed = null;      // { rec, events[] } while running
let ttsUnlocked = false;
export function primeVoice() {
  if ('speechSynthesis' in window && !ttsUnlocked) {
    try {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      speechSynthesis.speak(u);
      ttsUnlocked = true;
    } catch (_) { /* no speech output */ }
  }
  const Rec = SR();
  if (!Rec || primed) return;
  try {
    const r = new Rec();
    r.lang = 'en-US';
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 3;
    const box = { rec: r, events: [], capturing: false, audioEvents: 'onaudiostart' in r };
    if (!box.audioEvents) r.onstart = () => { box.capturing = true; };
    r.onaudiostart = () => { box.capturing = true; };
    r.onaudioend = () => { box.capturing = false; };
    // Buffer whatever happens before JARVIS adopts it.
    r.onresult = (e) => box.events.push(['result', e]);
    r.onerror = (e) => box.events.push(['error', e]);
    r.onend = () => { box.events.push(['end']); if (primed === box) primed = null; };
    r.start();
    primed = box;
  } catch (_) { primed = null; }
}
function takePrimed() {
  const p = primed;
  primed = null;
  return p;
}

// ---------------------------------------------------------------------------
export class Jarvis {
  constructor(ctx, video) {
    this.ctx = ctx;
    this.video = video;
    this.state = 'idle';          // idle | listening | thinking | speaking | scanning
    this.heard = '';
    this.reply = '';
    this.shownReply = 0;          // typewriter progress
    this.items = [];
    this.detail = '';             // longer result text of the last task
    this.level = 0;
    this.hideAt = 0;
    this.wake = !!ctx.settings.jarvisWake;
    this.timers = [];
    this.notices = [];            // {label, text, icon, until}
    this.tasks = [];              // {id, label, status}
    this.pending = [];            // finished tasks waiting for JARVIS to be free to report them
    this.fails = 0;               // recognizer restarts that failed in a row (backoff)
    this.retryAt = 0;
    this.needsTap = false;        // iOS refused to start the mic without a tap
    this.lastCheck = 0;
    this.notify = new NotifyView(this);
    this.dash = new HudFrame(ctx, { mode: 'jarvis', jarvis: this }); // the HUD: a visor frame
    this.labels = new ScanLabels(ctx);                                   // ARC-style labels on scanned things
    this.pickVoice();
    if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => this.pickVoice();
    loadFonts().then(() => this.redraw());
  }

  // Open = the dashboard or the notification is showing.
  get isOpen() { return this.dash.open || this.notify.open; }

  // For the Dock status line: what the microphone is doing.
  get micState() {
    if (this.needsTap) return 'blocked';
    if (this.rec && this.capturing) return this.wakeOnly ? 'wake' : 'live';
    if (this.rec || (this.wake && this.state === 'idle')) return 'starting';
    return this.wake ? 'waiting' : 'off';
  }

  replyShown() { return this.reply.slice(0, Math.floor(this.shownReply)); }
  running() { return this.tasks.filter((t) => t.status === 'running'); }
  activeNotice() {
    const now = performance.now();
    this.notices = this.notices.filter((n) => n.until > now);
    return this.notices[this.notices.length - 1] || null;
  }

  redraw() {
    if (this.notify.open) this.notify.draw();
    if (this.dash.open) this.dash.draw();
  }

  // A system message (e.g. "PC screen connected", "Task Completed: …").
  notice(text, ms = 2500, { label = 'JARVIS', icon = 'bell' } = {}) {
    text = String(text).replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '').trim();
    this.notices.push({ label, text, icon, until: performance.now() + Math.max(1800, ms) });
    if (!this.dash.open) { this.notify.show(); this.hideAt = Math.max(this.hideAt, performance.now() + Math.max(1800, ms)); }
    this.redraw();
  }

  setState(s) {
    if (this.state === s) return;
    this.state = s;
    this.redraw();
    if (s === 'idle') this.flushPending();
  }

  // Show JARVIS: in the dashboard if it's open, otherwise as the slide-in notification.
  show() {
    if (!this.dash.open && !this.notify.open) {
      this.notify.show();
      this.ctx.sound.blip(880, 0.14, 0.04, 'sine', 1.6);
    }
    this.hideAt = 0;
    this.redraw();
  }

  // Auto-hide only ever hides the notification; the dashboard stays until you close it.
  hide() {
    this.notify.hide();
    this.items = [];
  }

  openDashboard() {
    this.ctx.sound.unlock();
    this.notify.hide();
    this.dash.show();
    this.dash.drawAll();
  }

  closeDashboard() {
    this.close();
  }

  resetView() {
    this.dash.hide();
    this.notices = [];
    this.hideAt = 0;
    this.close();
  }

  // Dismiss: stop talking and listening for a command, hide everything. The wake word stays armed.
  close() {
    this.cancelLaunch();
    this.cancelCommand();
    this.utterance = null;
    clearTimeout(this.silence);
    if (this.rec && !this.wakeOnly) this.stopListening();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    this.ctx.sound.duck(false);
    clearTimeout(this.speakGuard);
    this.state = 'idle';
    this.hide();
    this.labels.clear(); // the HUD frame stays: only "close the HUD" closes it
    this.heard = '';
    this.reply = '';
    this.detail = '';
    this.resumeWake(300);
  }

  // Everything off (leaving VR).
  shutdown() {
    this.off = true;
    this.close();
    this.stopListening();
    clearTimeout(this.wakeTimer);
    for (const id of this.timers) clearTimeout(id);
    this.timers = [];
  }

  // Entering VR: start listening for the wake word.
  wakeUp() {
    this.off = false;
    this.needsTap = false;
    this.fails = 0;
    if (this.wake) this.listen({ wakeOnly: true });
  }

  resumeFromBackground() {
    if (!this.wake || this.off || this.needsTap || this.state !== 'idle') return;
    // A suspended tab can keep a recognizer object even after the microphone stopped.
    this.stopListening();
    this.resumeWake(150);
  }

  environmentChanged() {
    // Check capture after the fade. A quiet room isn't a reason to interrupt a live mic.
    clearTimeout(this.sceneGuard);
    const rec = this.rec;
    if (!this.wake || this.off || this.needsTap || this.state !== 'idle') return;
    if (!rec) { this.resumeWake(100); return; }
    if (!this.wakeOnly) return;
    this.sceneGuard = setTimeout(() => {
      if (this.rec !== rec || !this.wakeOnly || this.state !== 'idle' || this.off || !this.wake
        || this.needsTap || document.hidden || this.capturing || this.endGuard) return;
      this.stopListening();
      this.resumeWake(100);
    }, 800);
  }

  // ---- voice out ----
  pickVoice() {
    if (!('speechSynthesis' in window)) return;
    const vs = speechSynthesis.getVoices();
    this.voice = vs.find((v) => /daniel/i.test(v.name) && /en[-_]GB/i.test(v.lang))
      || vs.find((v) => /en[-_]GB/i.test(v.lang))
      || vs.find((v) => /^en/i.test(v.lang)) || null;
  }

  speak(text, then, maxWait) {
    this.utterance = null;
    clearTimeout(this.speakGuard);
    this.reply = text;
    this.shownReply = 0;
    this.setState('speaking');
    this.show();
    // The mic must be off while the phone talks: iOS otherwise plays speech quietly through
    // the earpiece, and JARVIS would hear himself.
    this.stopListening();
    if (!('speechSynthesis' in window) || !text) { this.afterSpeak(then); return; }
    speechSynthesis.cancel();
    // Lower the UI sounds under the voice so they don't crackle over it.
    this.ctx.sound.duck(true);
    const u = new SpeechSynthesisUtterance(text);
    if (this.voice) u.voice = this.voice;
    u.lang = this.voice ? this.voice.lang : 'en-GB';
    u.rate = 1.03;
    u.pitch = 0.95;
    u.volume = 1;
    // A canceled utterance may fire its end event after the next reply starts.
    this.utterance = u;
    const finish = () => {
      if (this.utterance !== u) return;
      this.utterance = null;
      this.afterSpeak(then);
    };
    u.onboundary = () => { if (this.utterance === u) this.level = 1; };
    u.onend = u.onerror = finish;
    setTimeout(() => {
      if (this.utterance !== u) return;
      try { speechSynthesis.speak(u); } catch (_) { finish(); }
    }, 160);
    this.speakGuard = setTimeout(() => {
      if (this.utterance !== u) return;
      u.onend = u.onerror = null;
      speechSynthesis.cancel();
      finish();
    }, maxWait ?? (3000 + text.length * 90));
  }

  afterSpeak(then) {
    clearTimeout(this.speakGuard);
    this.ctx.sound.duck(false);
    if (this.state !== 'speaking') return;
    this.shownReply = this.reply.length;
    if (this.launchIntro) {
      this.launchIntro.spoken = true;
      this.finishLaunch();
      return;
    }
    // the notification stays long enough to read, then slides away
    this.hideAt = performance.now() + (this.items.length || this.detail ? 12000 : 7000);
    this.setState('idle');
    if (then) then();
    this.resumeWake(350);
  }

  // ---- voice in ----
  recognizer() {
    const Rec = SR();
    if (!Rec) return null;
    const r = new Rec();
    r.lang = 'en-US';
    r.interimResults = true;
    r.maxAlternatives = 3;
    return r;
  }

  // Called from every tap on the VR view (a user gesture): unlock speech, (re)start the mic.
  arm() {
    if (this.off) return;
    if (!ttsUnlocked) primeVoice();
    this.needsTap = false;
    this.fails = 0;
    this.retryAt = 0;
    if (this.wake && !this.rec && this.state === 'idle') this.listen({ wakeOnly: true });
  }

  resumeWake(ms) {
    clearTimeout(this.wakeTimer);
    if (!this.wake || this.off) return;
    this.retryAt = performance.now() + ms;
    this.wakeTimer = setTimeout(() => {
      if (this.wake && !this.off && !document.hidden && !this.rec && this.state === 'idle' && !this.needsTap) this.listen({ wakeOnly: true });
    }, ms);
  }

  // JARVIS mode: the JARVIS app, its Dock button or J. Opens the dashboard and listens.
  summon() {
    this.openDashboard();
    this.listenNow();
  }

  // Start listening for a command right now (dashboard mic button, summon).
  listenNow() {
    this.cancelLaunch();
    this.cancelCommand();
    this.utterance = null;
    clearTimeout(this.speakGuard);
    this.ctx.sound.duck(false);
    this.ctx.sound.unlock();
    if (!ttsUnlocked) primeVoice();
    this.items = [];
    this.detail = '';
    this.heard = '';
    this.reply = '';
    this.show();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    if (!this.listen({ wakeOnly: false })) {
      this.reply = SR() ? 'I could not start the microphone. Tap the screen and try again.' : 'Voice input is not available in this browser. Press J and type.';
      this.shownReply = this.reply.length;
      this.redraw();
      const typed = window.prompt && !('ontouchstart' in window) ? window.prompt('Command for JARVIS:') : null;
      if (typed) this.handle(typed);
    }
  }

  // The moment "Hey Jarvis" is heard.
  woke() {
    this.wakeOnly = false;
    this.items = [];
    this.detail = '';
    this.reply = '';
    this.heard = '';
    this.state = 'listening';
    this.show(); // slides the notification in (or lights up the dashboard if it's open)
    this.ctx.sound.blip(880, 0.12, 0.05, 'sine', 1.5);
    if (navigator.vibrate) navigator.vibrate(30);
  }

  listen({ wakeOnly }) {
    this.stopListening();
    let r = null;
    let adopted = null;
    if (wakeOnly) {
      adopted = takePrimed();
      if (adopted) r = adopted.rec;
    } else {
      const p = takePrimed();
      if (p) { try { p.rec.abort(); } catch (_) { /* gone */ } }
    }
    if (!r) r = this.recognizer();
    if (!r) return false;
    this.rec = r;
    this.capturing = !!adopted?.capturing;
    this.wakeOnly = wakeOnly;
    let failed = false;
    let wakeIndex = null;
    let speechEnded = false;
    let commandFinal = false;
    const settleCommand = () => {
      if (!this.heard) { this.armSilence(6500); return; }
      if (commandFinal && (!r.continuous || speechEnded)) {
        this.finishHearing(this.heard);
        return;
      }
      if (speechEnded) {
        // Let the browser finish transcribing before falling back to the interim words.
        this.armSilence(500);
        return;
      }
      const ride = commandFinal && coasterRequest(this.heard.toLowerCase().replace(/[.!?]+$/, ''),
        this.ctx.env.currentId === 'coaster' && this.ctx.immersion.target > 0);
      const quick = commandFinal && (walkRequest(this.heard) || resetRequest(this.heard) || wallpaperRequest(this.heard));
      this.armSilence(ride || quick ? 450 : 1300);
    };
    const audioEvents = adopted?.audioEvents ?? ('onaudiostart' in r);
    const captureStarted = () => {
      if (this.rec !== r) return;
      this.capturing = true;
      clearTimeout(this.startGuard);
      clearTimeout(this.endGuard);
      this.endGuard = null;
    };
    if (!audioEvents) r.onstart = captureStarted;
    r.onaudiostart = captureStarted;
    r.onspeechstart = () => {
      if (this.rec !== r) return;
      captureStarted();
      clearTimeout(this.sceneGuard);
      speechEnded = false;
      commandFinal = false;
      // Briefly lower the music while the wake phrase is being transcribed.
      if (this.wakeOnly) this.voiceUntil = performance.now() + 3000;
      else this.armSilence(4500);
    };
    r.onspeechend = () => {
      if (this.rec !== r) return;
      speechEnded = true;
      if (!this.wakeOnly && this.heard) settleCommand();
    };
    if (!adopted) r.continuous = wakeOnly;
    const startedAt = performance.now();
    let gotResult = false;
    // Recognition can start without audio capture. Allow engines that omit
    // audiostart to confirm capture with sound, speech, or an actual result.
    r.onsoundstart = () => {
      if (this.rec !== r) return;
      captureStarted();
      clearTimeout(this.sceneGuard);
    };
    if (wakeOnly && !this.capturing) {
      this.startGuard = setTimeout(() => {
        if (this.rec !== r || !this.wakeOnly) return;
        this.stopListening();
        this.resumeWake(150);
      }, 4000);
    }
    // A phone can drop audio while switching scenes, without sending end.
    // Let trailing results arrive before retiring this recognizer.
    const expectEnd = (delay) => {
      if (this.rec !== r) return;
      this.capturing = false;
      clearTimeout(this.startGuard);
      clearTimeout(this.endGuard);
      this.endGuard = setTimeout(() => {
        if (this.rec !== r) return;
        r.onend();
        try { r.abort(); } catch (_) { /* already ended */ }
      }, delay);
    };
    r.onaudioend = () => expectEnd(650);

    r.onresult = (e) => {
      if (this.rec !== r) return;
      if (!e.results.length) return;
      if (!this.endGuard) captureStarted();
      clearTimeout(this.sceneGuard);
      const results = Array.from(e.results);
      const words = results.map(result => result[0].transcript.trim());
      const last = results.at(-1);
      // Only the explicit, complete phrase can reset Home without saying the name first.
      if (this.wakeOnly && last.isFinal && normalizeSpeech(words.at(-1)) === 'take me back to normal') {
        this.stopListening();
        this.ctx.resetHome();
        return;
      }
      // Keep using a matching alternative if a later event repeats the wake segment.
      if (wakeOnly) {
        for (let i = words.length - 1; i >= 0; i--) {
          if (!WAKE_ANY.test(words[i])) {
            const alt = Array.from(results[i]).slice(1).find(a => /\bjar[\s-]*vis\b/i.test(a.transcript));
            if (alt) words[i] = alt.transcript.trim();
          }
          if (WAKE_ANY.test(words[i])) { wakeIndex = i; break; }
        }
      }
      const full = words.join(' ').replace(/\s+/g, ' ').trim();
      gotResult = true;
      this.fails = 0;
      this.level = 1;
      const rest = afterWake(full);
      if (this.wakeOnly) {
        if (rest === null) {
          if (last.isFinal && full.length > 240) { this.stopListening(); this.resumeWake(150); }
          return;
        }
        this.woke();
      }
      // Some phones replace the entire interim "Jarvis" with just the command.
      // Never trim that new transcript by the length of the old one.
      this.heard = rest ?? (wakeIndex !== null && wakeIndex < words.length
        ? words.slice(wakeIndex).join(' ').trim() : full);
      commandFinal = last.isFinal;
      this.redraw();
      settleCommand();
    };

    r.onerror = (e) => {
      if (this.rec !== r) return;
      const err = e.error;
      failed = err !== 'no-speech';
      if (err === 'not-allowed' || err === 'service-not-allowed') {
        // iOS: microphone denied, the page needs a tap first, or Siri & Dictation is off.
        this.needsTap = true;
        if (!this.lastMicToast || performance.now() - this.lastMicToast > 15000) {
          this.lastMicToast = performance.now();
          this.ctx.toast(err === 'service-not-allowed'
            ? '🎙 Turn on Dictation: Settings › General › Keyboard › Enable Dictation'
            : '🎙 Tap the screen once to give JARVIS the microphone', 5000);
        }
        if (!this.wakeOnly && this.state === 'listening') {
          this.reply = err === 'service-not-allowed'
            ? 'Speech recognition is off. Turn on Dictation in Settings › General › Keyboard, then tap.'
            : 'Microphone blocked. Allow it for this site, then tap the screen.';
          this.shownReply = this.reply.length;
          this.setState('idle');
          this.redraw();
          this.hideAt = performance.now() + 7000;
        }
      }
      // Some engines report a terminal error without ever sending "end".
      expectEnd(300);
    };

    r.onend = () => {
      if (this.rec !== r) return;
      clearTimeout(this.startGuard);
      clearTimeout(this.endGuard);
      this.endGuard = null;
      this.rec = null;
      clearTimeout(this.silence);
      if (this.state === 'listening') {
        if (this.heard) { this.finishHearing(this.heard); return; }
        // A phone may finalize "Jarvis" and end the session during the pause.
        // Keep the next utterance in command mode, once, without another wake word.
        if (wakeOnly && !failed && !this.needsTap && !this.off && !document.hidden
          && this.listen({ wakeOnly: false })) return;
        this.setState('idle');
        this.hideAt = performance.now() + 2500;
      }
      // iOS ends recognition every so often: keep the wake word alive, backing off on failures.
      if (failed || (!gotResult && performance.now() - startedAt < 1500)) this.fails++;
      else this.fails = 0;
      if (!this.needsTap) this.resumeWake(this.fails ? Math.min(4000, 200 * 2 ** this.fails) : 150);
    };

    if (adopted) {
      // Replay what the primed recognizer collected before we took it over.
      for (const [type, ev] of adopted.events) {
        if (type === 'result') r.onresult(ev);
        else if (type === 'error') r.onerror(ev);
        else if (type === 'end') { r.onend(); return true; }
      }
    } else {
      try { r.start(); } catch (_) {
        clearTimeout(this.startGuard);
        this.rec = null;
        if (wakeOnly) {
          this.fails++;
          this.resumeWake(Math.min(4000, 200 * 2 ** this.fails));
        }
        return false;
      }
    }
    if (!wakeOnly) {
      this.setState('listening');
      this.armSilence(6500);
    }
    return true;
  }

  armSilence(ms) {
    clearTimeout(this.silence);
    this.silence = setTimeout(() => this.finishHearing(this.heard), ms);
  }

  stopListening() {
    clearTimeout(this.silence);
    clearTimeout(this.sceneGuard);
    clearTimeout(this.startGuard);
    clearTimeout(this.endGuard);
    this.endGuard = null;
    const r = this.rec;
    this.rec = null;
    if (r) { try { r.abort(); } catch (_) { /* ended */ } }
  }

  finishHearing(text) {
    clearTimeout(this.silence);
    if (this.state !== 'listening') return;
    this.stopListening();
    text = String(text || '').trim();
    if (!text) {
      this.setState('idle');
      this.hideAt = performance.now() + 2000;
      this.resumeWake(300);
      return;
    }
    this.handle(text);
  }

  setWake(on) {
    this.wake = on;
    this.ctx.settings.jarvisWake = on;
    this.ctx.saveSettings();
    if (on) this.arm(); else { clearTimeout(this.wakeTimer); if (this.wakeOnly) this.stopListening(); }
  }

  // Scenery already has a visual confirmation. Keep the microphone available
  // instead of switching the phone to speaker mode just to say "Right away".
  confirmScene(actions, reply) {
    if (!this.wake || actions?.length !== 1 || actions[0]?.do !== 'environment') return false;
    const id = actions[0].id;
    if (id !== 'passthrough' && !ENV_IDS.includes(id)) return false;
    this.heard = '';
    this.reply = reply || '';
    this.shownReply = this.reply.length;
    this.hideAt = performance.now() + Math.max(1800, this.reply.length * 55);
    this.setState('idle');
    this.resumeWake(100);
    return true;
  }

  // ---- understanding ----
  cancelCommand() {
    const current = this.command;
    if (!current) return;
    this.command = null;
    clearTimeout(current.timer);
    current.controller.abort();
  }

  // One deadline covers model loading, network requests and reading the body.
  // Retire old work even if the underlying operation ignores cancellation.
  async withDeadline(work, ms) {
    this.cancelCommand();
    const controller = new AbortController();
    const command = { controller };
    this.command = command;
    const aborted = new Promise(resolve => controller.signal.addEventListener('abort', resolve, { once: true }));
    command.timer = setTimeout(() => {
      if (this.command !== command) return;
      this.cancelCommand();
      this.speak('That took too long. Please try again.');
    }, ms);
    try {
      await Promise.race([work(controller.signal), aborted]);
    } catch (err) {
      if (!controller.signal.aborted) this.speak(err?.say || 'I couldn’t complete that command. Please try again.');
    } finally {
      if (this.command === command) {
        clearTimeout(command.timer);
        this.command = null;
      }
    }
  }

  handle(text) {
    this.cancelLaunch();
    if (this.utterance) {
      this.utterance = null;
      clearTimeout(this.speakGuard);
      speechSynthesis.cancel();
      this.ctx.sound.duck(false);
    }
    return this.withDeadline(signal => this.dispatch(text, signal), 15000);
  }

  cancelLaunch() {
    clearTimeout(this.launchIntro?.timer);
    this.launchIntro = null;
    this.ctx.launchHud.cancel();
  }

  // Only new, voice-launched experiences get the intro. Keep the entire action
  // list together: some commands open an app and immediately configure it.
  startLaunch(actions) {
    const ctx = this.ctx;
    let id;
    for (const a of actions || []) {
      if (!a) continue;
      const target = a.do === 'open' ? a.app
        : a.do === 'arc' || a.do === 'music' ? a.do
        : a.do === 'youtube' || (a.do === 'pc_open' && /^https?:\/\//.test(a.url)) ? 'desktop'
        : null;
      if (a.do === 'environment' && a.id === 'coaster' &&
          (ctx.env.currentId !== 'coaster' || !ctx.immersion.target)) id = 'coaster';
      if (target && target !== 'jarvis' && ctx.appIds.includes(target) && !ctx.apps[target]?.isOpen) id = target;
      if (id) break;
    }
    if (!id) return false;
    const intro = { actions, spoken: false, ready: false };
    this.launchIntro = intro;
    ctx.launchHud.start(id);
    intro.timer = setTimeout(() => {
      if (this.launchIntro !== intro) return;
      intro.ready = true;
      this.finishLaunch();
    }, 1250);
    // Allow for voice startup on a busy device. Normal launches proceed on speech end.
    this.speak("We're getting started.", null, 4500);
    return true;
  }

  finishLaunch() {
    const intro = this.launchIntro;
    if (!intro?.ready || !intro.spoken) return;
    this.launchIntro = null;
    const ctx = this.ctx;
    try {
      this.hide();
      this.heard = this.reply = '';
      this.shownReply = 0;
      ctx.home.close();
      this.run(intro.actions);
    } catch (_) {
      this.speak('I couldn’t open that experience. Please try again.');
      return;
    } finally {
      ctx.launchHud.finish();
    }
    if (this.state === 'speaking') {
      this.setState('idle');
      this.resumeWake(150);
    }
  }

  async dispatch(text, signal) {
    // Take priority over every foreground app, including ARC. Leave no reply panel over Home.
    if (resetRequest(text.replace(WAKE_ANY, ''))) {
      this.ctx.resetHome();
      return;
    }
    this.heard = text;
    this.reply = '';
    this.setState('thinking');
    this.show();
    let local = this.localIntent(text.toLowerCase());
    // ARC: while it's open, its own phrases ("AR mode", "explode it", "open the faceplate") come
    // first, unless the line is clearly a NeoView command (hand tracking, home, music…).
    const clean = text.toLowerCase().replace(WAKE_ANY, '').replace(/[.!?]+$/, '').trim();
    const namedApp = local?.actions?.some(a => a.do === 'open' && (a.app === 'walk' || local.namedApp));
    const arcFirst = !namedApp && (!local || (local.actions || []).every((a) => a.do === 'open' || (a.do === 'environment' && a.id !== 'coaster')))
      && clean.split(/\s+/).length <= 8 && !/\b(why|how|what|who|when|explain|tell me|and then)\b/.test(clean);
    if (!(local && local.dismiss) && arcFirst && clean) {
      const arc = this.ctx.apps.arc;
      if (arc && arc.isOpen) {
        const said = await arc.command(clean);
        if (signal.aborted) return;
        if (said) { if (this.state === 'thinking') this.speak(said); return; }
      } else if (!local) {
        const intent = await this.arcIntent(clean);
        if (signal.aborted) return;
        if (intent) local = intent;
      }
    }
    if (local) {
      if (local.dismiss) { this.close(); return; }
      if (this.startLaunch(local.actions)) return;
      this.run(local.actions || []);
      if (local.scan || this.confirmScene(local.actions, local.say)) return;
      this.speak(local.say);
      return;
    }
    try {
      const r = await fetch('/jarvis/ask', {
        signal,
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, state: this.snapshot() }),
      });
      const j = await r.json();
      if (!r.ok) { const e = new Error(j.error || r.status); e.say = j.say; throw e; }
      if (signal.aborted || this.state !== 'thinking') return; // dismissed meanwhile
      if (this.startLaunch(j.actions)) return;
      const hasScan = (j.actions || []).some((a) => a && a.do === 'scan');
      this.run(j.actions || []);
      if (this.confirmScene(j.actions, j.say)) return;
      if (!hasScan) this.speak(j.say || 'Done.');
      else if (j.say) this.reply = j.say;
    } catch (err) {
      if (!signal.aborted && this.state === 'thinking') this.speak(err.say || 'I can\'t reach my systems on the PC right now, sir. Is the NeoView server running?');
    }
  }

  // The app you're using right now: games first, then whatever else is open.
  foreground() {
    const order = ['boxing', 'repulsor', 'whiteboard', 'arc', 'cinema', 'desktop', 'planets', 'showroom', 'music', 'widgets', 'environments', 'display'];
    return order.find((k) => this.ctx.apps[k] && this.ctx.apps[k].isOpen) || null;
  }

  snapshot() {
    const ctx = this.ctx;
    const open = Object.entries(ctx.apps).filter(([, a]) => a && a.isOpen).map(([k]) => k).filter((k) => k !== 'jarvis');
    return {
      environment: ctx.immersion.target === 0 ? 'passthrough' : ctx.env.currentId,
      immersion: Math.round(ctx.immersion.target * 100),
      openApps: open,
      foregroundApp: this.foreground(),
      game: (() => { const fg = this.foreground(); const a = fg && this.ctx.apps[fg]; return a && a.voiceState ? a.voiceState() : undefined; })(),
      homeOpen: ctx.home.isOpen,
      handTracking: ctx.handsOn(),
      followMode: ctx.follow(),
      pcScreenConnected: !!(ctx.apps.desktop && ctx.apps.desktop.connected),
    };
  }

  // "Show me the Mark 42", "deep dive into the heart", "everything on Iron Man": ARC models.
  async arcIntent(t) {
    const m = ARC_ASK.exec(t);
    const what = m ? m[1] : /^(?:everything|all) (?:on|about|from) /.test(t) ? t : null;
    if (!what) return null;
    let lib;
    try { lib = await loadArc(); } catch (_) { return null; }
    const coll = /^(everything|all)\b|collection|suits/.test(what) || /^(everything|all) /.test(t) ? lib.resolveCollection(what) : null;
    if (coll) return { say: `Here's everything on ${lib.collectionOf(coll).name}.`, actions: [{ do: 'arc', collection: coll }] };
    if (customModelId(what)) return { say: 'Mark 50 arc reactor, coming up. Pinch it to open it, then pick a layer to customise.', actions: [{ do: 'arc', model: customModelId(what) }] };
    const id = lib.resolveCatalogId(what);
    if (id) { const e = lib.catalogEntry(id); return { say: `${e ? e.name : 'Model'}, coming up.`, actions: [{ do: 'arc', model: id }] }; }
    const c2 = lib.resolveCollection(what);
    if (c2) return { say: `Here's everything on ${lib.collectionOf(c2).name}.`, actions: [{ do: 'arc', collection: c2 }] };
    return null;
  }

  // Instant replies for the everyday commands (no round trip to the PC).
  localIntent(t) {
    t = t.replace(WAKE_ANY, '').replace(/[.!?]+$/, '').trim();
    if (walkRequest(t)) return { say: 'Opening Walk.', actions: [{ do: 'open', app: 'walk' }] };
    const named = /^(open|launch|close|exit|quit|show|take me to|go to|switch to|load) (?:the |my )?(.+?)(?: app)?(?: please)?$/.exec(normalizeSpeech(t));
    if (named && Object.hasOwn(NAMED_APPS, named[2])) {
      const closing = /^(close|exit|quit)$/.test(named[1]);
      return { namedApp: true, say: closing ? 'Closed.' : 'Opening.',
        actions: [{ do: closing ? 'close' : 'open', app: NAMED_APPS[named[2]] }] };
    }
    // Catch even long, polite ride requests before the short-command limit and foreground apps.
    const ride = coasterRequest(t, this.ctx.env.currentId === 'coaster' && this.ctx.immersion.target > 0);
    if (ride) return ride;
    const wallpaper = wallpaperRequest(t);
    if (wallpaper) return wallpaper;
    if (/^(?:open|launch|show(?: me)?|bring up) (?:the |my |a )?(?:white ?board|drawing board|sketch ?pad)$/.test(t)) {
      return { say: 'Whiteboard ready.', actions: [{ do: 'open', app: 'whiteboard' }] };
    }
    if (/^(open|show|turn on|activate|bring up)( the| my)? hud$|^hud on$/.test(t)) return { say: 'HUD online.', actions: [{ do: 'hud', on: true }] };
    if (/^(close|hide|turn off|deactivate)( the| my)? hud$|^hud off$/.test(t)) return { say: 'HUD offline.', actions: [{ do: 'hud', on: false }] };
    if (/^(switch to |use |make it |make the hud )?(the )?(red|blue)( and (blue|red))?( hud)?$|^hud (red|blue)$/.test(t) && /hud|^(switch|use|make)/.test(t)) {
      const style = /red/.test(t) ? 'red' : 'blue';
      return { say: style === 'red' ? 'Red and blue HUD.' : 'Blue HUD.', actions: [{ do: 'hud', on: true, style }] };
    }
    // The app in front of you (a game, ARC, cinema…) gets first say: "close the game", "pause",
    // "switch to real world", "rematch"… go straight to it.
    const fg = this.foreground();
    if (fg) {
      if (/^(close|exit|quit|leave|end|shut)( down)?( the| this| my)?( game| app| match| fight| boxing| repulsor( strike)?| it)?( now| please)?$/.test(t) && !/^(close|shut)( down)?$/.test(t)) {
        return { say: 'Closing it.', actions: [{ do: 'close', app: fg }] };
      }
      const app = this.ctx.apps[fg];
      const say = app && app.voiceMatch ? app.voiceMatch(t) : null;
      if (say) return { say, actions: [{ do: 'app', app: fg, cmd: t }] };
    }
    if (/^(close|dismiss|hide)( yourself| jarvis)?$|^(that'?s all|never ?mind|cancel|go away|goodbye|bye|stop)$/.test(t)) return { dismiss: true };
    // Only short, single commands are handled here; anything compound ("open X and tell me…")
    // or conversational goes to Claude.
    if (t.split(/\s+/).length > 7 || /\b(and|then|also|why|how|which|explain|tell me)\b/.test(t)) {
      if (!/^(scan|analy[sz]e|what (do you see|am i looking at))/.test(t)) return null;
    }
    const on = /\b(on|enable|start|activate)\b/.test(t);
    const off = /\b(off|disable|stop|deactivate)\b/.test(t);
    let m;
    if (/^(scan|analy[sz]e|what (do you see|am i looking at|is (this|that|in front of me)))/.test(t)) return { actions: [{ do: 'scan', question: t }], scan: true };
    if (/recenter|re-center|center (the )?(view|everything)/.test(t)) return { say: 'Recentered.', actions: [{ do: 'recenter' }] };
    if (/^(go )?home$|show (me )?(the )?home|open home/.test(t)) return { say: 'Home.', actions: [{ do: 'home' }] };
    if (/hand(s)? ?tracking|track my hand/.test(t) && (on || off)) return { say: on && !off ? 'Hand tracking online. Pinch to select.' : 'Hand tracking disabled.', actions: [{ do: 'hands', on: on && !off }] };
    if (/follow( me)?( mode)?/.test(t) && (on || off)) return { say: on && !off ? 'Windows will follow you, sir.' : 'Windows will stay where you put them.', actions: [{ do: 'follow', on: on && !off }] };
    if (/always listen|wake word/.test(t) && (on || off)) { this.setWake(on && !off); return { say: on && !off ? 'I\'ll listen for my name.' : 'Understood. Tap when you need me.' }; }
    if ((m = /(?:immersion|immersive)\D*(\d{1,3})/.exec(t))) return { say: `Immersion at ${m[1]} percent.`, actions: [{ do: 'immersion', value: Number(m[1]) }] };
    if ((m = /^(?:search )?youtube (?:for )?(.+)$|^(?:search|look up) (.+) on youtube$|^play (.+) on youtube$/.exec(t))) {
      const q = m[1] || m[2] || m[3];
      return { say: `Searching YouTube for ${q}.`, actions: [{ do: 'youtube', query: q }] };
    }
    if (/\bbox(ing)?\b|^(let'?s |i want to )?fight$|punching game/.test(t) && !/^(close|exit|quit|stop)/.test(t)) return { say: 'Gloves on. Touch gloves to start.', actions: [{ do: 'open', app: 'boxing' }] };
    if (/^(let'?s |i want to )?play( a| the| my)? (game|repulsor( strike)?)$|iron ?man game|^suit up$|^repulsor( strike)?$/.test(t)) return { say: 'Suiting up, sir. Close a fist to fire.', actions: [{ do: 'open', app: 'repulsor' }] };
    if (/^(stop|pause) (the )?music$/.test(t)) return { say: 'Music stopped.', actions: [{ do: 'music_stop' }] };
    if (/^(play )?(some )?music$/.test(t)) return { say: 'Playing something calm.', actions: [{ do: 'music', mood: 'calm' }] };
    if ((m = /^(?:take me to|go to|switch to|show me|open|load)\s+(?:the\s+)?(.+)$/.exec(t))) {
      const what = m[1];
      for (const [id, re] of ENV_NAMES) if (re.test(what)) return { say: id === 'passthrough' ? 'Returning you to the room.' : 'Right away.', actions: [{ do: 'environment', id }] };
      for (const [id, re] of Object.entries(APP_NAMES)) if (re.test(what)) return { say: 'Opening.', actions: [{ do: 'open', app: id }] };
    }
    if ((m = /^close\s+(?:the\s+)?(.+)$/.exec(t))) {
      if (/everything|all/.test(m[1])) return { say: 'All clear.', actions: [{ do: 'close_all' }] };
      for (const [id, re] of Object.entries(APP_NAMES)) if (re.test(m[1])) return { say: 'Closed.', actions: [{ do: 'close', app: id }] };
    }
    if (/^what('s| is) the time|^what time is it/.test(t)) return { say: `It's ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.` };
    if (/^(thanks|thank you)/.test(t)) return { say: 'Always a pleasure, sir.' };
    if (!t) return { say: 'Yes, sir?' };
    return null;
  }

  // ---- doing ----
  run(actions) {
    const ctx = this.ctx;
    const pcInput = (msg) => fetch('/pc/input', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(msg) }).catch(() => {});
    const desktop = () => { ctx.launch('desktop'); return ctx.apps.desktop; };
    for (const a of actions) {
      if (!a || typeof a.do !== 'string') continue;
      try {
        switch (a.do) {
          case 'open': if (ctx.appIds.includes(a.app) && a.app !== 'jarvis') ctx.launch(a.app); break;
          case 'close': if (ctx.apps[a.app]) ctx.apps[a.app].close(); break;
          case 'app': { const app = ctx.apps[a.app]; if (app && app.isOpen && app.voice) app.voice(String(a.cmd || '')); break; }
          case 'close_all': for (const [k, app] of Object.entries(ctx.apps)) if (k !== 'jarvis' && app.isOpen) app.close(); ctx.home.close(); break;
          case 'home': ctx.home.open(); break;
          case 'environment':
            if (a.id === 'passthrough') ctx.immersion.set(0);
            else if (a.id === 'coaster') ctx.enterCoaster();
            else if (ENV_IDS.includes(a.id)) ctx.setEnvironment(a.id);
            break;
          case 'arc': {
            const arc = ctx.apps.arc;
            if (arc && arc.isOpen) {
              if (a.model) arc.showModel(a.model);
              else if (a.collection) arc.showCollection(a.collection);
            } else {
              ctx.arcRequest = a.model ? { model: String(a.model) } : a.collection ? { collection: String(a.collection) } : null;
              ctx.launch('arc');
            }
            if (a.cmd) ctx.apps.arc.command(String(a.cmd));
            break;
          }
          case 'immersion': ctx.immersion.set(clamp(Number(a.value) / 100, 0, 1)); break;
          case 'follow': ctx.setFollow(!!a.on); break;
          case 'hands': ctx.setHands(!!a.on); break;
          case 'recenter': ctx.recenter(); break;
          case 'music': ctx.launch('music'); ctx.apps.music.playMood(['calm', 'cosmic', 'pulse'].includes(a.mood) ? a.mood : 'calm'); break;
          case 'music_stop': if (ctx.apps.music) ctx.apps.music.stop(); break;
          case 'scan': this.scan(a.question); break;
          case 'hud':
            if (a.style === 'red' || a.style === 'blue') { this.dash.setStyle(a.style); ctx.settings.hudStyle = a.style; ctx.saveSettings(); }
            if (a.on === true) this.openDashboard();
            else if (a.on === false) this.dash.hide();
            break;
          case 'task': this.startTask(a.goal, a.label); break;
          case 'timer': this.timer(Number(a.seconds) || 60, String(a.label || 'Timer')); break;
          case 'pc_open': if (/^https?:\/\//.test(a.url)) desktop().openUrl(a.url); break;
          case 'youtube': desktop().openUrl(`https://www.youtube.com/results?search_query=${encodeURIComponent(String(a.query || ''))}`); break;
          case 'pc_key': pcInput({ type: 'key', key: String(a.key) }); break;
          case 'pc_type': pcInput({ type: 'type', text: String(a.text || '') }); break;
          case 'pc_scroll': pcInput({ type: 'scroll', delta: a.dir === 'up' ? 480 : -480 }); break;
          default:
        }
      } catch (err) { console.warn('[jarvis action]', a, err); throw err; }
    }
  }

  timer(sec, label) {
    sec = clamp(Math.round(sec), 1, 6 * 3600);
    const id = setTimeout(() => {
      this.timers = this.timers.filter((x) => x !== id);
      this.ctx.toast(`⏰ ${label}`, 5000);
      if (!this.launchIntro) this.speak(`Sir, your ${label.toLowerCase()} is done.`);
    }, sec * 1000);
    this.timers.push(id);
  }

  // ---- scanning ----
  scan(question) {
    return this.withDeadline(signal => this.performScan(question, signal), 25000);
  }

  async performScan(question, signal) {
    const v = this.video;
    this.items = [];
    this.detail = '';
    this.setState('scanning');
    this.show();
    this.scanT = 0;
    if (!v.videoWidth) { this.setState('thinking'); this.speak('My optical sensors are offline, sir.'); return; }
    const w = 1024;
    const h = Math.round(w * v.videoHeight / v.videoWidth);
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    cv.getContext('2d').drawImage(v, 0, 0, w, h);
    const image = cv.toDataURL('image/jpeg', 0.82);
    // where the head pointed when the picture was taken: labels are pinned in that frame
    const shotQuat = this.ctx.camera.getWorldQuaternion(new THREE.Quaternion());
    this.labels.clear();
    try {
      const r = await fetch('/jarvis/scan', {
        signal,
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image, question: question || 'What do you see?' }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      if (signal.aborted || this.state !== 'scanning') return; // dismissed meanwhile
      this.items = j.items || [];
      this.labels.show(this.items, shotQuat);
      this.redraw();
      this.setState('thinking'); // let speak() switch from here
      this.speak(j.say || 'Scan complete.');
    } catch (_) {
      if (signal.aborted || this.state !== 'scanning') return;
      this.setState('thinking');
      this.speak('The scan failed, sir. I couldn\'t reach the analysis system.');
    }
  }

  // ---- tasks: internet lookups and work on the PC, done by Claude on the PC ----
  async startTask(goal, label) {
    goal = String(goal || '').trim();
    label = String(label || 'Task').trim().slice(0, 40) || 'Task';
    if (!goal) return;
    const t = { id: null, label, status: 'running' };
    this.tasks.push(t);
    this.redraw();
    try {
      const r = await fetch('/jarvis/task', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ goal, label }),
      });
      const j = await r.json();
      if (!r.ok || !j.id) throw new Error(j.error || r.status);
      t.id = j.id;
      this.pollTask(t);
    } catch (_) {
      t.status = 'error';
      this.finishTask(t, { say: 'I couldn\'t start that task, sir. Is the NeoView server running on the PC?', detail: '' });
    }
  }

  pollTask(t) {
    const tick = async () => {
      if (this.off) { t.status = 'error'; return; }
      try {
        const r = await fetch(`/jarvis/task?id=${encodeURIComponent(t.id)}`);
        const j = await r.json();
        if (j.status && j.status !== 'running') { t.status = j.status; this.finishTask(t, j); return; }
      } catch (_) { /* server busy: try again */ }
      t.poll = setTimeout(tick, 2500);
    };
    t.poll = setTimeout(tick, 2500);
  }

  // A task ended: report it now, or as soon as JARVIS isn't busy with something else.
  finishTask(t, res) {
    this.tasks = this.tasks.filter((x) => x !== t);
    this.pending.push({ t, res });
    this.flushPending();
  }

  flushPending() {
    if (this.state !== 'idle' || !this.pending.length || this.off) return;
    const { t, res } = this.pending.shift();
    const ok = t.status === 'done';
    this.items = [];
    this.heard = '';
    this.detail = String(res.detail || '').slice(0, 400);
    this.notice(t.label, 12000, { label: ok ? 'Task Completed' : 'Task Failed', icon: ok ? 'check' : 'close' });
    this.ctx.sound.blip(ok ? 1175 : 330, 0.16, 0.04, 'sine', ok ? 1.3 : 0.8);
    this.speak(String(res.say || (ok ? `${t.label} is done, sir.` : `I couldn't finish ${t.label}, sir.`)));
  }

  // ---- per frame ----
  update(t, dt) {
    // keep the wake word alive even if a restart was missed
    if (t - this.lastCheck > 2) {
      this.lastCheck = t;
      if (this.wake && !this.off && !document.hidden && !this.rec && !this.needsTap && this.state === 'idle' && performance.now() > this.retryAt
        && !('speechSynthesis' in window && speechSynthesis.speaking)) this.listen({ wakeOnly: true });
      // a notice ran out: show what's next
      if (this.lastNotice && !this.activeNotice()) { this.lastNotice = null; this.redraw(); }
      this.lastNotice = this.activeNotice();
    }
    this.level = damp(this.level, 0, 3, dt);
    this.notify.update(t, dt);
    this.dash.update(t, dt);
    this.labels.update(t, dt);

    if (this.shownReply < this.reply.length && t - (this.lastType || 0) > 0.05) {
      this.lastType = t;
      this.shownReply = Math.min(this.reply.length, this.shownReply + Math.max(2, dt * 40 * 3));
      this.redraw();
    }
    if (this.hideAt && performance.now() > this.hideAt && this.state === 'idle' && !this.activeNotice()) {
      this.hideAt = 0;
      this.hide();
      this.reply = '';
      this.detail = '';
      if (this.dash.open) this.dash.draw();
    }
  }
}
