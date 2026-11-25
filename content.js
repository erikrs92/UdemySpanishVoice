(() => {
  if (window.__udemyVozEs) return;
  window.__udemyVozEs = true;

  const SEL = {
    panel: '[data-purpose="transcript-panel"]',
    active: '[data-purpose="transcript-cue-active"]',
    toggle: '[data-purpose="transcript-toggle"]',
  };
  const DEFAULTS = {
    enabled: false,
    voiceURI: '',
    muteOriginal: true,
    pauseWhenBehind: true,
    readAhead: false,
    softPeriods: true,
    collapsed: false,
  };

  const store = chrome.storage.local;
  let settings = { ...DEFAULTS };

  let queue = [];
  let current = null;
  let lastSentence = null;
  let currentLag = 0;
  let cueTrack = null;
  let speakerCps = 0;
  let activeVoice = null;
  let lastRate = 1;
  const voiceCps = new Map();
  const DEFAULT_VOICE_CPS = 15;
  const MIN_RATE = 0.6;
  const MAX_RATE = 2.5;
  let pausedByUs = false;
  let ourResume = false;
  let mutedVideo = null;
  let weMuted = false;
  let openAttemptFor = null;

  const synth = window.speechSynthesis;
  const getVideo = () => document.querySelector('video');
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

  function save(patch) {
    Object.assign(settings, patch);
    store.set(patch);
  }

  function spanishVoices() {
    return synth.getVoices().filter((v) => v.lang.toLowerCase().startsWith('es'));
  }

  function pickVoice() {
    const voices = spanishVoices();
    return (
      voices.find((v) => v.voiceURI === settings.voiceURI) ||
      voices.find((v) => /natural|online/i.test(v.name) && /es-(es|mx)/i.test(v.lang)) ||
      voices.find((v) => /natural|online/i.test(v.name)) ||
      voices[0] ||
      null
    );
  }

  function currentRate() {
    const v = getVideo();
    const videoRate = v ? v.playbackRate : 1;
    // Si ya conocemos el ritmo del orador, la voz se ajusta para decir lo mismo en el mismo tiempo.
    let rate = speakerCps ? (speakerCps * videoRate) / voiceCpsFor(activeVoice) : videoRate;
    rate *= 1 + Math.min(0.2, currentLag * 0.03);
    lastRate = Math.min(MAX_RATE, Math.max(MIN_RATE, rate));
    return lastRate;
  }

  const voiceCpsFor = (voice) => voiceCps.get(voice ? voice.voiceURI : '') || DEFAULT_VOICE_CPS;

  // Mide el ritmo del orador (caracteres por segundo de video) con el tiempo entre bloques consecutivos.
  function trackCue(idx, p) {
    const v = getVideo();
    if (!v || v.paused) return;
    if (cueTrack && cueTrack.idx === idx) return;
    const prev = cueTrack;
    if (prev && prev.exact && idx === prev.idx + 1) {
      const dt = v.currentTime - prev.time;
      if (dt > 0.5 && dt < 20) {
        const cps = (p.cueEnd[prev.idx] - p.cueStart[prev.idx]) / dt;
        speakerCps = speakerCps ? 0.7 * speakerCps + 0.3 * cps : cps;
      }
    }
    cueTrack = { idx, time: v.currentTime, exact: !!prev && idx === prev.idx + 1 };
  }

  // Une los bloques de la transcripción y los separa en oraciones completas para que la voz fluya.
  const SENTENCE_RE = /[^.?!…]*(?:[.?!…]["”»)]*)+\s*|[^.?!…]+$/g;
  const MAX_CHUNK = 320;
  const LOOKAHEAD_CHARS = 200;
  const LAG_PAUSE_MS = 2500;
  let plan = { key: '' };

  function buildPlan() {
    const cues = [...document.querySelectorAll(`[data-purpose="transcript-cue"], ${SEL.active}`)];
    const texts = cues.map((c) => clean(c.textContent));
    const key = cues.length + '|' + texts[0] + '|' + texts[texts.length - 1];
    if (key === plan.key) {
      plan.cues = cues;
      return plan;
    }
    speakerCps = 0;
    cueTrack = null;
    const cueStart = [];
    const cueEnd = [];
    let full = '';
    texts.forEach((t, i) => {
      cueStart[i] = full.length;
      full += t;
      cueEnd[i] = full.length;
      full += ' ';
    });
    const sentences = [];
    for (const m of full.matchAll(SENTENCE_RE)) {
      sentences.push({ start: m.index, end: m.index + m[0].length, text: clean(m[0]) });
    }
    plan = { key, cues, full, cueStart, cueEnd, sentences };
    return plan;
  }

  const sentenceAt = (sentences, pos) => {
    const i = sentences.findIndex((s) => pos < s.end);
    return i < 0 ? sentences.length - 1 : i;
  };

  function splitLong(text) {
    const parts = [];
    while (text.length > MAX_CHUNK) {
      let cut = Math.max(text.lastIndexOf(', ', MAX_CHUNK), text.lastIndexOf('; ', MAX_CHUNK));
      if (cut < 60) cut = text.lastIndexOf(' ', MAX_CHUNK);
      if (cut < 1) cut = MAX_CHUNK;
      parts.push(text.slice(0, cut + 1).trim());
      text = text.slice(cut + 1).trim();
    }
    if (text) parts.push(text);
    return parts;
  }

  function speakNext() {
    if (current || !queue.length || !settings.enabled) return;
    const item = queue.shift();
    if (item.first) currentLag = (performance.now() - item.t) / 1000;
    const u = new SpeechSynthesisUtterance(item.text);
    const voice = pickVoice();
    activeVoice = voice;
    u.lang = voice ? voice.lang : 'es-ES';
    if (voice) u.voice = voice;
    u.rate = currentRate();
    let startedAt = 0;
    u.onstart = () => (startedAt = performance.now());
    const done = (e) => {
      if (current !== u) return;
      current = null;
      if (e.type === 'end' && startedAt && item.text.length >= 40) {
        // Velocidad real de esta voz a ritmo 1×, para calcular qué ritmo pedirle.
        const measured = item.text.length / ((performance.now() - startedAt) / 1000) / u.rate;
        if (measured > 5 && measured < 40) {
          const key = voice ? voice.voiceURI : '';
          const old = voiceCps.get(key);
          voiceCps.set(key, old ? 0.7 * old + 0.3 * measured : measured);
        }
      }
      if (e.type === 'error' && e.error === 'not-allowed') {
        setStatus('El navegador bloqueó la voz: haz clic en la página y vuelve a darle play.');
      }
      speakNext();
      resumeIfCaughtUp();
    };
    u.onend = done;
    u.onerror = done;
    current = u;
    synth.speak(u);
  }

  function resumeIfCaughtUp() {
    if (!pausedByUs || queue.length) return;
    const v = getVideo();
    pausedByUs = false;
    if (v && v.paused) {
      ourResume = true;
      v.play().catch(() => (ourResume = false));
    }
  }

  function cancelAll() {
    queue = [];
    current = null;
    cueTrack = null;
    synth.cancel();
  }

  function applyMute() {
    const v = getVideo();
    if (!v || v === mutedVideo) return;
    mutedVideo = v;
    if (settings.muteOriginal && !v.muted) {
      v.muted = true;
      weMuted = true;
    }
  }

  function restoreMute() {
    const v = getVideo();
    if (v && weMuted) v.muted = false;
    weMuted = false;
    mutedVideo = null;
  }

  function ensureTranscriptOpen() {
    if (document.querySelector(SEL.panel) || openAttemptFor === location.pathname) return;
    const btn = document.querySelector(SEL.toggle);
    if (btn) {
      openAttemptFor = location.pathname;
      btn.click();
    }
  }

  function tick() {
    if (!settings.enabled) return;
    ensureTranscriptOpen();
    applyMute();
    handleLag();

    const el = document.querySelector(SEL.active);
    if (!el) return;
    const { cues, full, cueStart, cueEnd, sentences } = buildPlan();
    const idx = cues.indexOf(el);
    if (idx < 0 || !sentences.length) return;
    trackCue(idx, plan);

    const v = getVideo();
    if (v && v.paused && !pausedByUs) return;

    // Se encolan las oraciones que empiezan en este bloque (una oración puede cruzar varios bloques).
    // Se agrupan varias oraciones en una sola lectura: cada lectura nueva añade un retraso de arranque.
    const cueLast = sentenceAt(sentences, cueEnd[idx] - 1);
    if (lastSentence !== null && cueLast <= lastSentence) return;
    const first = lastSentence === null ? sentenceAt(sentences, cueStart[idx]) : lastSentence + 1;
    const parts = [];
    let end = first;
    for (let s = first; s < sentences.length; s++) {
      // Tras un salto se lee la oración desde el inicio del bloque actual.
      parts.push(
        lastSentence === null && s === first ? clean(full.slice(cueStart[idx], sentences[s].end)) : sentences[s].text
      );
      end = s;
      if (s >= cueLast && (!settings.readAhead || parts.join(' ').length >= LOOKAHEAD_CHARS)) break;
    }
    let text = parts.join(' ');
    if (settings.softPeriods) text = text.replace(/\.\s+(?=\S)/g, ', ');
    const t = performance.now();
    splitLong(text).forEach((part, i) => queue.push({ text: part, t, first: i === 0 }));
    lastSentence = end;
    speakNext();
  }

  // Atraso = tiempo que una oración lleva esperando turno; así una oración larga no cuenta como atraso.
  function handleLag() {
    const v = getVideo();
    if (settings.pauseWhenBehind) {
      const late = queue.some((i) => i.first && performance.now() - i.t > LAG_PAUSE_MS);
      if (late && v && !v.paused && !pausedByUs) {
        pausedByUs = true;
        v.pause();
      }
    } else {
      while (queue.filter((i) => i.first).length > 2) {
        queue.shift();
        while (queue.length && !queue[0].first) queue.shift();
      }
    }
  }

  function enable() {
    save({ enabled: true });
    openAttemptFor = null;
    lastSentence = null;
    applyMute();
    if (!spanishVoices().length) setStatus('No hay voces en español instaladas en el sistema.');
    else setStatus('Activo');
  }

  function disable() {
    save({ enabled: false });
    cancelAll();
    lastSentence = null;
    restoreMute();
    resumeIfCaughtUp();
    setStatus('Desactivado');
  }

  document.addEventListener(
    'pause',
    (e) => {
      if (e.target.tagName !== 'VIDEO' || !settings.enabled || pausedByUs) return;
      cancelAll();
      lastSentence = null;
    },
    true
  );
  document.addEventListener(
    'play',
    (e) => {
      if (e.target.tagName !== 'VIDEO') return;
      if (ourResume) ourResume = false;
      else pausedByUs = false;
    },
    true
  );
  document.addEventListener(
    'seeking',
    (e) => {
      if (e.target.tagName !== 'VIDEO' || !settings.enabled) return;
      cancelAll();
      lastSentence = null;
      if (pausedByUs) {
        pausedByUs = false;
        ourResume = true;
        e.target.play().catch(() => (ourResume = false));
      }
    },
    true
  );
  document.addEventListener(
    'ratechange',
    (e) => {
      if (e.target.tagName === 'VIDEO') updateRateLabel();
    },
    true
  );

  // --- Panel flotante ---
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:2147483647;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      * { box-sizing: border-box; font-family: system-ui, sans-serif; }
      .card { background:#1c1d1f; color:#fff; border-radius:8px; padding:10px 12px; width:260px;
              box-shadow:0 4px 16px rgba(0,0,0,.4); font-size:13px; }
      .head { display:flex; justify-content:space-between; align-items:center; font-weight:700; }
      button { cursor:pointer; border:0; border-radius:6px; padding:4px 10px; font-weight:700; }
      #power { background:#6c757d; color:#fff; }
      #power.on { background:#5624d0; }
      #min { background:transparent; color:#fff; font-size:16px; padding:0 4px; }
      .row { margin-top:8px; display:flex; flex-direction:column; gap:3px; }
      .check { flex-direction:row; align-items:center; gap:6px; }
      select, input[type=range] { width:100%; }
      select { background:#2d2f31; color:#fff; border:1px solid #555; border-radius:4px; padding:3px; }
      #status { margin-top:8px; color:#b9b9c3; font-size:12px; min-height:15px; }
      .hidden { display:none; }
    </style>
    <div class="card" id="card">
      <div class="head">
        <span>🔊 Voz en español</span>
        <span><button id="power">Activar</button> <button id="min" title="Minimizar">–</button></span>
      </div>
      <div id="body">
        <div class="row"><label>Voz</label><select id="voice"></select></div>
        <div class="row">
          <label>Velocidad del video: <b id="videoLabel"></b> · voz (automática): <b id="voiceLabel"></b></label>
        </div>
        <label class="row check"><input id="mute" type="checkbox"> Silenciar audio original</label>
        <label class="row check"><input id="behind" type="checkbox"> Pausar el video si la voz se atrasa</label>
        <label class="row check"><input id="ahead" type="checkbox"> Leer por adelantado (más fluido, pero se desfasa)</label>
        <label class="row check"><input id="soft" type="checkbox"> Pausas cortas en los puntos</label>
      </div>
      <div id="status"></div>
    </div>`;
  document.documentElement.appendChild(host);

  const $ = (id) => root.getElementById(id);
  function setStatus(t) {
    $('status').textContent = t;
  }
  function updateRateLabel() {
    const v = getVideo();
    $('videoLabel').textContent = (v ? v.playbackRate : 1) + '×';
    $('voiceLabel').textContent = lastRate.toFixed(2) + '×';
  }
  function renderPower() {
    $('power').textContent = settings.enabled ? 'Desactivar' : 'Activar';
    $('power').classList.toggle('on', settings.enabled);
  }
  function renderCollapsed() {
    $('body').classList.toggle('hidden', settings.collapsed);
    $('min').textContent = settings.collapsed ? '+' : '–';
  }
  function fillVoices() {
    const voices = spanishVoices();
    const selected = (pickVoice() || {}).voiceURI;
    $('voice').innerHTML = voices
      .map((v) => `<option value="${v.voiceURI}">${v.name} (${v.lang})</option>`)
      .join('');
    if (selected) $('voice').value = selected;
  }

  $('power').onclick = () => {
    if (settings.enabled) disable();
    else enable();
    renderPower();
  };
  $('min').onclick = () => {
    save({ collapsed: !settings.collapsed });
    renderCollapsed();
  };
  $('voice').onchange = (e) => save({ voiceURI: e.target.value });
  $('mute').onchange = (e) => {
    save({ muteOriginal: e.target.checked });
    const v = getVideo();
    if (v && settings.enabled) {
      v.muted = e.target.checked;
      weMuted = e.target.checked;
    }
  };
  $('behind').onchange = (e) => save({ pauseWhenBehind: e.target.checked });
  $('ahead').onchange = (e) => save({ readAhead: e.target.checked });
  $('soft').onchange = (e) => save({ softPeriods: e.target.checked });
  synth.onvoiceschanged = fillVoices;

  store.get(DEFAULTS, (saved) => {
    settings = { ...DEFAULTS, ...saved };
    $('mute').checked = settings.muteOriginal;
    $('behind').checked = settings.pauseWhenBehind;
    $('ahead').checked = settings.readAhead;
    $('soft').checked = settings.softPeriods;
    renderCollapsed();
    updateRateLabel();
    fillVoices();
    if (settings.enabled) enable();
    renderPower();
  });

  setInterval(tick, 200);
  setInterval(updateRateLabel, 1000);
  window.addEventListener('beforeunload', () => synth.cancel());
})();
