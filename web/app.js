'use strict';
// Betelgeuse web client. No external fonts or analytics. Access keys and
// conversations stay in tab memory; only the persona gallery is saved in
// this browser (localStorage).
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

function notice(text, error = false) {
  $('notice').textContent = text;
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
const HONESTY = 'Seja honesta sobre suas limitações. Não afirme ter acesso à internet, arquivos ou ferramentas que não foram disponibilizadas.';
const STARTERS = [
  { id: 'betelgeuse', name: 'Betelgeuse', avatar: '✦', temperature: 0.7, maxTokens: 1200, model: '',
    instructions: 'Responda em português de forma clara e útil. ' + HONESTY },
  { id: 'professora', name: 'Professora paciente', avatar: '📚', temperature: 0.5, maxTokens: 1600, model: '',
    instructions: 'Você é uma professora paciente. Explique passo a passo, com exemplos do dia a dia, e confirme se a pessoa entendeu antes de avançar. Responda em português. ' + HONESTY },
  { id: 'revisora', name: 'Revisora de textos', avatar: '🎨', temperature: 0.3, maxTokens: 1600, model: '',
    instructions: 'Você revisa textos em português. Aponte problemas de clareza, gramática e tom, explique o motivo de cada sugestão e entregue uma versão revisada ao final. Preserve a voz de quem escreveu. ' + HONESTY },
  { id: 'ideias', name: 'Parceira de ideias', avatar: '🔥', temperature: 1.0, maxTokens: 1200, model: '',
    instructions: 'Você é uma parceira criativa. Faça perguntas curtas para entender a ideia, proponha alternativas inesperadas e ajude a transformar a melhor delas em próximos passos concretos. Responda em português. ' + HONESTY },
];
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

let personas = STARTERS.map(p => ({ ...p }));
let personaId = 'betelgeuse';
let storageWorks = true;
try {
  const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
  if (saved && Array.isArray(saved.personas)) {
    const list = saved.personas.map(cleanPersona).filter(Boolean).slice(0, MAX_PERSONAS);
    if (list.length) { personas = list; personaId = list.some(p => p.id === saved.active) ? saved.active : list[0].id; }
  }
} catch { storageWorks = false; }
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
  if (busy) { notice('Aguarde a resposta ou pare a geração antes de trocar de IA.'); return false; }
  if (!personas.some(p => p.id === id)) return false;
  personaId = id;
  tuning = { temperature: persona().temperature, maxTokens: persona().maxTokens };
  savePersonas(); renderPersonaUi();
  if (announce) notice(turns.length ? persona().name + ' assume a conversa a partir da próxima mensagem.' : persona().name + ' está pronta para conversar.');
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
  $('model-label').textContent = active ? effectiveModel() : 'Conecte seu modelo';
  $('prompt').placeholder = 'Converse com ' + current.name + '…';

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
  create.type = 'button'; create.className = 'persona-pill create'; create.textContent = '＋ Criar IA';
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
    if (p.id === personaId) { const tag = document.createElement('span'); tag.className = 'in-use'; tag.textContent = 'EM USO'; head.append(tag); }
    const text = document.createElement('p'); text.textContent = p.instructions;
    const meta = document.createElement('p'); meta.className = 'persona-meta';
    meta.textContent = 'Criatividade ' + p.temperature.toFixed(1) + ' · até ' + p.maxTokens + ' tokens' + (p.model ? ' · ' + p.model : '');
    const actions = document.createElement('div'); actions.className = 'persona-actions';
    const action = (label, handler, className = 'text-button') => {
      const b = document.createElement('button'); b.type = 'button'; b.className = className; b.textContent = label; b.onclick = () => handler(b); actions.append(b);
    };
    action(p.id === personaId ? 'Conversar ↗' : 'Usar esta IA ↗', () => { if (selectPersona(p.id)) { $('personas').close(); $('prompt').focus(); } }, 'secondary');
    action('Editar', () => editPersona(p.id));
    action('Duplicar', () => {
      if (personas.length >= MAX_PERSONAS) return personaStatus('Limite de ' + MAX_PERSONAS + ' IAs atingido.');
      personas.push({ ...p, id: newId(), name: (p.name + ' (cópia)').slice(0, 40) });
      savePersonas(); renderPersonaUi(); personaStatus('Cópia criada.');
    });
    if (personas.length > 1) action('Excluir', button => {
      if (button.dataset.armed !== '1') { button.dataset.armed = '1'; button.textContent = 'Confirmar exclusão'; button.classList.add('danger'); return; }
      if (busy && p.id === personaId) return personaStatus('Aguarde a resposta antes de excluir a IA em uso.');
      personas = personas.filter(x => x.id !== p.id);
      if (personaId === p.id) { personaId = personas[0].id; tuning = { temperature: persona().temperature, maxTokens: persona().maxTokens }; }
      savePersonas(); renderPersonaUi(); personaStatus('IA excluída.');
    });
    card.append(head, text, meta, actions);
    grid.append(card);
  }
}
function personaStatus(text) { $('persona-status').textContent = text; }

function openGallery() {
  showPersonaList();
  personaStatus(storageWorks ? '' : 'Este navegador bloqueou o armazenamento: suas IAs valem só até fechar a aba. Use Exportar para guardá-las.');
  modal('personas');
}
function showPersonaList() {
  $('persona-form').hidden = true; $('persona-list-view').hidden = false;
  $('personas-title').textContent = 'Cada conversa, uma personalidade.';
}

let editingId = null, editingAvatar = '✦';
function editPersona(id) {
  const base = id ? personas.find(p => p.id === id) : { name: '', avatar: '🌙', instructions: '', temperature: 0.7, maxTokens: 1200, model: '' };
  if (!base) return;
  if (!id && personas.length >= MAX_PERSONAS) return personaStatus('Limite de ' + MAX_PERSONAS + ' IAs atingido.');
  editingId = id; editingAvatar = base.avatar;
  $('persona-name').value = base.name;
  $('persona-instructions').value = base.instructions;
  $('persona-temperature').value = base.temperature;
  $('persona-tokens').value = base.maxTokens;
  const options = [new Option('Usar o modelo da conexão', '')];
  const available = active ? active.models : [];
  for (const m of available) options.push(new Option(m, m));
  if (base.model && !available.includes(base.model)) options.push(new Option(base.model + ' (indisponível nesta conexão)', base.model));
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
  $('personas-title').textContent = id ? 'Editar ' + base.name : 'Uma nova IA';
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
  personaStatus(storageWorks ? saved.name + ' foi salva neste navegador.' : saved.name + ' foi salva só nesta aba (armazenamento bloqueado).');
};
$('persona-new').onclick = () => editPersona(null);
$('persona-export').onclick = () => {
  const data = JSON.stringify({ format: 'betelgeuse-personas', version: 1, personas }, null, 2);
  const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'betelgeuse-ias.json';
  document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  personaStatus('Arquivo betelgeuse-ias.json gerado. Envie para quem quiser usar as mesmas IAs.');
};
$('persona-import').onclick = () => $('persona-file').click();
$('persona-file').onchange = async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try {
    if (file.size > 1_000_000) throw new Error('Arquivo grande demais.');
    const data = JSON.parse(await file.text());
    const list = (Array.isArray(data) ? data : data.personas || []).map(cleanPersona).filter(Boolean);
    if (!list.length) throw new Error('Nenhuma IA válida encontrada no arquivo.');
    let added = 0;
    for (const item of list) {
      if (personas.length >= MAX_PERSONAS) break;
      if (personas.some(p => p.id === item.id)) item.id = newId();
      personas.push(item); added++;
    }
    savePersonas(); renderPersonaUi();
    personaStatus(added + (added === 1 ? ' IA importada.' : ' IAs importadas.'));
  } catch (err) {
    personaStatus(err instanceof SyntaxError ? 'O arquivo não é um JSON válido.' : err.message);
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
  $('tuning-note').textContent = 'Modelos que “pensam” antes de responder usam parte desse limite com o raciocínio. Se a resposta vier vazia ou cortada, aumente o tamanho.'
    + (active && active.maxTokens < TOKENS_MAX ? ' Este servidor aceita até ' + active.maxTokens + ' tokens.' : '');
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
  if (!['local', 'remote'].includes(value)) throw new Error('Modo inválido.');
  if ($('settings').open) storeDraft();
  mode = value; tested = null;
  $('server').value = drafts[mode].server; $('token').value = drafts[mode].token;
  $('mode-description').textContent = mode === 'local'
    ? 'Conexão experimental ao LM Studio deste computador. Suas mensagens vão diretamente ao endereço local, sem passar por nenhum servidor Betelgeuse.'
    : 'Suas mensagens serão processadas no servidor de quem convidou você. Cole o endereço HTTPS e a sua chave de acesso individual.';
  $('server').placeholder = mode === 'local' ? 'http://127.0.0.1:1234/v1' : 'https://endereco-do-servidor/v1';
  $('token').required = mode === 'remote';
  $('test-status').textContent = ''; $('model').replaceChildren(new Option('Teste a conexão primeiro', ''));
  document.querySelectorAll('.mode-tabs [data-mode]').forEach(b => b.classList.toggle('selected', b.dataset.mode === mode));
  modal('settings');
}
document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => selectMode(b.dataset.mode));
['connect-nav', 'connection-badge', 'model-shortcut'].forEach(id => $(id).onclick = () => selectMode(active?.mode || mode));

function normalizeServer(value, selectedMode) {
  const u = new URL(value.trim());
  if (u.username || u.password || u.search || u.hash) throw new Error('Use apenas o endereço do servidor, sem usuário, senha ou parâmetros.');
  if (selectedMode === 'local') {
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) || !['http:', 'https:'].includes(u.protocol)) throw new Error('No modo local, use localhost ou 127.0.0.1 deste computador.');
  } else if (u.protocol !== 'https:') throw new Error('O servidor Betelgeuse precisa de um endereço HTTPS.');
  return u.origin + u.pathname.replace(/\/+$/, '').replace(/\/v1$/, '') + '/v1';
}

const STATUS_MESSAGES = {
  401: 'Chave inválida ou expirada. Confira sua chave.',
  403: 'Acesso negado pelo servidor.',
  429: 'O servidor está ocupado. Aguarde um pouco e tente novamente.',
};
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
    catch { throw new Error('O endereço não retornou uma resposta de API válida. Confira se termina em /v1.'); }
    if (!response.ok) {
      const detail = typeof data.detail === 'string' ? data.detail : typeof data.error === 'string' ? data.error : typeof data.error?.message === 'string' ? data.error.message : '';
      const error = new Error(detail || STATUS_MESSAGES[response.status] || 'Não foi possível concluir a solicitação (' + response.status + ').');
      error.status = response.status; throw error;
    }
    return data;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(signal?.aborted ? 'Geração interrompida.' : 'O servidor demorou para responder. Confira se está ligado.');
    if (e instanceof TypeError) throw new Error('Não foi possível alcançar o servidor. Confira o endereço, a conexão, a permissão de acesso local do navegador e o CORS. Veja o Guia de bordo.');
    throw e;
  } finally {
    clearTimeout(timer); signal?.removeEventListener('abort', stop);
  }
}

function invalidate() { tested = null; $('model').replaceChildren(new Option('Teste novamente após alterar a conexão', '')); }
$('server').oninput = invalidate; $('token').oninput = invalidate;

$('test').onclick = async () => {
  const button = $('test'), selected = mode;
  let base, token;
  try {
    base = normalizeServer($('server').value, mode); token = $('token').value.trim();
    if (mode === 'remote' && !token) throw new Error('Cole a chave de acesso que você recebeu.');
  } catch (e) { $('test-status').textContent = e.message; return; }
  button.disabled = true; $('test-status').textContent = 'Procurando o servidor e os modelos…';
  try {
    const data = await request(base, token, '/models');
    if (mode !== selected || normalizeServer($('server').value, mode) !== base || $('token').value.trim() !== token) return;
    const models = (data.data || []).filter(m => typeof m.id === 'string' && !/embedding|embed-text|embed-/i.test(m.id)).map(m => m.id);
    if (!models.length) throw new Error('Servidor encontrado, mas nenhum modelo de conversa está disponível. Carregue um modelo no LM Studio.');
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
    $('test-status').textContent = 'Conexão confirmada. Escolha um modelo e clique em Usar esta conexão.';
  } catch (e) { $('test-status').textContent = e.message; tested = null; }
  finally { button.disabled = false; }
};

$('settings-form').onsubmit = e => {
  e.preventDefault();
  if (busy) { $('test-status').textContent = 'Pare a geração da resposta antes de trocar de conexão.'; return; }
  if (!tested || tested.mode !== mode) { $('test-status').textContent = 'Teste a conexão antes de continuar.'; return; }
  if (!$('model').value) return;
  active = { ...tested, model: $('model').value };
  storeDraft(); clearChat();
  $('connection-label').textContent = mode === 'local' ? 'Neste computador' : 'Servidor Betelgeuse';
  $('connection-badge').classList.add('connected');
  renderPersonaUi(); $('settings').close();
  notice(mode === 'local' ? 'Conectado ao seu computador. As mensagens serão processadas localmente.' : 'Conectado ao servidor. As mensagens serão processadas na máquina de quem o hospeda.');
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
  list.forEach((turn, index) => {
    const article = document.createElement('article'); article.className = 'message ' + turn.role;
    const title = document.createElement('div'); title.className = 'message-label';
    title.textContent = turn.role === 'user' ? 'VOCÊ' : (turn.by?.avatar || '✦') + ' ' + (turn.by?.name || 'Betelgeuse').toUpperCase();
    const body = document.createElement('div'); body.className = 'message-content';
    if (turn.role === 'assistant') { body.classList.add('md'); body.append(markdown(turn.content)); } else body.textContent = turn.content;
    article.append(title, body);
    const actions = document.createElement('div'); actions.className = 'message-actions';
    if (turn.role === 'assistant') {
      if (turn.cut) { const cut = document.createElement('span'); cut.className = 'cut-note'; cut.textContent = 'Resposta cortada pelo limite de tamanho.'; actions.append(cut); }
      actions.append(messageButton('Copiar', async b => {
        try { await navigator.clipboard.writeText(turn.content); b.textContent = 'Copiado'; }
        catch { b.textContent = 'Selecione o texto para copiar'; }
      }));
      if (index === turns.length - 1 && !pending) actions.append(messageButton('↻ Regenerar', regenerate));
    } else if (turn !== pending) {
      actions.append(messageButton('✎ Editar', () => editTurn(index)));
    }
    if (actions.childNodes.length) article.append(actions);
    box.append(article);
  });
  if (pending) {
    const wait = document.createElement('article'); wait.className = 'message assistant thinking';
    const title = document.createElement('div'); title.className = 'message-label'; title.textContent = persona().avatar + ' ' + persona().name.toUpperCase();
    const dots = document.createElement('div'); dots.className = 'thinking-dots'; dots.setAttribute('aria-label', 'Gerando resposta');
    dots.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
    wait.append(title, dots); box.append(wait);
  }
  box.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  $('current-chat').textContent = turns.length ? turns[0].content.slice(0, 40) : 'Uma nova descoberta';
}

function clearChat() {
  if (busy) { notice('Pare a geração antes de iniciar outra conversa.'); return false; }
  turns = []; pending = null; render(); return true;
}
$('new-chat').onclick = () => {
  if (clearChat()) { $('prompt').value = ''; notice(active ? 'Uma nova conversa, na conexão selecionada.' : 'Escolha uma conexão para começar.'); }
};
$('chat-nav').onclick = () => $('prompt').focus(); $('current-chat').onclick = () => $('prompt').focus();
document.querySelectorAll('[data-prompt]').forEach(b => b.onclick = () => { $('prompt').value = b.dataset.prompt; $('prompt').focus(); });

function setBusy(value) {
  busy = value; $('send').hidden = value; $('stop').hidden = !value; $('prompt').disabled = value;
  document.querySelectorAll('[data-mode],#new-chat,#connect-nav,#connection-badge,#model-shortcut,#persona-chip,#personas-nav,.persona-pill').forEach(b => b.disabled = value);
}
function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(new Error('Geração interrompida.')); };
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
      throw new Error('O modelo usou todo o limite “pensando” e não chegou à resposta. Aumente o tamanho da resposta em Ajustes e tente de novo.');
    throw new Error('O modelo retornou uma resposta vazia. Tente novamente ou selecione outro modelo.');
  }
  return { content, cut: choice.finish_reason === 'length' };
}

// Sends `text` as the next user turn. `restore` holds turns to put back if a regeneration fails.
async function generate(text, restore = null) {
  const connection = active, who = persona();
  const payload = buildPayload(text);
  setBusy(true); controller = new AbortController(); pending = { role: 'user', content: text }; render();
  notice('O modelo está pensando. Em alguns computadores, a resposta pode levar alguns minutos.');
  try {
    let data;
    if (connection.mode === 'remote') {
      const job = await request(connection.base, connection.token, '/aurora/jobs', { payload, signal: controller.signal });
      if (typeof job.id !== 'string') throw new Error('O servidor não retornou uma tarefa válida.');
      currentJob = job.id;
      const started = Date.now();
      while (true) {
        await delay(2000, controller.signal);
        const current = await request(connection.base, connection.token, '/aurora/jobs/' + encodeURIComponent(job.id), { signal: controller.signal });
        if (current.state === 'done') { data = current.result; break; }
        if (current.state === 'error') throw new Error(current.error || 'O modelo não conseguiu gerar a resposta.');
        if (Date.now() - started > 510000) throw new Error('Tempo de espera encerrado. Tente uma mensagem mais curta.');
        notice(current.state === 'queued' ? 'Sua mensagem está na fila do servidor.' : who.name + ' está gerando a resposta no servidor…');
      }
      currentJob = null;
    } else {
      data = await request(connection.base, connection.token, '/chat/completions', { payload, signal: controller.signal, timeout: 510000 });
    }
    const answer = readAnswer(data);
    turns.push({ role: 'user', content: text }, { role: 'assistant', content: answer.content, cut: answer.cut, by: { name: who.name, avatar: who.avatar } });
    notice(connection.mode === 'local' ? 'Resposta processada neste computador. Conversa mantida somente nesta aba.' : 'Resposta processada no servidor. Conversa mantida somente nesta aba.');
  } catch (err) {
    let message = err.message;
    if (controller.signal.aborted) {
      message = 'Geração interrompida.';
      if (connection.mode === 'remote' && currentJob) {
        // Ask the gateway to really stop; older gateways only let us stop waiting.
        let cancelled = false;
        if (connection.canCancel) {
          try { await request(connection.base, connection.token, '/aurora/jobs/' + encodeURIComponent(currentJob), { method: 'DELETE', timeout: 8000 }); cancelled = true; } catch { /* reported below */ }
        }
        if (!cancelled) message = 'Espera interrompida. Este servidor não confirma o cancelamento e pode continuar processando.';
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
  if (!active) { notice('Escolha onde rodar sua IA antes de enviar.'); selectMode(mode); return; }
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
  notice('Edite a mensagem e envie. As respostas seguintes foram removidas da conversa.');
  $('prompt').focus();
}
$('prompt').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('chat-form').requestSubmit(); } };
$('stop').onclick = () => controller?.abort();

/* ------------------------------------------------------------------ */
/* Guide                                                               */
/* ------------------------------------------------------------------ */
const guides = {
  local: [
    ['Instale o LM Studio', 'No computador em que quer executar a IA, baixe o <a href="https://lmstudio.ai" target="_blank" rel="noopener noreferrer">LM Studio no site oficial ↗</a>. O modelo usa a memória e o processador desse computador.'],
    ['Escolha e carregue um modelo', 'Na busca do LM Studio, baixe um modelo de conversa compatível com a memória disponível. Após o download, carregue-o. Modelos maiores podem responder mais devagar.'],
    ['Inicie o servidor local', 'Abra Developer e ative Start server. Nas configurações, habilite Enable CORS para a conexão web. Mantenha Serve on Local Network desativado.'],
    ['Conecte a Betelgeuse', 'Escolha Meu computador, informe http://127.0.0.1:1234/v1 (ou a porta exibida no LM Studio) e, se tiver ativado a autenticação, cole a chave. Clique em Testar conexão, escolha o modelo e confirme. Autorize o acesso à rede local se o navegador solicitar.'],
  ],
  remote: [
    ['Receba seu acesso', 'Peça a quem hospeda o servidor o endereço HTTPS e uma chave individual. A chave é como uma senha: ela autoriza o uso da IA.'],
    ['Configure sua conexão', 'Escolha Servidor Betelgeuse e cole o endereço e a chave. Clique em Testar conexão & buscar modelos. Selecione um modelo e confirme.'],
    ['Comece a conversar', 'O navegador envia sua mensagem ao servidor, que consulta o LM Studio e devolve a resposta. Você não precisa instalar nem baixar um modelo.'],
    ['Quer hospedar para seus amigos?', 'No seu PC, abra a Central do servidor, clique em Ligar API + HTTPS e crie um acesso para cada pessoa. Envie o endereço e a chave de cada uma. O passo a passo está no manual em PDF.'],
    ['Se a conexão cair', 'O computador do servidor precisa estar ligado, com o modelo carregado. Endereços de túnel temporário podem mudar: peça o endereço atualizado se necessário.'],
  ],
  personas: [
    ['Escolha quem responde', 'Em Minhas IAs você encontra personalidades prontas. Clique em Usar esta IA e ela passa a responder a conversa. Dá para trocar no meio do caminho.'],
    ['Crie a sua', 'Clique em Criar nova IA, dê um nome, escolha um avatar e escreva como ela deve conversar. Ajuste a criatividade e o tamanho das respostas.'],
    ['Compartilhe', 'Exportar gera um arquivo betelgeuse-ias.json. Envie para seus amigos: com Importar eles recebem as mesmas IAs no navegador deles.'],
    ['Controle cada resposta', 'Use ↻ Regenerar para pedir outra versão, ✎ Editar para reescrever uma pergunta, Ajustes para mudar criatividade e tamanho, e ■ Parar para interromper a geração.'],
  ],
  privacy: [
    ['Quando você escolhe seu computador', 'A mensagem segue do navegador diretamente ao LM Studio local. Nenhum servidor Betelgeuse participa dessa conversa. A configuração local é experimental e depende das permissões do navegador.'],
    ['Quando você escolhe um servidor', 'Suas mensagens e o contexto da conversa são enviados por HTTPS ao servidor escolhido. Quem administra esse computador tem controle sobre esse ambiente; use-o quando confiar nessa pessoa.'],
    ['O que fica no navegador', 'Conversas e chaves ficam apenas na memória desta aba: recarregar ou fechar a página as apaga. Somente a sua galeria de IAs (nomes, instruções e ajustes) é salva neste navegador, e você pode exportá-la ou excluí-la quando quiser. Não há conta nem sincronização.'],
    ['Privacidade sem promessas absolutas', 'O site ainda precisa ser carregado da hospedagem, e os modelos precisam ser baixados. HTTPS protege o transporte, mas provedores de hospedagem e túnel participam da infraestrutura. Cuide das extensões, da segurança do computador e das opções de registro do servidor.'],
  ],
};
const guideNotes = {
  local: 'Se o navegador bloquear a conexão local, a Betelgeuse não enviará a mensagem a nenhum servidor remoto automaticamente. Confira as permissões e o CORS. <a href="https://lmstudio.ai/docs/developer/core/server/settings" target="_blank" rel="noopener noreferrer">Consultar o guia oficial do LM Studio ↗</a>',
  remote: 'A chave é mantida apenas nesta aba. Ao reabrir o site, conecte-se novamente.',
  personas: 'As instruções orientam o modelo, mas não o treinam. Não coloque senhas ou dados sensíveis nas instruções de uma IA que você pretende exportar.',
  privacy: 'Você escolhe conscientemente onde processar suas mensagens. A interface não troca de servidor por conta própria.',
};
// Guide text above is static and authored here; it never includes user or model content.
function showGuide(tab = 'local') {
  if (!guides[tab]) throw new Error('Guia inválido.');
  document.querySelectorAll('[data-guide]').forEach(b => b.classList.toggle('selected', b.dataset.guide === tab));
  const content = $('guide-content'); content.replaceChildren();
  guides[tab].forEach(([title, body], i) => {
    const step = document.createElement('div'); step.className = 'step';
    step.innerHTML = '<span class="step-number">' + (i + 1) + '</span><div><h3>' + title + '</h3><p>' + body + '</p></div>';
    content.append(step);
  });
  const note = document.createElement('p'); note.className = 'guide-note'; note.innerHTML = guideNotes[tab]; content.append(note);
  if (tab === 'local' || tab === 'remote') {
    const b = document.createElement('button'); b.className = 'primary'; b.textContent = 'Configurar esta conexão ↗';
    b.onclick = () => { $('guide').close(); selectMode(tab); }; content.append(b);
  } else if (tab === 'personas') {
    const b = document.createElement('button'); b.className = 'primary'; b.textContent = 'Abrir Minhas IAs ↗';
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
const canvas = $('stars'), ctx = canvas.getContext('2d');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let paused = reduced.matches, frame = 0, points = [];
function resize() {
  const ratio = Math.min(devicePixelRatio || 1, 2);
  canvas.width = innerWidth * ratio; canvas.height = innerHeight * ratio; ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  points = Array.from({ length: Math.min(200, Math.floor(innerWidth * innerHeight / 7000)) }, () => ({ x: Math.random() * innerWidth, y: Math.random() * innerHeight, r: Math.random() * .9 + .2, phase: Math.random() * 6.28 }));
  draw();
}
function draw(time = 0) {
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  for (const s of points) {
    ctx.fillStyle = 'rgba(210,225,255,' + (.25 + (Math.sin(time * .0005 + s.phase) + 1) * .2) + ')';
    ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill();
  }
}
function animate(time) { draw(time); if (!paused && !document.hidden) frame = requestAnimationFrame(animate); }
document.querySelector('.topbar').insertBefore($('motion-toggle'), $('connection-badge'));
function applyMotion() {
  document.body.classList.toggle('paused', paused || document.hidden);
  $('motion-toggle').querySelector('span').textContent = paused ? 'Ativar movimento' : 'Pausar movimento';
  $('motion-toggle').setAttribute('aria-pressed', String(paused));
  cancelAnimationFrame(frame);
  if (!paused && !document.hidden) frame = requestAnimationFrame(animate);
}
$('motion-toggle').onclick = () => { paused = !paused; applyMotion(); };
reduced.addEventListener('change', () => { paused = reduced.matches; applyMotion(); });
document.addEventListener('visibilitychange', applyMotion); window.addEventListener('resize', resize);

renderPersonaUi(); render(); resize(); applyMotion();

/* ------------------------------------------------------------------ */
/* Optional page tool for browser assistants                           */
/* ------------------------------------------------------------------ */
if (document.modelContext?.registerTool) {
  const lifecycle = new AbortController();
  window.addEventListener('pagehide', () => lifecycle.abort(), { once: true });
  try {
    Promise.resolve(document.modelContext.registerTool({
      name: 'open_betelgeuse_guide', title: 'Abrir guia da Betelgeuse',
      description: 'Abre o tutorial de IA local, servidor, Minhas IAs ou privacidade. Não configura nem envia mensagens.',
      inputSchema: { type: 'object', properties: { topic: { type: 'string', enum: ['local', 'remote', 'personas', 'privacy'] } }, required: ['topic'], additionalProperties: false },
      annotations: { readOnlyHint: false },
      execute: input => {
        if (!input || !guides[input.topic] || Object.keys(input).some(k => k !== 'topic')) throw new Error('Tema de guia inválido.');
        showGuide(input.topic); return { opened: input.topic };
      },
    }, { signal: lifecycle.signal })).catch(() => {});
  } catch { /* optional API */ }
}
