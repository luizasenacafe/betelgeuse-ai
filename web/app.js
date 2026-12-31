'use strict';
// Betelgeuse web client. No external fonts or analytics. Access keys and
// conversations stay in tab memory; the persona gallery and language preference are saved in
// this browser (localStorage).
const { t, serverMessage } = i18n;
const $ = id => document.getElementById(id);

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */
let mode = 'remote';      // mode being configured in the settings dialog
let active = null;        // confirmed connection: {base, token, mode, model, models, maxTokens, canCancel}
let tested = null;        // last successful connection test
let turns = [];           // conversation: [{role, content, by?}]
let pending = null;       // user message shown while waiting for the answer
let busy = false;
let controller = null;
let currentJob = null;    // id of the running remote job, for real cancellation
const drafts = {
  local: { server: 'http://127.0.0.1:1234/v1', token: '' },
  remote: { server: '', token: '' },
};
const TOKENS_MIN = 256, TOKENS_MAX = 8192, LEGACY_SERVER_TOKENS = 2048;

let dynamicNotice = null;
function notice(text, error = false) {
  dynamicNotice = typeof text === 'function' ? text : null;
  $('notice').textContent = dynamicNotice ? dynamicNotice() : text;
  $('notice').classList.toggle('error', error);
}
function modal(id) { if (!$(id).open) $(id).showModal(); }
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

document.querySelectorAll('dialog .close').forEach(b => b.onclick = () => b.closest('dialog').close());
document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', e => {
  if (e.target !== d) return;
  const r = d.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
}));

/* ------------------------------------------------------------------ */
/* Personas ("Minhas IAs")                                             */
/* ------------------------------------------------------------------ */
const STORE_KEY = 'betelgeuse.personas.v1';
const AVATARS = ['✦', '🌙', '🔥', '📚', '🧪', '🎨', '💼', '🧭', '🌱', '🤖', '🐱', '🎮'];
function startersFor(language) {
  const t = source => i18n.t(source, language);
  const HONESTY = t("Be honest about your limits. Only claim access to tools, files or the internet when they are available.");
  return [
    { id: 'betelgeuse', name: 'Betelgeuse', avatar: '✦', temperature: 0.7, maxTokens: 1200, model: '',
      instructions: t("Give clear, useful answers in English. ") + HONESTY },
    { id: 'professora', name: t("Patient teacher"), avatar: '📚', temperature: 0.5, maxTokens: 1600, model: '',
      instructions: t("You are a patient teacher. Explain one step at a time with everyday examples and check for understanding before you move on. Respond in English. ") + HONESTY },
    { id: 'revisora', name: t("Writing coach"), avatar: '🎨', temperature: 0.3, maxTokens: 1600, model: '',
      instructions: t("Review English writing for clarity, grammar and tone. Explain your suggestions and finish with a revised draft that preserves the writer’s voice. ") + HONESTY },
    { id: 'ideias', name: t("Brainstorming partner"), avatar: '🔥', temperature: 1.0, maxTokens: 1200, model: '',
      instructions: t("You are a creative partner. Ask short questions, offer surprising alternatives and turn the best idea into practical next steps. Respond in English. ") + HONESTY },
  ];
}
const MAX_PERSONAS = 60;

function cleanPersona(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 40) : '';
  const instructions = typeof raw.instructions === 'string' ? raw.instructions.trim().slice(0, 3000) : '';
  if (!name || !instructions) return null;
  const temperature = Number(raw.temperature), maxTokens = Number(raw.maxTokens);
  return {
    id: typeof raw.id === 'string' && /^[\w-]{1,40}$/.test(raw.id) ? raw.id : newId(),
    name, instructions,
    avatar: typeof raw.avatar === 'string' && raw.avatar.length <= 8 && raw.avatar.trim() ? raw.avatar.trim() : '✦',
    temperature: Number.isFinite(temperature) ? clamp(Math.round(temperature * 10) / 10, 0, 1.5) : 0.7,
    maxTokens: Number.isFinite(maxTokens) ? clamp(Math.round(maxTokens), TOKENS_MIN, TOKENS_MAX) : 1200,
    model: typeof raw.model === 'string' ? raw.model.slice(0, 300) : '',
  };
}
function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return 'ia-' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

let personas = startersFor(i18n.language);
let personaId = 'betelgeuse';
let storageWorks = true;
try {
  const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
  if (saved && Array.isArray(saved.personas)) {
    const list = saved.personas.map(cleanPersona).filter(Boolean).slice(0, MAX_PERSONAS);
    if (list.length) { personas = list; personaId = list.some(p => p.id === saved.active) ? saved.active : list[0].id; }
  }
} catch { storageWorks = false; }
// Preserve edits, imports, deletions, avatars and tuning when changing language.
function localizeDefaults() {
  const defaults = startersFor(i18n.language);
  const previous = startersFor(i18n.language === 'en' ? 'pt-BR' : 'en');
  for (const p of personas) {
    const index = previous.findIndex(old => old.id === p.id &&
      old.name === p.name && old.instructions === p.instructions);
    if (index < 0) continue;
    p.name = defaults[index].name;
    p.instructions = defaults[index].instructions;
  }
}
localizeDefaults();

function savePersonas() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify({ personas, active: personaId })); storageWorks = true; }
  catch { storageWorks = false; }
}
const persona = () => personas.find(p => p.id === personaId) || personas[0];

// Per-conversation overrides of the persona's defaults.
let tuning = { temperature: persona().temperature, maxTokens: persona().maxTokens };
const tokenLimit = () => active ? active.maxTokens : TOKENS_MAX;
function effectiveModel() {
  if (!active) return '';
  const preferred = persona().model;
  return preferred && active.models.includes(preferred) ? preferred : active.model;
}

function selectPersona(id, { announce = true } = {}) {
  if (busy) { notice(t("Wait for the reply or stop generation before switching assistants.")); return false; }
  if (!personas.some(p => p.id === id)) return false;
  personaId = id;
  tuning = { temperature: persona().temperature, maxTokens: persona().maxTokens };
  savePersonas(); renderPersonaUi();
  if (announce) notice(() => persona().name + (turns.length
    ? t(" will take over from the next message.") : t(" is ready to chat.")));
  return true;
}

function avatarNode(p, className = 'avatar') {
  const span = document.createElement('span');
  span.className = className; span.textContent = p.avatar; span.setAttribute('aria-hidden', 'true');
  return span;
}

function renderPersonaUi() {
  const current = persona();
  $('persona-chip-avatar').textContent = current.avatar;
  $('persona-chip-name').textContent = current.name;
  $('persona-count').textContent = String(personas.length);
  $('model-label').textContent = active ? effectiveModel() : t("Connect a model");
  $('prompt').placeholder = t("Chat with ") + current.name + '…';

  // Quick picker on the welcome screen.
  const strip = $('persona-strip'); strip.replaceChildren();
  for (const p of personas) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'persona-pill' + (p.id === personaId ? ' selected' : '');
    b.setAttribute('aria-pressed', String(p.id === personaId));
    const name = document.createElement('span'); name.textContent = p.name;
    b.append(avatarNode(p), name);
    b.onclick = () => selectPersona(p.id);
    strip.append(b);
  }
  const create = document.createElement('button');
  create.type = 'button'; create.className = 'persona-pill create'; create.textContent = t("＋ New assistant");
  create.onclick = () => { openGallery(); editPersona(null); };
  strip.append(create);

  // Gallery cards.
  const grid = $('persona-grid'); grid.replaceChildren();
  for (const p of personas) {
    const card = document.createElement('article');
    card.className = 'persona-card' + (p.id === personaId ? ' selected' : '');
    const head = document.createElement('div'); head.className = 'persona-card-head';
    const title = document.createElement('h3'); title.textContent = p.name;
    head.append(avatarNode(p, 'avatar large'), title);
    if (p.id === personaId) { const tag = document.createElement('span'); tag.className = 'in-use'; tag.textContent = t("IN USE"); head.append(tag); }
    const text = document.createElement('p'); text.textContent = p.instructions;
    const meta = document.createElement('p'); meta.className = 'persona-meta';
    meta.textContent = t("Creativity ") + p.temperature.toFixed(1) + t("  · up to ") + p.maxTokens + ' tokens' + (p.model ? ' · ' + p.model : '');
    const actions = document.createElement('div'); actions.className = 'persona-actions';
    const action = (label, handler, className = 'text-button') => {
      const b = document.createElement('button'); b.type = 'button'; b.className = className; b.textContent = label; b.onclick = () => handler(b); actions.append(b);
    };
    action(p.id === personaId ? t("Chat ↗") : t("Use this assistant ↗"), () => { if (selectPersona(p.id)) { $('personas').close(); $('prompt').focus(); } }, 'secondary');
    action(t("Edit"), () => editPersona(p.id));
    action(t("Duplicate"), () => {
      if (personas.length >= MAX_PERSONAS) return personaStatus(t("Limit of ") + MAX_PERSONAS + t(" assistants reached."));
      personas.push({ ...p, id: newId(), name: (p.name + t(" (copy)")).slice(0, 40) });
      savePersonas(); renderPersonaUi(); personaStatus(t("Copy created."));
    });
    if (personas.length > 1) action(t("Delete"), button => {
      if (button.dataset.armed !== '1') { button.dataset.armed = '1'; button.textContent = t("Confirm deletion"); button.classList.add('danger'); return; }
      if (busy && p.id === personaId) return personaStatus(t("Wait for the reply before deleting the current assistant."));
      personas = personas.filter(x => x.id !== p.id);
      if (personaId === p.id) { personaId = personas[0].id; tuning = { temperature: persona().temperature, maxTokens: persona().maxTokens }; }
      savePersonas(); renderPersonaUi(); personaStatus(t("Assistant deleted."));
    });
    card.append(head, text, meta, actions);
    grid.append(card);
  }
}
function personaStatus(text) { $('persona-status').textContent = text; }

function openGallery() {
  showPersonaList();
  personaStatus(storageWorks ? '' : t("Storage is blocked. Your assistants will be lost when this tab closes. Export them to keep a copy."));
  modal('personas');
}
function showPersonaList() {
  $('persona-form').hidden = true; $('persona-list-view').hidden = false;
  $('personas-title').textContent = t("A personality for every chat.");
}

let editingId = null, editingAvatar = '✦';
function editPersona(id) {
  const base = id ? personas.find(p => p.id === id) : { name: '', avatar: '🌙', instructions: '', temperature: 0.7, maxTokens: 1200, model: '' };
  if (!base) return;
  if (!id && personas.length >= MAX_PERSONAS) return personaStatus(t("Limit of ") + MAX_PERSONAS + t(" assistants reached."));
  editingId = id; editingAvatar = base.avatar;
  $('persona-name').value = base.name;
  $('persona-instructions').value = base.instructions;
  $('persona-temperature').value = base.temperature;
  $('persona-tokens').value = base.maxTokens;
  const options = [new Option(t("Use the current connection’s model"), '')];
  const available = active ? active.models : [];
  for (const m of available) options.push(new Option(m, m));
  if (base.model && !available.includes(base.model)) options.push(new Option(base.model + t(" (unavailable on this connection)"), base.model));
  $('persona-model').replaceChildren(...options); $('persona-model').value = base.model;
  const picker = $('persona-avatars'); picker.replaceChildren();
  const mark = () => picker.querySelectorAll('button').forEach(x => { const on = x.textContent === editingAvatar; x.classList.toggle('selected', on); x.setAttribute('aria-checked', String(on)); });
  for (const symbol of AVATARS.includes(base.avatar) ? AVATARS : [base.avatar, ...AVATARS]) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = symbol; b.setAttribute('role', 'radio');
    b.onclick = () => { editingAvatar = symbol; mark(); };
    picker.append(b);
  }
  mark();
  syncRanges();
  $('personas-title').textContent = id ? t("Edit ") + base.name : t("New assistant");
  $('persona-list-view').hidden = true; $('persona-form').hidden = false;
  $('persona-name').focus();
}
function syncRanges() {
  $('persona-temperature-value').textContent = Number($('persona-temperature').value).toFixed(1);
  $('persona-tokens-value').textContent = $('persona-tokens').value + ' tokens';
  $('persona-chars').textContent = $('persona-instructions').value.length + ' / 3000';
  $('tuning-temperature-value').textContent = Number($('tuning-temperature').value).toFixed(1);
  $('tuning-tokens-value').textContent = $('tuning-tokens').value + ' tokens';
}
['persona-temperature', 'persona-tokens', 'persona-instructions'].forEach(id => $(id).addEventListener('input', syncRanges));
$('persona-cancel').onclick = showPersonaList;
$('persona-form').onsubmit = e => {
  e.preventDefault();
  const saved = cleanPersona({
    id: editingId || newId(), name: $('persona-name').value, avatar: editingAvatar,
    instructions: $('persona-instructions').value, temperature: $('persona-temperature').value,
    maxTokens: $('persona-tokens').value, model: $('persona-model').value,
  });
  if (!saved) return;
  if (editingId) personas = personas.map(p => p.id === editingId ? saved : p); else personas.push(saved);
  if (saved.id === personaId) tuning = { temperature: saved.temperature, maxTokens: saved.maxTokens };
  savePersonas(); renderPersonaUi(); showPersonaList();
  personaStatus(storageWorks ? saved.name + t(" was saved in this browser.") : saved.name + t(" was saved in this tab only (storage blocked)."));
};
$('persona-new').onclick = () => editPersona(null);
$('persona-export').onclick = () => {
  const data = JSON.stringify({ format: 'betelgeuse-personas', version: 1, personas }, null, 2);
  const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'betelgeuse-ias.json';
  document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  personaStatus(t("Saved betelgeuse-ias.json. Share this file to let others use the same assistants."));
};
$('persona-import').onclick = () => $('persona-file').click();
$('persona-file').onchange = async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try {
    if (file.size > 1_000_000) throw new Error(t("File too large."));
    const data = JSON.parse(await file.text());
    const list = (Array.isArray(data) ? data : data.personas || []).map(cleanPersona).filter(Boolean);
    if (!list.length) throw new Error(t("No valid assistants found in this file."));
    let added = 0;
    for (const item of list) {
      if (personas.length >= MAX_PERSONAS) break;
      if (personas.some(p => p.id === item.id)) item.id = newId();
      personas.push(item); added++;
    }
    savePersonas(); renderPersonaUi();
    personaStatus(added + (added === 1 ? t(" assistant imported.") : t(" assistants imported.")));
  } catch (err) {
    personaStatus(err instanceof SyntaxError ? t("Invalid JSON file.") : err.message);
  }
};
['personas-nav', 'persona-chip'].forEach(id => $(id).onclick = openGallery);

/* ------------------------------------------------------------------ */
/* Response tuning for the current conversation                        */
/* ------------------------------------------------------------------ */
$('tuning-open').onclick = () => {
  $('tuning-tokens').max = tokenLimit();
  $('tuning-temperature').value = tuning.temperature;
  $('tuning-tokens').value = Math.min(tuning.maxTokens, tokenLimit());
  $('tuning-note').textContent = t("Reasoning models spend some of this budget thinking. Increase it if the response is empty or cut short.")
    + (active && active.maxTokens < TOKENS_MAX ? t(" This server allows up to ") + active.maxTokens + ' tokens.' : '');
  syncRanges(); modal('tuning');
};
['tuning-temperature', 'tuning-tokens'].forEach(id => $(id).addEventListener('input', () => {
  tuning = { temperature: Number($('tuning-temperature').value), maxTokens: Number($('tuning-tokens').value) };
  syncRanges();
}));
$('tuning-reset').onclick = () => {
  tuning = { temperature: persona().temperature, maxTokens: persona().maxTokens };
  $('tuning-temperature').value = tuning.temperature; $('tuning-tokens').value = Math.min(tuning.maxTokens, tokenLimit()); syncRanges();
};
$('tuning-done').onclick = () => $('tuning').close();

/* ------------------------------------------------------------------ */
/* Connection                                                          */
/* ------------------------------------------------------------------ */
function storeDraft() { drafts[mode] = { server: $('server').value, token: $('token').value }; }
function selectMode(value) {
  if (!['local', 'remote'].includes(value)) throw new Error(t("Invalid mode."));
  if ($('settings').open) storeDraft();
  mode = value; tested = null;
  $('server').value = drafts[mode].server; $('token').value = drafts[mode].token;
  $('mode-description').textContent = mode === 'local'
    ? t("Experimental connection to LM Studio on this computer. Messages go directly to the local address without passing through a Betelgeuse server.")
    : t("Your messages are processed on the host’s server. Enter the HTTPS address and your personal access key.");
  $('server').placeholder = mode === 'local' ? 'http://127.0.0.1:1234/v1' : t("https://your-server/v1");
  $('token').required = mode === 'remote';
  $('test-status').textContent = ''; $('model').replaceChildren(new Option(t("Test the connection first"), ''));
  document.querySelectorAll('.mode-tabs [data-mode]').forEach(b => b.classList.toggle('selected', b.dataset.mode === mode));
  modal('settings');
}
document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => selectMode(b.dataset.mode));
['connect-nav', 'connection-badge', 'model-shortcut'].forEach(id => $(id).onclick = () => selectMode(active?.mode || mode));

function normalizeServer(value, selectedMode) {
  const u = new URL(value.trim());
  if (u.username || u.password || u.search || u.hash) throw new Error(t("Use only the server address. Remove any username, password or query parameters."));
  if (selectedMode === 'local') {
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) || !['http:', 'https:'].includes(u.protocol)) throw new Error(t("For local mode, use localhost or 127.0.0.1 on this computer."));
  } else if (u.protocol !== 'https:') throw new Error(t("The Betelgeuse server requires an HTTPS address."));
  return u.origin + u.pathname.replace(/\/+$/, '').replace(/\/v1$/, '') + '/v1';
}

const STATUS_MESSAGES = () => ({
  401: t("Invalid or expired key. Check your access key."),
  403: t("The server denied access."),
  429: t("The server is busy. Try again in a moment."),
});
async function request(base, token, path, { payload, method, signal, timeout = 20000 } = {}) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeout);
  const stop = () => abort.abort();
  signal?.addEventListener('abort', stop, { once: true });
  if (signal?.aborted) abort.abort();
  try {
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (payload) headers['Content-Type'] = 'application/json';
    const response = await fetch(base + path, {
      method: method || (payload ? 'POST' : 'GET'), headers, body: payload ? JSON.stringify(payload) : undefined,
      signal: abort.signal, credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
    });
    let data;
    try { data = await response.json(); }
    catch { throw new Error(t("This address did not return a valid API response. Check that it ends in /v1.")); }
    if (!response.ok) {
      const detail = typeof data.detail === 'string' ? data.detail : typeof data.error === 'string' ? data.error : typeof data.error?.message === 'string' ? data.error.message : '';
      const error = new Error(serverMessage(detail) || STATUS_MESSAGES()[response.status] || t("Could not complete the request (") + response.status + ').');
      error.status = response.status; throw error;
    }
    return data;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(signal?.aborted ? t("Generation stopped.") : t("The server timed out. Check that it is running."));
    if (e instanceof TypeError) throw new Error(t("Could not reach the server. Check the address, connection, browser permissions for local access and CORS. See Getting started."));
    throw e;
  } finally {
    clearTimeout(timer); signal?.removeEventListener('abort', stop);
  }
}

function invalidate() { tested = null; $('model').replaceChildren(new Option(t("Test again after changing connection details"), '')); }
$('server').oninput = invalidate; $('token').oninput = invalidate;

$('test').onclick = async () => {
  const button = $('test'), selected = mode;
  let base, token;
  try {
    base = normalizeServer($('server').value, mode); token = $('token').value.trim();
    if (mode === 'remote' && !token) throw new Error(t("Paste the access key you received."));
  } catch (e) { $('test-status').textContent = e.message; return; }
  button.disabled = true; $('test-status').textContent = t("Looking for the server and available models…");
  try {
    const data = await request(base, token, '/models');
    if (mode !== selected || normalizeServer($('server').value, mode) !== base || $('token').value.trim() !== token) return;
    const models = (data.data || []).filter(m => typeof m.id === 'string' && !/embedding|embed-text|embed-/i.test(m.id)).map(m => m.id);
    if (!models.length) throw new Error(t("Connected, but no chat model is available. Load one in LM Studio and try again."));
    // Newer gateways announce their limits and real cancellation; older ones do not.
    let maxTokens = TOKENS_MAX, canCancel = false;
    if (selected === 'remote') {
      maxTokens = LEGACY_SERVER_TOKENS;
      try {
        const info = await request(base, token, '/aurora/info');
        if (Number.isInteger(info.max_tokens)) maxTokens = clamp(info.max_tokens, TOKENS_MIN, TOKENS_MAX);
        canCancel = info.cancel === true;
      } catch { /* optional endpoint */ }
    }
    $('model').replaceChildren(...models.map(m => new Option(m, m)));
    tested = { base, token, mode: selected, models, maxTokens, canCancel };
    $('test-status').textContent = t("Connection verified. Choose a model and click Use this connection.");
  } catch (e) { $('test-status').textContent = e.message; tested = null; }
  finally { button.disabled = false; }
};

$('settings-form').onsubmit = e => {
  e.preventDefault();
  if (busy) { $('test-status').textContent = t("Stop generation before switching connections."); return; }
  if (!tested || tested.mode !== mode) { $('test-status').textContent = t("Test the connection before continuing."); return; }
  if (!$('model').value) return;
  active = { ...tested, model: $('model').value };
  storeDraft(); clearChat();
  $('connection-label').textContent = mode === 'local' ? t("This computer") : t("Betelgeuse server");
  $('connection-badge').classList.add('connected');
  renderPersonaUi(); $('settings').close();
  notice(mode === 'local' ? t("Connected to your computer. Messages will be processed locally.") : t("Connected to the server. Messages will be processed on the host’s computer."));
  $('prompt').focus();
};

/* ------------------------------------------------------------------ */
/* Conversation                                                        */
/* ------------------------------------------------------------------ */
// Small, safe Markdown subset built with DOM nodes only (no innerHTML).
function inline(parent, text) {
  for (const piece of text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*\*)/)) {
    if (!piece) continue;
    let tag = null, body = piece;
    if (/^`[^`\n]+`$/.test(piece)) { tag = 'code'; body = piece.slice(1, -1); }
    else if (/^\*\*[^*\n]+\*\*$/.test(piece)) { tag = 'strong'; body = piece.slice(2, -2); }
    else if (/^\*[^*\s][^*\n]*\*$/.test(piece)) { tag = 'em'; body = piece.slice(1, -1); }
    if (tag) { const el = document.createElement(tag); el.textContent = body; parent.append(el); }
    else parent.append(document.createTextNode(piece));
  }
}
function markdown(text) {
  const root = document.createDocumentFragment();
  text.split(/```/).forEach((segment, index) => {
    if (index % 2) {
      const pre = document.createElement('pre'), code = document.createElement('code');
      code.textContent = segment.replace(/^[\w+#.-]*\n/, '').replace(/\n$/, '');
      pre.append(code); root.append(pre); return;
    }
    let list = null, paragraph = null;
    for (const line of segment.split('\n')) {
      const heading = line.match(/^(#{1,4})\s+(.*)$/), bullet = line.match(/^\s*[-*•]\s+(.*)$/), numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
      if (heading) {
        list = paragraph = null;
        const h = document.createElement(heading[1].length <= 2 ? 'h3' : 'h4'); inline(h, heading[2]); root.append(h);
      } else if (bullet || numbered) {
        paragraph = null;
        const type = bullet ? 'UL' : 'OL';
        if (!list || list.tagName !== type) { list = document.createElement(type); root.append(list); }
        const li = document.createElement('li'); inline(li, (bullet || numbered)[1]); list.append(li);
      } else if (!line.trim()) {
        list = paragraph = null;
      } else {
        list = null;
        if (paragraph) paragraph.append(document.createElement('br')); else { paragraph = document.createElement('p'); root.append(paragraph); }
        inline(paragraph, line);
      }
    }
  });
  return root;
}

function messageButton(label, handler) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'message-action'; b.textContent = label; b.onclick = () => handler(b);
  return b;
}
function render() {
  const box = $('messages'); box.replaceChildren();
  const list = pending ? [...turns, pending] : turns;
  $('welcome').hidden = list.length > 0; box.hidden = list.length === 0;
  document.querySelector('.suggestions').hidden = list.length > 0;
  window.stellar?.setDim(list.length ? 0.55 : 1);
  list.forEach((turn, index) => {
    const article = document.createElement('article'); article.className = 'message ' + turn.role;
    const title = document.createElement('div'); title.className = 'message-label';
    title.textContent = turn.role === 'user' ? t("YOU") : (turn.by?.avatar || '✦') + ' ' + (turn.by?.name || 'Betelgeuse').toUpperCase();
    const body = document.createElement('div'); body.className = 'message-content';
    if (turn.role === 'assistant') { body.classList.add('md'); body.append(markdown(turn.content)); } else body.textContent = turn.content;
    article.append(title, body);
    const actions = document.createElement('div'); actions.className = 'message-actions';
    if (turn.role === 'assistant') {
      if (turn.cut) { const cut = document.createElement('span'); cut.className = 'cut-note'; cut.textContent = t("Response cut short by the length limit."); actions.append(cut); }
      actions.append(messageButton(t("Copy"), async b => {
        try { await navigator.clipboard.writeText(turn.content); b.textContent = t("Copied"); }
        catch { b.textContent = t("Select the text to copy it"); }
      }));
      if (index === turns.length - 1 && !pending) actions.append(messageButton(t("↻ Regenerate"), regenerate));
    } else if (turn !== pending) {
      actions.append(messageButton(t("✎ Edit"), () => editTurn(index)));
    }
    if (actions.childNodes.length) article.append(actions);
    box.append(article);
  });
  if (pending) {
    const wait = document.createElement('article'); wait.className = 'message assistant thinking';
    const title = document.createElement('div'); title.className = 'message-label'; title.textContent = persona().avatar + ' ' + persona().name.toUpperCase();
    const dots = document.createElement('div'); dots.className = 'thinking-dots'; dots.setAttribute('aria-label', t("Generating a reply"));
    dots.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
    wait.append(title, dots); box.append(wait);
  }
  box.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  $('current-chat').textContent = turns.length ? turns[0].content.slice(0, 40) : t("A new discovery");
}

function clearChat() {
  if (busy) { notice(t("Stop generation before starting another chat.")); return false; }
  turns = []; pending = null; render(); return true;
}
$('new-chat').onclick = () => {
  if (clearChat()) { $('prompt').value = ''; notice(active ? t("New chat on the selected connection.") : t("Choose a connection to start.")); }
};
$('chat-nav').onclick = () => $('prompt').focus(); $('current-chat').onclick = () => $('prompt').focus();
document.querySelectorAll('[data-prompt]').forEach(b => b.onclick = () => { $('prompt').value = b.dataset.prompt; $('prompt').focus(); });

function setBusy(value) {
  busy = value; window.stellar?.setActivity(value); $('send').hidden = value; $('stop').hidden = !value; $('prompt').disabled = value;
  document.querySelectorAll('[data-mode],#new-chat,#connect-nav,#connection-badge,#model-shortcut,#persona-chip,#personas-nav,.persona-pill').forEach(b => b.disabled = value);
}
function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(new Error(t("Generation stopped."))); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

function buildPayload(text) {
  const who = persona();
  const recent = turns.slice(-20).map(t => ({ role: t.role, content: t.content }));
  while (recent.length && recent.reduce((sum, m) => sum + m.content.length, 0) + text.length + who.instructions.length > 30000) recent.splice(0, 2);
  return {
    model: effectiveModel(),
    messages: [{ role: 'system', content: who.instructions }, ...recent, { role: 'user', content: text }],
    temperature: tuning.temperature, max_tokens: Math.min(tuning.maxTokens, tokenLimit()), stream: false,
  };
}
function readAnswer(data) {
  const choice = data?.choices?.[0], message = choice?.message;
  // Some models inline their reasoning; keep only the final answer.
  const content = typeof message?.content === 'string' ? message.content.replace(/^\s*<think>[\s\S]*?<\/think>/, '').trim() : '';
  if (!content) {
    if (typeof message?.reasoning_content === 'string' && message.reasoning_content.trim())
      throw new Error(t("The model used the entire response budget for reasoning. Increase the response length and try again."));
    throw new Error(t("The model returned an empty response. Try again or select another model."));
  }
  return { content, cut: choice.finish_reason === 'length' };
}

// Sends `text` as the next user turn. `restore` holds turns to put back if a regeneration fails.
async function generate(text, restore = null) {
  const connection = active, who = persona();
  const payload = buildPayload(text);
  setBusy(true); controller = new AbortController(); pending = { role: 'user', content: text }; render();
  notice(t("The model is thinking. Some computers may take several minutes to respond."));
  try {
    let data;
    if (connection.mode === 'remote') {
      const job = await request(connection.base, connection.token, '/aurora/jobs', { payload, signal: controller.signal });
      if (typeof job.id !== 'string') throw new Error(t("The server returned an invalid job."));
      currentJob = job.id;
      const started = Date.now();
      while (true) {
        await delay(2000, controller.signal);
        const current = await request(connection.base, connection.token, '/aurora/jobs/' + encodeURIComponent(job.id), { signal: controller.signal });
        if (current.state === 'done') { data = current.result; break; }
        if (current.state === 'error') throw new Error(serverMessage(current.error) || t("The model could not generate a response."));
        if (Date.now() - started > 510000) throw new Error(t("Timed out. Try a shorter message."));
        notice(current.state === 'queued' ? t("Your message is queued on the server.")
          : () => who.name + t(" is generating a response on the server…"));
      }
      currentJob = null;
    } else {
      data = await request(connection.base, connection.token, '/chat/completions', { payload, signal: controller.signal, timeout: 510000 });
    }
    const answer = readAnswer(data);
    turns.push({ role: 'user', content: text }, { role: 'assistant', content: answer.content, cut: answer.cut, by: { name: who.name, avatar: who.avatar } });
    notice(connection.mode === 'local' ? t("Processed on this computer. Chat stored only in this tab.") : t("Processed on the server. Chat stored only in this tab."));
  } catch (err) {
    let message = err.message;
    if (controller.signal.aborted) {
      message = t("Generation stopped.");
      if (connection.mode === 'remote' && currentJob) {
        // Ask the gateway to really stop; older gateways only let us stop waiting.
        let cancelled = false;
        if (connection.canCancel) {
          try { await request(connection.base, connection.token, '/aurora/jobs/' + encodeURIComponent(currentJob), { method: 'DELETE', timeout: 8000 }); cancelled = true; } catch { /* reported below */ }
        }
        if (!cancelled) message = t("Stopped waiting. This server could not confirm cancellation and may still be processing your request.");
      }
    }
    if (restore) turns.push(...restore); else if (!$('prompt').value) $('prompt').value = text;
    notice(message, !controller.signal.aborted);
  } finally {
    pending = null; currentJob = null; controller = null; setBusy(false); render(); $('prompt').focus();
  }
}

$('chat-form').onsubmit = e => {
  e.preventDefault();
  if (busy) return;
  const text = $('prompt').value.trim();
  if (!text) return;
  if (!active) { notice(t("Choose where to run your AI before sending a message.")); selectMode(mode); return; }
  $('prompt').value = '';
  generate(text);
};
function regenerate() {
  if (busy || !active || turns.length < 2) return;
  const restore = turns.splice(-2);
  if (restore[0].role !== 'user') { turns.push(...restore); return; }
  generate(restore[0].content, restore);
}
function editTurn(index) {
  if (busy || turns[index]?.role !== 'user') return;
  $('prompt').value = turns[index].content;
  turns.splice(index); render();
  notice(t("Edit the message and send it again. Later replies have been removed."));
  $('prompt').focus();
}
$('prompt').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('chat-form').requestSubmit(); } };
$('stop').onclick = () => controller?.abort();

/* ------------------------------------------------------------------ */
/* Guide                                                               */
/* ------------------------------------------------------------------ */
const guides = () => ({
  local: [
    [t("Install LM Studio"), t("On the computer that will run the model, download <a href=\"https://lmstudio.ai\" target=\"_blank\" rel=\"noopener noreferrer\">LM Studio ↗</a> and install it.")],
    [t("Choose and load a model"), t("Search LM Studio for a chat model that fits your available memory. Larger models need more memory and may run more slowly.")],
    [t("Start the local server"), t("In Developer, click Start server. Turn on Enable CORS for the web client. Leave Serve on Local Network off.")],
    [t("Connect Betelgeuse"), t("Select My computer, enter http://127.0.0.1:1234/v1 (or the port shown in LM Studio) and supply the key if authentication is on. Test the connection, select a model and confirm. Allow local network access if your browser prompts you.")],
  ],
  remote: [
    [t("Get access"), t("Ask the host for an HTTPS address and a personal key. Treat this key like a password.")],
    [t("Set up your connection"), t("Choose Betelgeuse server and paste the address and key. Click Test connection & find models. Select a model and confirm.")],
    [t("Start chatting"), t("Your browser sends messages to the server, which queries LM Studio and returns a response. No local model download is needed.")],
    [t("Want to host for friends?"), t("On your PC, open the Server panel, select Start API + HTTPS and create a key for each person. Share the address and the corresponding key privately. See the PDF guide for the full setup.")],
    [t("If the connection drops"), t("The host computer must stay on with the model loaded. Temporary tunnel addresses can change. Ask for the current address.")],
  ],
  personas: [
    [t("Choose who replies"), t("Open My assistants to see the built-in personalities. Select Use this assistant to switch, even during a chat.")],
    [t("Create your own"), t("Click New assistant. Choose a name and avatar, write your instructions and adjust creativity and response length.")],
    [t("Share"), t("Export creates betelgeuse-ias.json. Friends can use Import to add the same assistants to their browsers.")],
    [t("Control each reply"), t("Use ↻ Regenerate for a new version, ✎ Edit to change a question, Settings for creativity and length, and ■ Stop to interrupt generation.")],
  ],
  privacy: [
    [t("When you choose your computer"), t("Messages go straight to local LM Studio. No Betelgeuse server takes part. Local web mode is experimental and depends on browser permissions.")],
    [t("When you choose a server"), t("Messages and chat context go over HTTPS to the selected server. Only use a server whose operator you trust.")],
    [t("What stays in your browser"), t("Chats and keys live in tab memory and disappear on reload or close. Your assistant gallery and language preference are stored in this browser. You can export or delete assistants. There is no account or sync.")],
    [t("Privacy considerations"), t("The website and model downloads use external infrastructure. HTTPS protects traffic in transit. Hosting and tunnel providers still play a role. Consider extensions, computer security and server logging.")],
  ],
});
const guideNotes = () => ({
  local: t("If your browser blocks a local connection, Betelgeuse will not redirect messages to a remote server. Check permissions and CORS. <a href=\"https://lmstudio.ai/docs/developer/core/server/settings\" target=\"_blank\" rel=\"noopener noreferrer\">LM Studio settings guide ↗</a>"),
  remote: t("Your key stays in this tab. Reconnect when you reopen the site."),
  personas: t("Instructions guide a model without training it. Keep passwords and sensitive information out of assistants you plan to export."),
  privacy: t("You choose where messages are processed. The interface never switches servers on its own."),
});
// Guide text above is static and authored here; it never includes user or model content.
function showGuide(tab = 'local') {
  if (!guides()[tab]) throw new Error(t("Invalid guide."));
  document.querySelectorAll('[data-guide]').forEach(b => b.classList.toggle('selected', b.dataset.guide === tab));
  const content = $('guide-content'); content.replaceChildren();
  guides()[tab].forEach(([title, body], i) => {
    const step = document.createElement('div'); step.className = 'step';
    step.innerHTML = '<span class="step-number">' + (i + 1) + '</span><div><h3>' + title + '</h3><p>' + body + '</p></div>';
    content.append(step);
  });
  const note = document.createElement('p'); note.className = 'guide-note'; note.innerHTML = guideNotes()[tab]; content.append(note);
  if (tab === 'local' || tab === 'remote') {
    const b = document.createElement('button'); b.className = 'primary'; b.textContent = t("Set up this connection ↗");
    b.onclick = () => { $('guide').close(); selectMode(tab); }; content.append(b);
  } else if (tab === 'personas') {
    const b = document.createElement('button'); b.className = 'primary'; b.textContent = t("Open My assistants ↗");
    b.onclick = () => { $('guide').close(); openGallery(); }; content.append(b);
  }
  modal('guide');
}
document.querySelectorAll('[data-guide]').forEach(b => b.onclick = () => showGuide(b.dataset.guide));
$('guide-nav').onclick = () => showGuide(mode);
$('settings-guide').onclick = () => { storeDraft(); $('settings').close(); showGuide(mode); };
$('privacy-link').onclick = () => showGuide('privacy');

/* ------------------------------------------------------------------ */
/* Background stars and motion                                         */
/* ------------------------------------------------------------------ */
// The star itself is drawn by star.js; this section only owns the motion preference.
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let paused = reduced.matches;
document.querySelector('.topbar').insertBefore($('motion-toggle'), $('connection-badge'));
function applyMotion() {
  document.body.classList.toggle('paused', paused || document.hidden);
  $('motion-toggle').querySelector('span').textContent = paused ? t("Enable motion") : t("Pause motion");
  $('motion-toggle').setAttribute('aria-label', $('motion-toggle').querySelector('span').textContent);
  $('motion-toggle').setAttribute('aria-pressed', String(paused));
  window.stellar?.setPaused(paused || document.hidden);
}
$('motion-toggle').onclick = () => { paused = !paused; applyMotion(); };
reduced.addEventListener('change', () => { paused = reduced.matches; applyMotion(); });
document.addEventListener('visibilitychange', applyMotion);

function refreshLanguage() {
  localizeDefaults();
  if (active) $('connection-label').textContent = active.mode === 'local'
    ? t("This computer") : t("Betelgeuse server");
  const status = $('notice');
  status.textContent = dynamicNotice ? dynamicNotice() : serverMessage(status.textContent);
  renderPersonaUi();
  render();
  applyMotion();
}
document.addEventListener('betelgeuse:language', refreshLanguage);
refreshLanguage();

/* ------------------------------------------------------------------ */
/* Optional page tool for browser assistants                           */
/* ------------------------------------------------------------------ */
if (document.modelContext?.registerTool) {
  const lifecycle = new AbortController();
  window.addEventListener('pagehide', () => lifecycle.abort(), { once: true });
  try {
    Promise.resolve(document.modelContext.registerTool({
      name: 'open_betelgeuse_guide', title: t("Open the Betelgeuse guide"),
      description: t("Open the guide to local AI, servers, My assistants or privacy. Does not configure connections or send messages."),
      inputSchema: { type: 'object', properties: { topic: { type: 'string', enum: ['local', 'remote', 'personas', 'privacy'] } }, required: ['topic'], additionalProperties: false },
      annotations: { readOnlyHint: false },
      execute: input => {
        if (!input || !guides()[input.topic] || Object.keys(input).some(k => k !== 'topic')) throw new Error(t("Invalid guide topic."));
        showGuide(input.topic); return { opened: input.topic };
      },
    }, { signal: lifecycle.signal })).catch(() => {});
  } catch { /* optional API */ }
}
