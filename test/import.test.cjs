'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseChats } = require('../src/import.cjs');

const at = Date.UTC(2026, 3, 10);
const timestamp = new Date(at).toISOString();
const json = data => parseChats(JSON.stringify(data), 'conversations.json');
const log = rows => parseChats('\ufeff' + rows.map(row => JSON.stringify({ timestamp, ...row })).join('\r\n'), 'session.jsonl');
const turn = (id, question = 'Question', answer = 'Answer') => ({ id, question, answer, at });
const block = text => ({ type: 'text', text });

test('ChatGPT follows the selected regeneration, keeping only visible text strings', () => {
  const node = (parent, role, parts, extra) => ({ parent, message: { author: { role }, create_time: at / 1000,
    content: { content_type: 'text', parts }, ...extra } });
  const mapping = {
    root: { parent: null, message: null },
    prompt: node('root', 'system', ['hidden']),
    memory: node('prompt', 'user', ['hidden'], { metadata: { is_user_system_message: true } }),
    q: node('memory', 'user', ['Question', { asset_pointer: 'hidden' }]),
    thought: node('q', 'assistant', ['hidden'], { channel: 'analysis' }),
    call: node('thought', 'assistant', ['hidden'], { recipient: 'tool' }),
    result: node('call', 'tool', ['hidden']),
    note: node('result', 'assistant', ['hidden'], { metadata: { is_visually_hidden_from_conversation: true } }),
    a: node('note', 'assistant', ['Answer'], { channel: 'final', recipient: 'all' }),
    unused: node('q', 'assistant', ['different branch'])
  };
  assert.deepEqual(json([{ title: 'Test', mapping, current_node: 'a' }]), [{ title: 'Test', turns: [turn('openai')] }]);
});

test('Claude web follows UUID links and drops tool and thinking blocks, even if text contains merged data', () => {
  const chat = { name: 'Claude', current_leaf_message_uuid: 'a', chat_messages: [
    { uuid: 'q', parent_message_uuid: '00000000-0000-4000-8000-000000000000', sender: 'human', text: 'Question', created_at: timestamp },
    { uuid: 'thought', parent_message_uuid: 'q', sender: 'assistant', content: [{ type: 'thinking', text: 'hidden' }], text: 'hidden' },
    { uuid: 'a', parent_message_uuid: 'thought', sender: 'assistant', content: [{ type: 'tool_result', text: 'hidden' }, block('Answer')] },
    { uuid: 'other', parent_message_uuid: 'q', sender: 'assistant', text: 'different branch' }
  ] };
  const old = { name: 'Old', chat_messages: [
    { sender: 'assistant', index: 2, text: 'Answer', content: [] },
    { sender: 'human', index: 1, text: 'Question', created_at: timestamp }
  ] };
  assert.deepEqual(json([chat, old]), [{ title: 'Claude', turns: [turn('claude')] }, { title: 'Old', turns: [turn('claude')] }]);
});

test('Codex legacy and paginated visible events, duplicate records and rollback', () => {
  const event = (type, props) => ({ type: 'event_msg', payload: { type, ...props } });
  const item = (type, text) => event('item_completed', { item: { type, content: [block(text)] } });
  const rows = [
    { type: 'session_meta', payload: { instructions: 'hidden' } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hidden' }] } },
    event('user_message', { message: 'Question', kind: 'plain' }),
    item('UserMessage', 'Question'),
    event('agent_message', { message: 'progress report', phase: 'commentary' }),
    event('agent_reasoning', { message: 'hidden' }),
    { type: 'response_item', payload: { type: 'function_call_output', output: 'hidden' } },
    event('agent_message', { message: 'Answer', phase: 'final_answer' }),
    event('task_complete', { last_agent_message: 'Answer' }),
    event('user_message', { message: 'undone' }),
    event('agent_message', { message: 'undone' }),
    event('thread_rolled_back', { num_turns: 1 }),
    item('UserMessage', 'Follow up'),
    item('Reasoning', 'hidden'),
    event('item_completed', { item: { type: 'AgentMessage', content: [{ type: 'Text', text: 'Yes' }] } })
  ];
  assert.deepEqual(log(rows), [{ title: 'Question', turns: [turn('codex'), turn('codex', 'Follow up', 'Yes')] }]);
});

test('Claude Code omits sidechains, control messages, hidden summary, tool results and thinking', () => {
  const row = (type, content, extra) => ({ type, message: { role: type, content }, ...extra });
  assert.deepEqual(log([
    row('user', 'hidden', { isMeta: true }),
    row('user', 'hidden', { isCompactSummary: true }),
    row('user', '<local-command-stdout>hidden</local-command-stdout>'),
    row('user', 'Question'),
    row('assistant', [block('hidden')], { isSidechain: true }),
    row('assistant', [block('hidden')], { agentId: 'helper' }),
    row('assistant', [{ type: 'tool_use', text: 'hidden' }]),
    row('user', [{ type: 'tool_result', content: 'hidden' }, block('hidden')]),
    row('assistant', [{ type: 'thinking', text: 'hidden' }, block('Answer')])
  ]), [{ title: 'Question', turns: [turn('claude')] }]);
});

test('Simple JSON message arrays and provider-labelled conversations preserve history and omit metadata', () => {
  const messages = [
    { role: 'developer', content: 'hidden' },
    { role: 'user', type: 'tool_result', content: 'hidden' },
    { role: 'assistant', isHidden: true, content: 'hidden' },
    { role: 'user', content: 'Question', timestamp: at },
    { role: 'assistant', content: [block('Answer')], reasoning: 'hidden' }
  ];
  assert.deepEqual(json(messages), [{ title: 'Question', turns: [turn('imported')] }]);
  assert.deepEqual(json({ conversations: [{ title: 'Test', provider: 'Nyquest', messages }] }),
    [{ title: 'Test', turns: [turn('nyquest')] }]);
});

test('Plain Markdown and text become one historical turn without exposing the directory', () => {
  const [chat] = parseChats('# Header\n\nSome notes, no speakers.', 'C:\\Private\\History.md');
  assert.equal(chat.title, 'History');
  assert.equal(chat.turns.length, 1);
  assert.equal(chat.turns[0].id, 'imported');
  assert.equal(chat.turns[0].answer, '# Header\n\nSome notes, no speakers.');
  // Name prefixes are a conversation (rc.9): they split into turns.
  const named = parseChats('# Header\n\nUser: Hi\nBot: Hi!', 'C:\\Private\\History.md')[0];
  assert.deepEqual([named.title, named.turns.map(t => [t.question, t.answer, t.id])], ['Header', [['Hi', 'Hi!', 'imported']]]);
  assert.equal(parseChats('A pasted conversation')[0].turns[0].answer, 'A pasted conversation');
  assert.equal(parseChats('[User] Message', 'chat.txt')[0].turns[0].answer, '[User] Message');
});

test('Malformed JSON, unrecognized content, tool-only sessions and ambiguous branches never become plain transcripts', () => {
  const fail = fn => assert.throws(fn, e => !e.message.includes('secret'));
  fail(() => parseChats('{secret', 'broken.json'));
  fail(() => parseChats('{"key":"secret"}', 'wrong.txt'));
  fail(() => parseChats('{"secret":false}\nnot-json', 'broken.jsonl'));
  fail(() => parseChats('secret', 'file.zip'));
  fail(() => parseChats('data\0secret', 'bad.txt'));
  fail(() => json([{ role: 'system', content: 'secret' }]));
  fail(() => json({ current_node: 'a', mapping: { a: { parent: 'a' } } }));
  fail(() => json({ current_node: 'missing', mapping: { a: { parent: null } } }));
  fail(() => json({ mapping: { a: { parent: null }, b: { parent: null } } }));
  fail(() => log([{ type: 'session_meta', payload: { source: { subagent: 'helper' } } }]));
  fail(() => log([{ type: 'response_item', payload: { role: 'user', content: 'secret' } }]));
});

test('A Maxwell Markdown export comes back as its turns, assistants, pinned notes and file snapshots', () => {
  const { markdown } = require('../src/core.cjs');
  const turns = [
    { question: 'Plan the release', answer: 'Here is the plan.\n\n## What I found\n\nTwo bugs.\n\n```md\n## You\nnot a turn: inside a code fence\n```', id: 'claude' },
    { question: 'Ship it', answer: 'Shipped.', id: 'codex' },
    { question: 'And the docs?', answer: 'Updated.', id: 'claude' }
  ];
  const text = markdown({ title: 'Release work', notes: 'Stay on main.', turns, files: [{ name: 'PLAN.md', text: '# Plan\n\n- ship' }] });
  const [chat] = parseChats(text, 'C:\\Users\\x\\Downloads\\Maxwell conversation.md');
  assert.equal(chat.title, 'Release work');
  assert.deepEqual(chat.turns.slice(0, 3).map(t => [t.question, t.answer, t.id]), turns.map(t => [t.question, t.answer, t.id]));
  assert.equal(chat.notes, 'Stay on main.');
  // File snapshots come back as files (rc.9), not as turns.
  assert.deepEqual(chat.files, [{ name: 'PLAN.md', text: '# Plan\n\n- ship' }]);
  assert.equal(chat.turns.length, 3);
});

test('Other conversation layouts split into turns; loose text and other headings stay as they are', () => {
  const chatgpt = parseChats('You said:\nWhat is 2+2?\nChatGPT said:\n4.\nYou said:\nAnd 3+3?\nChatGPT said:\n6.', 'copied.txt')[0];
  assert.deepEqual(chatgpt.turns.map(t => [t.question, t.answer, t.id]), [['What is 2+2?', '4.', 'chatgpt'], ['And 3+3?', '6.', 'chatgpt']]);
  assert.equal(chatgpt.title, 'copied');
  const generic = parseChats('## User\n\nHi\n\n## Assistant\n\nHello\n\n### Details\n\nmore', 'chat.md')[0];
  assert.deepEqual(generic.turns.map(t => [t.question, t.answer, t.id]), [['Hi', 'Hello\n\n### Details\n\nmore', 'imported']]);
  // A question with no answer, or headings that are not speakers, are not a conversation.
  assert.equal(parseChats('## You\n\nonly a question', 'q.md')[0].turns[0].question, 'Imported transcript');
  assert.equal(parseChats('# Notes\n\n## Summary\n\ntext\n\n## Claude\n\n', 'n.md')[0].turns[0].question, 'Imported transcript');
  const fenced = '```\n## You\nHi\n## Claude\nHello\n```';
  assert.equal(parseChats(fenced, 'f.md')[0].turns[0].answer, fenced, 'headings inside a code fence are text');
});

// rc.9: text imports keep every turn, who wrote it and what Maxwell knew about it.
const pairs = chat => chat.turns.map(t => [t.question, t.answer, t.id]);

test('A Maxwell export round-trips its times, models, effort, pasted replies and work done', () => {
  const { markdown } = require('../src/core.cjs');
  const when = Date.UTC(2027, 0, 1, 16, 33);
  const turns = [
    { question: 'Fix the updater', answer: 'Fixed.', id: 'claude', at: when, model: 'claude-opus-5-5', effort: 'high',
      activity: { files: ['src/master-selfupdate.cjs', 'test/master-selfupdate.test.cjs'], commands: 12 } },
    { question: 'Review it', answer: 'Looks right.', id: 'codex', at: when + 60000, model: 'gpt-6.3-astra', effort: 'ultra', manual: true },
    { question: 'Anything else?', answer: 'No.', id: 'antigravity', at: when + 120000, activity: { edits: 3 } }
  ];
  const [chat] = parseChats(markdown({ title: 'Updater', notes: '', turns, files: [] }), 'Updater.md');
  assert.deepEqual(chat.turns.map(({ question, answer, id, at, model, effort, manual, activity }) => ({ question, answer, id, at, model, effort, manual, activity })),
    turns.map(({ question, answer, id, at, model, effort, manual, activity }) => ({ question, answer, id, at, model, effort, manual, activity })));
});

test('Headings of any level, names with a model or time, and "said:" lines in any case split turns', () => {
  const md = parseChats('#### You said:\n\nHello\n\n##### ChatGPT said:\n\nHi there\n\n## Claude Code\n\nFrom Claude Code\n\n## User\n\nNext\n\n### Claude (Opus 4.6)\n\nOpus reply\n\n## You · 10:42 AM\n\nLast\n\n## Codex (gpt-6.3-astra) · 2026-12-31 09:00 UTC\n\nDone', 'web.md')[0];
  assert.deepEqual(pairs(md), [['Hello', 'Hi there\n\nFrom Claude Code', 'claude'], ['Next', 'Opus reply', 'claude'], ['Last', 'Done', 'codex']]);
  assert.equal(md.turns[1].model, 'Opus 4.6');
  assert.equal(md.turns[2].model, 'gpt-6.3-astra');
  const said = parseChats('you said:\nOne\nclaude said:\nTwo\n**You said:**\nThree\n**Gemini said:**\nFour', 'copied.txt')[0];
  assert.deepEqual(pairs(said), [['One', 'Two', 'claude'], ['Three', 'Four', 'gemini']]);
  // A heading that only starts with a speaker's name is text.
  const text = parseChats('## You\n\nQ\n\n## Claude\n\nA\n\n## Claude · what I found in the logs today\n\nstill the answer', 'x.md')[0];
  assert.deepEqual(pairs(text), [['Q', 'A\n\n## Claude · what I found in the logs today\n\nstill the answer', 'claude']]);
});

test('Name prefixes split turns, but only when no heading layout is there', () => {
  const chat = parseChats('Human: What is 2+2?\nIt matters.\n\nAssistant: 4.\n\n**You:** And 3+3?\n**Claude:** 6.\nUser: Thanks\nChatGPT: Welcome', 'log.txt')[0];
  assert.deepEqual(pairs(chat), [['What is 2+2?\nIt matters.', '4.', 'imported'], ['And 3+3?', '6.', 'claude'], ['Thanks', 'Welcome', 'chatgpt']]);
  // In a heading transcript, a "You:" line inside an answer is part of the answer.
  const headed = parseChats('## You\n\nWrite a dialogue\n\n## Claude\n\nYou: hi\nMe: hello', 'd.md')[0];
  assert.deepEqual(pairs(headed), [['Write a dialogue', 'You: hi\nMe: hello', 'claude']]);
  assert.equal(parseChats('Note: remember this\nTodo: that', 'n.txt')[0].turns[0].question, 'Imported transcript');
});

test('Maxwell handoff text (Copy text) comes back as its turns, notes, snapshots and work done', () => {
  const { packet } = require('../src/core.cjs');
  const chat = { id: 'claude', notes: 'Stay on main.', files: [{ name: 'PLAN.md', text: '# Plan\n- ship' }], turns: [
    { question: 'Build it', answer: 'Built.', id: 'codex', at: 1, activity: { files: ['a.cjs'], commands: 2 } },
    { question: 'Test it', answer: 'Tests pass.', id: 'claude', at: 2 },
    { question: 'Pasted one', answer: 'From the web.', id: 'claude', at: 3, manual: true }] };
  const text = 'Use project commands only as needed.\n\n' + packet(chat, 'What next?').prompt;
  const [back] = parseChats(text, 'handoff.txt');
  assert.deepEqual(pairs(back), [
    ['(Text before the first message of the imported transcript)', 'Use project commands only as needed.', 'imported'],
    ['Build it', 'Built.', 'codex'], ['Test it', 'Tests pass.', 'claude'], ['Pasted one', 'From the web.', 'claude'], ['What next?', '', 'imported']]);
  assert.deepEqual(back.turns[1].activity, { files: ['a.cjs'], commands: 2 });
  assert.equal(back.turns[3].manual, true);
  assert.equal(back.notes, 'Stay on main.');
  assert.deepEqual(back.files, [{ name: 'PLAN.md', text: '# Plan\n- ship' }]);
});

test('An unclosed code fence is text, and text or a reply before the first question is kept', () => {
  const open = parseChats('## You\n\nSee this:\n```js\nconst a = 1;\n\n## Claude\n\nThat line is fine.\n\n## You\n\nThanks', 'o.md')[0];
  assert.deepEqual(pairs(open), [['See this:\n```js\nconst a = 1;', 'That line is fine.', 'claude'], ['Thanks', '', 'imported']]);
  const first = parseChats('Exported 1 Jan\n\nClaude said:\nHow can I help?\nYou said:\nFix it\nClaude said:\nFixed.', 'c.txt')[0];
  assert.deepEqual(pairs(first), [['Exported 1 Jan', 'How can I help?', 'claude'], ['Fix it', 'Fixed.', 'claude']]);
  const bare = parseChats('Claude said:\nHow can I help?\nYou said:\nFix it\nClaude said:\nFixed.', 'c.txt')[0];
  assert.equal(bare.turns[0].question, '(The imported transcript starts with this reply.)');
  const lead = parseChats('Skip to content\n\nYou said:\nHi\nChatGPT said:\nHello', 'c.txt')[0];
  assert.deepEqual(pairs(lead), [['(Text before the first message of the imported transcript)', 'Skip to content', 'imported'], ['Hi', 'Hello', 'chatgpt']]);
});

test('A chat imported as one block is split in place, keeping the turns added since', () => {
  const { splitImported, SHORTENED_MARK } = require('../src/import.cjs');
  const blob = '# review maxwell\n\n## You\n\nreview maxwell and plan\n\n## Claude\n\nHere is the plan.\n\n## You\n\nok we now operate in master\n\n## Claude\n\nSaved.\n\n## File snapshot · notes.md\n\nkeep this';
  const chat = { title: 'review maxwell', notes: '', files: [], turns: [
    { question: 'Imported transcript', answer: blob, id: 'imported', at: 100 },
    { question: 'how come no dials', answer: 'Because…', id: 'claude', at: 200 }] };
  assert.equal(splitImported(chat), true);
  assert.deepEqual(pairs(chat), [['review maxwell and plan', 'Here is the plan.', 'claude'], ['ok we now operate in master', 'Saved.', 'claude'], ['how come no dials', 'Because…', 'claude']]);
  assert.deepEqual(chat.turns.map(t => t.at), [100, 100, 200]);
  assert.deepEqual(chat.files.map(f => [f.name, f.text]), [['notes.md', 'keep this']]);
  assert.equal(splitImported(chat), false, 'once only');
  // Loose text, and a block cut short on import, stay as they are.
  const loose = { title: 'x', turns: [{ question: 'Imported transcript', answer: 'just notes', id: 'imported', at: 1 }] };
  assert.equal(splitImported(loose), false);
  const cut = { title: 'x', turns: [{ question: 'Imported transcript', answer: blob + '\n\n' + SHORTENED_MARK + ' The full text is in the original session.]', id: 'imported', at: 1 }] };
  assert.equal(splitImported(cut), false);
  assert.equal(cut.turns.length, 1);
});

test('Opening a profile splits chats imported as one block and keeps Bring everything in counts right', () => {
  const { initial, restore } = require('../src/core.cjs');
  const db = initial();
  const chat = db.threads[0];
  chat.turns = [{ question: 'Imported transcript', answer: '## You\n\nQ1\n\n## Codex\n\nA1\n\n## You\n\nQ2\n\n## Claude\n\nA2', id: 'imported', at: 5 }];
  db.gathered = { 'web:x': { uuid: chat.uuid, size: 1, mtime: 1, turns: 1 } };
  restore(db);
  assert.deepEqual(pairs(db.threads[0]), [['Q1', 'A1', 'codex'], ['Q2', 'A2', 'claude']]);
  assert.equal(db.gathered['web:x'].turns, 2);
});

test('An imported chat continues with the assistant that wrote its last reply', () => {
  const { continueWith } = require('../src/import.cjs');
  assert.equal(continueWith([{ id: 'codex', answer: 'a' }, { id: 'claude', answer: 'b' }], 'codex'), 'claude');
  assert.equal(continueWith([{ id: 'chatgpt', answer: 'a' }, { id: 'imported', answer: '' }], 'claude'), 'codex');
  assert.equal(continueWith([{ id: 'gemini', answer: 'a' }], 'claude'), 'antigravity');
  assert.equal(continueWith([{ id: 'imported', answer: 'a' }], 'claude'), 'claude');
});
