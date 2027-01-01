'use strict';

// Parse only explicitly selected, text-based files. Never stringify unknown
// records: exports also contain system context, tool results and hidden branches.
const unsupported = () => { throw Error('Unrecognized chat format. Choose a ChatGPT, Claude or Grok conversations export, Gemini MyActivity.json from Google Takeout, a session JSONL (Codex, Claude Code or Grok Build) or a plain transcript.'); };
const record = v => !!v && typeof v === 'object' && !Array.isArray(v);
const string = v => typeof v === 'string' ? v : '';
const zeroId = /^00000000-0000-[04]000-[08]000-000000000000$/i;
const { randomUUID } = require('node:crypto');
const providers = ['openai', 'claude', 'codex', 'antigravity', 'grok', 'nyquest'];

function parseJson(text) {
  try { return JSON.parse(text); }
  catch { throw Error('Invalid JSON. Check the file format and make sure the export is complete.'); }
}

function timestamp(value) {
  const ms = typeof value === 'number' ? (value < 1e11 ? value * 1000 : value) : Date.parse(string(value));
  return Number.isFinite(ms) && ms > 0 && ms < 8.64e15 ? Math.round(ms) : Date.now();
}

function visible(m) {
  return record(m) && !m.isSidechain && !m.is_sidechain && !m.isMeta && !m.isCompactSummary &&
    !m.isApiErrorMessage && !m.isSynthetic && !m.hidden && !m.is_hidden && !m.isHidden && !m.tool_call_id &&
    !m.is_visually_hidden_from_conversation && !m.is_user_system_message && !m.metadata?.is_hidden &&
    !m.metadata?.is_visually_hidden_from_conversation && !m.metadata?.is_user_system_message &&
    !m.metadata?.user_context_message_data && (m.recipient == null || m.recipient === 'all') &&
    (m.channel == null || m.channel === 'final') && (m.phase == null || m.phase === 'final_answer');
}

function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter(part => visible(part) && ['text', 'Text', 'input_text', 'output_text'].includes(part.type))
    .map(part => string(part.text)).filter(Boolean).join('\n');
}

function conversation(title, messages) {
  const turns = [];
  for (const { role, text, id, at } of messages) {
    if (!text.trim()) continue;
    const last = turns.at(-1);
    if (role === 'user') {
      if (last && !last.answer) last.question += '\n\n' + text;
      else turns.push({ question: text, answer: '', id, at: timestamp(at) });
    } else if (role === 'assistant' && last) {
      last.id = id;
      last.answer += (last.answer ? '\n\n' : '') + text;
    }
  }
  if (!turns.length) return null;
  const label = string(title).trim() || turns[0].question.trim();
  return { title: label.slice(0, 160).replace(/\s+/g, ' ').slice(0, 100), turns };
}

// Follow parents iteratively. Never include siblings from earlier regenerations.
function activePath(nodes, leaf, parentField) {
  const invalid = () => { throw Error('The active conversation branch is missing or inconsistent.'); };
  if (!nodes.size) return [];
  const isRoot = key => key == null || (parentField === 'parent_message_uuid' && zeroId.test(string(key)) && !nodes.has(key));
  if (leaf == null) {
    const parents = new Set([...nodes.values()].map(n => n[parentField]));
    const leaves = [...nodes.keys()].filter(key => !parents.has(key));
    if (leaves.length !== 1) invalid();
    leaf = leaves[0];
  }
  const path = [];
  const seen = new Set();
  while (!isRoot(leaf)) {
    const node = nodes.get(leaf);
    if (!record(node) || seen.has(leaf)) invalid();
    seen.add(leaf);
    path.push(node);
    leaf = node[parentField];
  }
  return path.reverse();
}

function chatGpt(chat) {
  if (!record(chat.mapping)) unsupported();
  const nodes = new Map(Object.entries(chat.mapping));
  if (![...nodes.values()].every(record)) unsupported();
  const messages = [];
  for (const node of activePath(nodes, chat.current_node, 'parent')) {
    const m = node.message;
    if (!visible(node) || !visible(m) || !['text', 'multimodal_text'].includes(m.content?.content_type)) continue;
    const parts = m.content.parts;
    if (!Array.isArray(parts)) continue;
    messages.push({ role: m.author?.role, text: parts.filter(p => typeof p === 'string').join('\n'),
      at: m.create_time, id: 'openai' });
  }
  return conversation(chat.title, messages);
}

function claudeWeb(chat) {
  let rows = chat.chat_messages;
  if (!Array.isArray(rows) || !rows.every(record)) unsupported();
  if (chat.current_leaf_message_uuid || rows.some(m => m.parent_message_uuid && !zeroId.test(string(m.parent_message_uuid)))) {
    const nodes = new Map(rows.map(m => [m.uuid, m]));
    if (nodes.size !== rows.length || rows.some(m => !string(m.uuid))) unsupported();
    rows = activePath(nodes, chat.current_leaf_message_uuid, 'parent_message_uuid');
  } else if (rows.every(m => Number.isSafeInteger(m.index))) {
    rows = rows.slice().sort((a, b) => a.index - b.index);
  }
  return conversation(chat.name, rows.filter(visible).map(m => ({
    role: m.sender === 'human' ? 'user' : m.sender, id: 'claude', at: m.created_at,
    text: m.content == null || (Array.isArray(m.content) && !m.content.length) ? string(m.text) : contentText(m.content)
  })));
}

function simple(chat) {
  if (!Array.isArray(chat.messages)) unsupported();
  const messages = [];
  for (const m of chat.messages) {
    if (!record(m) || !string(m.role)) unsupported();
    if (!visible(m) || !['user', 'assistant'].includes(m.role) ||
        (m.type != null && !['message', m.role].includes(m.type))) continue;
    const provider = string(m.provider ?? chat.provider).toLowerCase();
    messages.push({ role: m.role, text: contentText(m.content), at: m.timestamp ?? m.created_at ?? m.create_time,
      id: providers.includes(provider) ? provider : 'imported' });
  }
  return conversation(chat.title ?? chat.name, messages);
}

// Grok web export (0.56): prod-grok-backend.json, { conversations: [{ conversation, responses: [{ response }] }] }.
// Times are MongoDB extended JSON ({ $date: { $numberLong } }), ISO strings or numbers. Regenerated
// replies form a tree through parent_response_id; only the newest branch is kept.
function grokTime(value) {
  if (record(value) && '$date' in value) value = record(value.$date) ? value.$date.$numberLong : value.$date;
  if (typeof value === 'string' && /^\d{10,16}$/.test(value)) value = Number(value);
  return value;
}
function grokWeb(item) {
  if (!record(item.conversation) || !Array.isArray(item.responses)) unsupported();
  const rows = item.responses.map(r => r?.response).filter(r => record(r) && !r.soft_deleted && typeof r.message === 'string');
  const ids = new Map(rows.filter(r => string(r._id)).map(r => [r._id, r]));
  let path = rows;
  if (rows.some(r => r.parent_response_id && ids.has(r.parent_response_id))) {
    const parents = new Set(rows.map(r => r.parent_response_id).filter(Boolean));
    const leaves = rows.filter(r => !parents.has(r._id));
    const newest = leaves.reduce((best, r) => timestamp(grokTime(r.create_time)) >= timestamp(grokTime(best.create_time)) ? r : best, leaves[0] || rows.at(-1));
    path = [];
    const seen = new Set();
    for (let at = newest; at && !seen.has(at); at = ids.get(at.parent_response_id)) { seen.add(at); path.unshift(at); }
  } else path = rows.slice().sort((a, b) => timestamp(grokTime(a.create_time)) - timestamp(grokTime(b.create_time)));
  const messages = [];
  for (const r of path) {
    const sender = string(r.sender).trim().toLowerCase();
    if (!sender || sender === 'system' || sender === 'tool') continue;
    messages.push({ role: sender === 'human' || sender === 'user' ? 'user' : 'assistant', text: r.message, at: grokTime(r.create_time), id: 'xai' });
  }
  return conversation(item.conversation.title, messages);
}

// Gemini from Google Takeout (0.56): My Activity/Gemini Apps/MyActivity.json, one record per prompt,
// newest first, with the answer as HTML. The gemini.google.com chat link groups prompts into chats.
const GEMINI_LINK = /gemini\.google\.com\/(?:u\/\d+\/)?app\/([0-9A-Za-z_-]+)/;
const GEMINI_PROMPT = /^(?:Prompted |Eingegebener Prompt: |Prompt eingegeben: |Prompt saisi : |Requête : |Instrucción: |Prompt: |Prompt inserito: |Prompt enviado: )/;
const GEMINI_OTHER = /^(?:Created |Cleared |Gave feedback|Used |Deleted |Selected |Shared )/;
function geminiRecord(item) {
  if (!record(item) || typeof item.title !== 'string' || !('time' in item)) return false;
  const labels = [item.header, ...(Array.isArray(item.products) ? item.products : []), ...(Array.isArray(item.activityControls) ? item.activityControls : [])];
  return labels.some(label => /gemini|bard/i.test(string(label)));
}
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', deg: '°', middot: '·', hellip: '…', mdash: '—', ndash: '–',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', bull: '•', times: '×', divide: '÷', plusmn: '±', micro: 'µ',
  copy: '©', reg: '®', trade: '™', euro: '€', pound: '£', yen: '¥', cent: '¢', sect: '§', para: '¶', sup2: '²', sup3: '³', frac12: '½', frac14: '¼', frac34: '¾' };
function htmlText(html) {
  return string(html)
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h[1-6]|pre|tr|table|blockquote)>/gi, '\n').replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] === '#' ? (n => n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '')(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e.toLowerCase()] ?? m)
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
function geminiActivity(items) {
  const chats = new Map();
  items.forEach((item, index) => {
    if (!geminiRecord(item)) return;
    const answer = (Array.isArray(item.safeHtmlItem) ? item.safeHtmlItem : []).map(part => htmlText(part?.html)).filter(Boolean).join('\n\n');
    const title = item.title.trim();
    let prompt = GEMINI_PROMPT.test(title) ? title.replace(GEMINI_PROMPT, '').trim() : GEMINI_OTHER.test(title) || !answer ? '' : title;
    if (!prompt) return;
    const label = prompt;
    const files = [...(Array.isArray(item.attachedFiles) ? item.attachedFiles : []), item.imageFile].map(string).filter(Boolean);
    if (files.length) prompt += '\n' + files.map(name => '[File not included in the import: ' + name + ']').join('\n');
    let chat = '';
    for (const detail of [...(Array.isArray(item.details) ? item.details : []), ...(Array.isArray(item.subtitles) ? item.subtitles : []), { url: item.titleUrl }]) {
      const link = GEMINI_LINK.exec(string(detail?.url) || string(detail?.value) || string(detail?.name));
      if (link) { chat = link[1]; break; }
    }
    // A prompt without a chat link becomes its own chat.
    if (!chat) chat = 'single-' + index;
    if (!chats.has(chat)) chats.set(chat, []);
    chats.get(chat).push({ at: timestamp(item.time), index, prompt, answer, label });
  });
  return [...chats.values()].map(turns => {
    turns.sort((a, b) => a.at - b.at || b.index - a.index);
    return conversation(turns[0].label, turns.flatMap(t => [{ role: 'user', text: t.prompt, at: t.at, id: 'gemini' },
      ...(t.answer ? [{ role: 'assistant', text: t.answer, at: t.at, id: 'gemini' }] : [])]));
  });
}

function fromJson(data) {
  // Google Takeout activity: a flat array of records, Gemini's among other products.
  if (Array.isArray(data) && data.length && data.every(record) && data.some(geminiRecord) && data.every(item => typeof item.title === 'string')) {
    const chats = geminiActivity(data);
    if (!chats.filter(Boolean).length) throw Error('No Gemini prompts found. Choose My Activity/Gemini Apps/MyActivity.json from Google Takeout.');
    return chats;
  }
  const items = Array.isArray(data) ? data : (Array.isArray(data?.conversations) ? data.conversations : [data]);
  if (!items.every(record)) unsupported();
  if (items.every(item => typeof item.role === 'string')) return [simple({ messages: items })];
  // A Grok export also lists Imagine posts and projects; only conversations are chats.
  const grokExport = items.some(item => record(item.conversation) && Array.isArray(item.responses));
  return items.map(chat => {
    if (grokExport) return record(chat.conversation) && Array.isArray(chat.responses) ? grokWeb(chat) : null;
    if ('mapping' in chat) return chatGpt(chat);
    if ('chat_messages' in chat) return claudeWeb(chat);
    return simple(chat);
  });
}

function claudeLine(row) {
  const m = row.message;
  if (!visible(row) || row.agentId || !visible(m) || row.type !== m.role || m.model === '<synthetic>') return;
  if (row.type === 'user' && Array.isArray(m.content) && m.content.some(p => p?.type === 'tool_result')) return;
  const text = contentText(m.content);
  if (!text.trim() || /^\s*(?:<(?:system-reminder|local-command-|command-|task-notification|teammate-message|ide_|hook-)|\[Request interrupted by user)/i.test(text)) return;
  return { role: m.role, text, at: row.timestamp, id: 'claude' };
}

function codexLine(row) {
  // Raw response_item "user" messages can include injected project instructions.
  // Prefer the actual UI events, including newer paginated rollout records.
  const e = row.payload;
  if (!visible(row) || !visible(e)) return;
  const item = e.type === 'item_completed' ? e.item : e;
  if (!visible(item)) return;
  const user = ['user_message', 'UserMessage'].includes(item.type);
  if (!user && !['agent_message', 'AgentMessage'].includes(item.type)) return;
  if (user && item.kind != null && item.kind !== 'plain') return;
  const text = item === e ? string(e.message) : contentText(item.content);
  if (text.trim()) return { role: user ? 'user' : 'assistant', text, at: row.timestamp, id: 'codex' };
}

// Grok Build keeps each session in ~/.grok/sessions/<folder>/<id>/chat_history.jsonl
// (0.52). Real prompts carry prompt_index and sit in <user_query>; rows with
// synthetic_reason, system text, reasoning and tool calls are not conversation.
function grokLine(row) {
  if (row.message !== undefined || row.synthetic_reason !== undefined) return;
  if (row.type === 'user') {
    if (row.prompt_index === undefined) return;
    let text = contentText(row.content);
    const query = /<user_query>\n?([\s\S]*?)\n?<\/user_query>/.exec(text);
    if (query) text = query[1];
    return text.trim() ? { role: 'user', text, id: 'grok' } : undefined;
  }
  if (row.type === 'assistant') {
    const text = contentText(row.content);
    return text.trim() ? { role: 'assistant', text, id: 'grok' } : undefined;
  }
}

// One session file, a line at a time (0.83: Bring everything in streams files of
// hundreds of megabytes). Tolerant mode is for files another assistant may still be
// writing: an unreadable or foreign line is skipped instead of failing the file.
function sessionParser({ tolerant = false } = {}) {
  const messages = [];
  let previousKind, sessionId, provider, subagent = false;
  const fail = () => { if (!tolerant) unsupported(); };
  return {
    add(line) {
      if (subagent || !line.trim()) return;
      let row;
      try { row = JSON.parse(line); } catch { if (tolerant) return; parseJson(line); }
      if (!record(row)) return fail();
      if (row.type === 'session_meta' && row.payload?.source?.subagent) {
        if (!tolerant) throw Error('Select the main Codex session.');
        subagent = true;
        return;
      }
      let message;
      if ((row.type === 'user' || row.type === 'assistant') && row.message === undefined && 'content' in row) {
        message = grokLine(row);
      } else if (row.type === 'user' || row.type === 'assistant') {
        message = claudeLine(row);
      } else if (row.type === 'event_msg') {
        if (row.payload?.type === 'thread_rolled_back') {
          let count = row.payload.num_turns;
          if (!Number.isSafeInteger(count) || count < 0) return fail();
          while (count && messages.length) if (messages.pop().role === 'user') count--;
          return;
        }
        message = codexLine(row);
      }
      if (!message) return;
      if (provider && provider !== message.id) return fail();
      provider = message.id;
      if (row.sessionId && sessionId && row.sessionId !== sessionId) return fail();
      sessionId ||= row.sessionId;
      const kind = row.payload?.type;
      const last = messages.at(-1);
      if (kind && kind !== previousKind && last?.role === message.role && last.text === message.text) return;
      previousKind = kind;
      messages.push(message);
    },
    result(title = '') { return subagent ? null : conversation(title, messages); }
  };
}

function session(text) {
  const parser = sessionParser();
  for (const [line] of text.matchAll(/[^\n]+/g)) parser.add(line);
  return parser.result();
}

// Text transcripts laid out as a conversation become real turns. Three layouts, tried in
// this order, and the first that gives both a question and an answer wins:
// 1. Maxwell's handoff text ("Turn 1 • You", then the assistant's name on its own line),
//    which Copy text puts on the clipboard, with its pinned notes and file snapshots.
// 2. Headings: Maxwell's Markdown export (# title, ## You, ## Claude · model · effort,
//    ## Pinned notes, ## File snapshot · name), any heading level from ## to ######, with
//    User/Human/Assistant or an assistant's name, and "You said:" / "ChatGPT said:" lines.
// 3. Name prefixes at the start of a line: "You: …", "**Claude:** …", "Human: …".
// Only a known speaker name splits turns, never inside a code fence; a fence that never
// closes is text. Text before the first message, and a reply before the first question,
// are kept as a first turn. Without both a question and an answer it stays one block.
const TRANSCRIPT_QUESTION = 'Imported transcript';
const BEFORE_FIRST = '(Text before the first message of the imported transcript)';
const REPLY_FIRST = '(The imported transcript starts with this reply.)';
const SHORTENED_MARK = '[Shortened in Maxwell.';
// The same limits as attaching files to a chat.
const FILE_COUNT = 12, FILE_CHARS = 40000;
function speakers() {
  const ids = new Map();
  for (const [id, label] of Object.entries(require('./core.cjs').labels)) ids.set(label.toLowerCase(), id);
  for (const [name, id] of [['assistant', 'imported'], ['ai', 'imported'], ['bot', 'imported'], ['chatgpt', 'chatgpt'], ['gpt', 'chatgpt'],
    ['claude', 'claude'], ['claude code', 'claude'], ['claude.ai', 'claude'], ['claude desktop', 'claude'], ['codex cli', 'codex'],
    ['gemini', 'gemini'], ['bard', 'gemini'], ['grok', 'grok'], ['copilot', 'imported']]) if (!ids.has(name)) ids.set(name, id);
  return ids;
}
const USER = /^(you|user|human|me)$/i;
const MODEL = /^[\w.:/@+-]+(?: [\w.:/@+-]+){0,3}$/;
// "2027-01-01 16:33 UTC", "2026-04-10T09:00:00Z", a date alone, or a time of day (shown, not kept).
function detail(part, meta) {
  const s = part.trim();
  const time = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?)?\s*(UTC|Z|GMT)?$/i.exec(s);
  if (time) {
    const ms = Date.parse(time[1] + 'T' + (time[2] || '00:00') + (time[2] && !time[3] ? '' : 'Z'));
    if (Number.isFinite(ms)) { meta.at = ms; return true; }
  }
  if (/^\d{1,2}:\d{2}(?::\d{2})?\s*(?:[AP]\.?M\.?)?$/i.test(s)) return true;
  const effort = /^(\S{1,20}) effort$/i.exec(s);
  if (effort) { meta.effort = effort[1].toLowerCase(); return true; }
  if (!meta.model && s.length <= 60 && MODEL.test(s)) { meta.model = s; return true; }
  return false;
}
// A speaker and what the label says about the reply: "Claude", "Claude (pasted)",
// "Claude (Opus 4.6)", "Codex · gpt-6.3-astra · ultra effort", "You · 2027-01-01 16:33 UTC".
function speaker(raw, ids) {
  const parts = String(raw).trim().replace(/^\*\*(.+)\*\*$/, '$1').trim().split(/\s+·\s+/);
  let name = parts.shift();
  const meta = {};
  const paren = /^(.+?)\s*\(([^()]{1,60})\)$/.exec(name);
  if (paren) {
    name = paren[1];
    if (/^pasted$/i.test(paren[2].trim())) meta.manual = true; else parts.unshift(paren[2]);
  }
  name = name.trim();
  const user = USER.test(name), id = user ? '' : ids.get(name.toLowerCase());
  if (!user && !id) return null;
  if (!parts.every(p => detail(p, meta))) return null;
  if (user) return meta.model || meta.effort || meta.manual ? null : { role: 'user', ...(meta.at && { at: meta.at }) };
  return { role: 'assistant', id, ...meta };
}
const TURN = /^Turn \d+ • You$/;
const HANDOFF_END = /^(?:Conversation so far|Excerpts of earlier turns \(incomplete, \d+ omitted\))$/;
function marker(line, ids, layout, cur) {
  if (layout === 'turns') {
    if (TURN.test(line)) return { role: 'user' };
    if (line === 'Current request from the user') return { role: 'user', request: true };
    if (HANDOFF_END.test(line)) return { kind: 'end' };
    // The assistant's name on its own line, once per turn.
    if (cur?.role === 'user' && !cur.request && line.trim()) {
      const head = speaker(line, ids);
      return head?.role === 'assistant' ? head : null;
    }
    return null;
  }
  if (layout === 'headings') {
    const m = /^#{2,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) {
      const name = m[1].replace(/^\*\*(.+)\*\*$/, '$1').trim();
      if (/^pinned notes$/i.test(name)) return { kind: 'notes' };
      const file = /^File snapshot · (.+)$/.exec(name);
      if (file) return { kind: 'file', name: file[1].trim() };
      return speaker(name.replace(/\s+said:?$/i, '').replace(/:$/, ''), ids);
    }
    const said = /^\s*(?:\*\*)?(.{1,40}?) said:(?:\*\*)?\s*$/i.exec(line);
    return said ? speaker(said[1], ids) : null;
  }
  const m = /^\s*(?:\*\*([^*:\n]{1,40}):\*\*|\*\*([^*:\n]{1,40})\*\*:|([A-Za-z][\w .()-]{0,39}):)(?:\s(.*))?$/.exec(line);
  const head = m && speaker(m[1] || m[2] || m[3], ids);
  return head && { ...head, first: m[4] || '' };
}
// The work line Maxwell adds after a reply in its handoffs and exports.
function workLine(text) {
  const m = /\n*\[Work done in the project\] ([^\n]+)\s*$/.exec(text);
  if (!m) return { answer: text };
  const activity = {};
  for (const part of m[1].split(/\.\s+(?=(?:Files changed|File edits|Commands run): )/)) {
    let x;
    if ((x = /^Files changed: (.+?)(?: \(\+\d+ more\))?\.?$/.exec(part))) activity.files = x[1].split(', ').filter(Boolean).slice(0, 200);
    else if ((x = /^File edits: (\d+)\.?$/.exec(part))) activity.edits = Number(x[1]);
    else if ((x = /^Commands run: (\d+)\.?$/.exec(part))) activity.commands = Number(x[1]);
    else return { answer: text };
  }
  return { answer: text.slice(0, m.index).trimEnd(), activity };
}
// What comes before the first turn of a handoff: its instruction, pinned notes and file snapshots.
function handoffLead(lines) {
  const out = { notes: [], files: [], rest: [] };
  let into = out.rest, file = null;
  for (const line of lines) {
    if (file) {
      if (line === 'End of snapshot') { out.files.push({ name: file.name, text: file.lines.join('\n').trim() }); file = null; into = out.rest; }
      else file.lines.push(line);
      continue;
    }
    const snap = /^Reference file snapshot ("(?:[^"\\]|\\.)*")$/.exec(line);
    if (snap) { let name; try { name = JSON.parse(snap[1]); } catch { name = snap[1]; } file = { name, lines: [] }; continue; }
    if (line === 'Pinned by the user') { into = out.notes; continue; }
    if (/^Summary of turns 1 to \d+, written by /.test(line)) into = out.rest;
    if (line.startsWith('Continue the same conversation. Answer the current request at the end.')) continue;
    into.push(line);
  }
  if (file) out.rest.push('Reference file snapshot ' + JSON.stringify(file.name), ...file.lines);
  return { notes: out.notes.join('\n').trim(), files: out.files.filter(f => f.text), rest: out.rest.join('\n').trim() };
}
function readTranscript(input, layout, fallbackTitle, at, ids) {
  const lines = input.split(/\r?\n/);
  // A fence that never closes is text, so it cannot hide the turns after it.
  const loose = new Set();
  for (let tries = 0; tries < 50; tries++) {
    const blocks = [], lead = [];
    let fence = '', open = -1, title = '', cur = null;
    lines.forEach((line, i) => {
      const mark = loose.has(i) ? null : /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
      if (mark && (!fence || (mark[0] === fence[0] && mark.length >= fence.length && !line.trim().slice(mark.length).trim()))) {
        if (fence) fence = ''; else { fence = mark; open = i; }
      } else if (!fence) {
        const head = marker(line, ids, layout, cur);
        if (head?.kind === 'end') { cur = null; return; }
        if (head) {
          blocks.push(cur = { ...head, lines: head.first ? [head.first] : [] });
          return;
        }
        if (!blocks.length && !title && layout !== 'turns' && /^#\s+\S/.test(line)) { title = line.replace(/^#\s+/, '').trim(); return; }
      }
      (cur ? cur.lines : blocks.length ? [] : lead).push(line);
    });
    if (fence) { loose.add(open); continue; }
    return build(blocks, lead, layout, title || fallbackTitle, at);
  }
  return null;
}
function build(blocks, leadLines, layout, title, at) {
  const text = b => b.lines.join('\n').trim();
  const said = blocks.filter(b => b.role && text(b));
  if (!said.some(b => b.role === 'user') || !said.some(b => b.role === 'assistant')) return null;
  let lead = { notes: '', files: [], rest: leadLines.join('\n').trim() };
  if (layout === 'turns') lead = handoffLead(leadLines);
  const turns = [];
  let leadUsed = false;
  for (const b of said) {
    const body = text(b);
    const last = turns.at(-1);
    if (b.role === 'user') {
      if (last && !last.answer && !last.lead) last.question += '\n\n' + body;
      else turns.push({ question: body, answer: '', id: 'imported', at: b.at || at });
      continue;
    }
    let turn = last;
    if (!turn) {
      turn = { question: lead.rest || REPLY_FIRST, answer: '', id: b.id, at: b.at || at, lead: true };
      leadUsed = true;
      turns.push(turn);
    }
    const { answer, activity } = workLine(body);
    turn.id = b.id;
    turn.answer += (turn.answer ? '\n\n' : '') + answer;
    for (const k of ['model', 'effort', 'manual']) if (b[k]) turn[k] = b[k];
    if (activity) turn.activity = activity;
  }
  for (const t of turns) delete t.lead;
  if (lead.rest && !leadUsed) turns.unshift({ question: BEFORE_FIRST, answer: lead.rest, id: 'imported', at: turns[0].at });
  const chat = { title: String(title || turns[0].question).trim().replace(/\s+/g, ' ').slice(0, 100) || TRANSCRIPT_QUESTION, turns };
  const notes = [lead.notes, ...blocks.filter(b => b.kind === 'notes').map(text)].filter(Boolean).join('\n\n');
  if (notes) chat.notes = notes.slice(0, 8000);
  const files = [...lead.files, ...blocks.filter(b => b.kind === 'file' && text(b)).map(b => ({ name: b.name, text: text(b) }))];
  if (files.length) chat.files = files;
  return chat;
}
function textTranscript(input, fallbackTitle = '', at = Date.now()) {
  const ids = speakers();
  const layouts = input.split(/\r?\n/).some(line => TURN.test(line)) ? ['turns', 'headings', 'colon'] : ['headings', 'colon'];
  for (const layout of layouts) {
    const chat = readTranscript(input, layout, fallbackTitle, at, ids);
    if (chat) return chat;
  }
  return null;
}
// File snapshots go back into the chat's files while they fit the attach limits;
// the rest stay readable as reference turns.
function placeFiles(existing, files, at = Date.now()) {
  const kept = [], turns = [];
  let count = existing.length, size = existing.reduce((n, f) => n + String(f.text || '').length, 0);
  for (const f of files || []) {
    const name = String(f.name).slice(0, 200);
    if (count < FILE_COUNT && size + f.text.length <= FILE_CHARS) {
      kept.push({ name, text: f.text, uuid: randomUUID(), at });
      count++; size += f.text.length;
    } else turns.push({ question: 'File snapshot · ' + name, answer: f.text, id: 'imported', at });
  }
  return { files: kept, turns };
}
// The assistant an imported chat continues with: the one that wrote its last reply,
// or the Maxwell assistant for the site it came from.
const CONTINUE = { openai: 'codex', chatgpt: 'codex', anthropic: 'claude', xai: 'grok', gemini: 'antigravity', googleai: 'antigravity' };
function continueWith(turns, fallback) {
  const { agents } = require('./core.cjs');
  for (let i = turns.length - 1; i >= 0; i--) {
    const id = turns[i].answer ? turns[i].id : '';
    if (agents.includes(id) && !/^acp\d$/.test(id)) return id;
    if (CONTINUE[id]) return CONTINUE[id];
  }
  return fallback;
}
const isBlob = t => t?.question === TRANSCRIPT_QUESTION && t.id === 'imported' && typeof t.answer === 'string';
// Chats imported before transcripts were split hold the whole file in one turn, which
// every later handoff cut to an excerpt. Split them in place when the file reads as a
// conversation, keeping any turns added since. One cut short on import is left alone.
function splitImported(chat) {
  const first = chat?.turns?.[0];
  if (!isBlob(first) || first.answer.includes(SHORTENED_MARK)) return false;
  const parsed = textTranscript(first.answer.trim(), chat.title, Number.isFinite(first.at) ? first.at : Date.now());
  if (!parsed) return false;
  chat.files = Array.isArray(chat.files) ? chat.files : [];
  const placed = placeFiles(chat.files, parsed.files, first.at);
  chat.files.push(...placed.files);
  chat.turns = [...parsed.turns, ...placed.turns, ...chat.turns.slice(1)];
  if (parsed.notes && !chat.notes) chat.notes = parsed.notes;
  return true;
}

// at: the time given to a text transcript's turns that carry none (Bring everything in
// passes the file's modified time, so the same file always reads the same).
function parseChats(text, filename = '', { at = Date.now() } = {}) {
  const input = string(text).trim();
  if (!input || input.includes('\0')) throw Error('Choose a nonempty UTF-8 text file.');
  let chats;
  if (/\.(jsonl|ndjson)$/i.test(filename)) chats = [session(input)];
  else if (/\.json$/i.test(filename) || /^(?:\{|\[\s*(?:\{|\[|"|\]))/.test(input)) chats = fromJson(parseJson(input));
  else {
    if (filename && !/\.(md|markdown|txt)$/i.test(filename)) unsupported();
    const name = string(filename).split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
    chats = [textTranscript(input, name, at) || { title: name.slice(0, 100) || TRANSCRIPT_QUESTION,
      turns: [{ question: TRANSCRIPT_QUESTION, answer: input, id: 'imported', at }] }];
  }
  const visibleChats = chats.filter(Boolean);
  if (!visibleChats.length) throw Error('No visible chat text found. Select a main session or text transcript.');
  return visibleChats;
}

module.exports = { parseChats, sessionParser, conversation, claudeLine, codexLine, grokLine, textTranscript, placeFiles, continueWith, splitImported, SHORTENED_MARK };
