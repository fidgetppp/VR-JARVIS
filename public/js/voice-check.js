export function setupVoiceCheck(enter, status, start) {
  const listen = document.getElementById('listenCheck');
  const replay = document.getElementById('replayCheck');
  const heard = document.getElementById('heardCheck');
  const reply = document.getElementById('replyCheck');
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const synth = window.speechSynthesis;
  let attempt = 0, timer, answer = '', ready = false;

  function controls(busy, passed = false) {
    ready = passed;
    enter.hidden = enter.disabled = !passed;
    listen.disabled = busy;
    replay.hidden = !answer || busy;
  }
  function reset() {
    ++attempt;
    clearTimeout(timer);
    heard.textContent = reply.textContent = answer = '';
    listen.textContent = 'Test microphone';
    controls(false);
    status('Keep your phone out of the headset for this check.');
  }
  function play() {
    const id = ++attempt;
    controls(true);
    status('Playing JARVIS’s reply…');
    function finish(ok) {
      if (id !== attempt) return;
      ++attempt;
      clearTimeout(timer);
      controls(false, ok);
      status(ok ? 'If you heard the reply, tap Start VR and allow camera and motion access.'
        : 'Audio didn’t play. Check your volume and tap Play reply again.', !ok);
    }
    try {
      synth.cancel();
      const speech = new SpeechSynthesisUtterance(answer);
      speech.lang = 'en-US';
      speech.onend = () => finish(true);
      speech.onerror = () => finish(false);
      timer = setTimeout(() => { finish(false); synth.cancel(); }, 25000);
      synth.speak(speech);
    } catch { finish(false); }
  }
  async function ask(words) {
    const id = ++attempt;
    heard.textContent = 'You: ' + words;
    status('Waiting for JARVIS…');
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch('/jarvis/ask', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: words, voiceCheck: true }), signal: controller.signal,
      });
      const data = await response.json();
      if (id !== attempt) return;
      clearTimeout(timer);
      if (!response.ok || !data.say?.trim()) {
        controls(false);
        status(data.say || 'No reply. Check the server and try again.', true);
        return;
      }
      answer = data.say.trim();
      reply.textContent = 'JARVIS: ' + answer;
      play();
    } catch {
      if (id !== attempt) return;
      clearTimeout(timer);
      controls(false);
      status('JARVIS didn’t respond. Check the PC server and internet connection, then retry.', true);
    }
  }
  listen.onclick = () => {
    reset();
    listen.textContent = 'Try again';
    if (!window.isSecureContext || !Recognition || !synth || !window.SpeechSynthesisUtterance) {
      status('Voice input and playback require HTTPS and a supported browser. Try Safari on iPhone or Chrome on Android.', true);
      return;
    }
    const id = attempt;
    controls(true);
    status('Allow microphone access…');
    let rec;
    function fail(message) {
      if (id !== attempt) return;
      ++attempt;
      clearTimeout(timer);
      rec?.abort();
      controls(false);
      status(message, true);
    }
    try {
      rec = new Recognition();
      rec.lang = 'en-US';
      rec.onstart = () => { if (id === attempt) status('Listening… Speak now.'); };
      rec.onresult = event => {
        if (id !== attempt) return;
        const words = event.results[0]?.[0]?.transcript.trim();
        if (!words) return fail('No words detected. Try speaking again.');
        clearTimeout(timer);
        ask(words);
        rec.stop();
      };
      rec.onerror = e => fail({
        'not-allowed': 'Allow microphone and speech access in browser settings, then retry.',
        'audio-capture': 'Microphone unavailable. Check your input device.',
        network: 'Speech recognition needs a network connection. Try again.',
      }[e.error] || 'Couldn’t hear you. Tap Try again and speak clearly.');
      rec.onend = () => fail('No speech detected. Please try again.');
      timer = setTimeout(() => fail('Listening timed out. Tap Try again.'), 20000);
      rec.start();
    } catch { fail('Couldn’t start speech recognition. Check microphone permissions and retry.'); }
  };
  replay.onclick = play;
  enter.onclick = async () => {
    if (!ready || enter.disabled) return;
    listen.disabled = replay.disabled = true;
    try { await start(); } finally { listen.disabled = replay.disabled = false; }
  };
  return reset;
}
