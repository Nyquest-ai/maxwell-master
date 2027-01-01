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
  const [chat] = parseChats('# Header\n\nUser: Hi\nBot: Hi!', 'C:\\Private\\History.md');
  assert.equal(chat.title, 'History');
  assert.equal(chat.turns.length, 1);
  assert.equal(chat.turns[0].id, 'imported');
  assert.equal(chat.turns[0].answer, '# Header\n\nUser: Hi\nBot: Hi!');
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
  assert.deepEqual([chat.turns[3].question, chat.turns[3].answer, chat.turns[3].id], ['File snapshot · PLAN.md', '# Plan\n\n- ship', 'imported']);
  assert.equal(chat.turns.length, 4);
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
