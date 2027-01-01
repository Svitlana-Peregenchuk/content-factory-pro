// Runs the bot and factory code outside Make, the way the "Make Code" module does: node make/test.js
const assert = require('assert'), fs = require('fs'), path = require('path');
const run = (file, input) => new Function('input', fs.readFileSync(path.join(__dirname, file), 'utf8'))(input);
const bodies = result => result.tg.map(x => [x.method, JSON.parse(x.body)]);

for (const file of fs.readdirSync(__dirname).filter(f => /^[bf]\d_/.test(f))) new Function('input', fs.readFileSync(path.join(__dirname, file), 'utf8'));

const chat = { chatId: 1, client: 'demo', date: '2027-01-01' };
const material = { messageId: 5, kind: 'text', text: 'Old town walk', date: '100' };

// A text message is stored as material
let r = run('b1_bot.js', { ...chat, message: { message_id: 5, text: 'Old town walk', date: 100 } });
assert.strictEqual(r.records[0].key, 'input:1:5');

// The menu button sends a poll with the formats
r = run('b1_bot.js', { ...chat, inputs: [material], message: { message_id: 6, text: 'Выбрать форматы' } });
assert.strictEqual(bodies(r)[0][0], 'sendPoll');

// A vote for the carousel is saved, then the "go" button creates a task and starts the factory
r = run('b1_bot.js', { ...chat, inputs: [material], vote: { option_ids: [0] } });
const state = r.records[0].fields.data;
assert.deepStrictEqual(JSON.parse(state).pick.formats, ['ig_carousel']);
r = run('b1_bot.js', { ...chat, inputs: [material], state, callback: { id: 'c', data: 'go|write|auto', message: { message_id: 7 } } });
assert.strictEqual(r.runs[0].mode, 'create');
const task = r.records.find(x => x.fields.type === 'task').fields.data;

// The factory prepares the task with the client profile from docs/data-store.md
const doc = fs.readFileSync(path.join(__dirname, '../docs/data-store.md'), 'utf8');
const profile = JSON.stringify(JSON.parse(doc.match(/```json\n([\s\S]*?)```/)[1]));
const job = run('f1_prepare.js', { task, mode: 'create', store: 'STORE', records: [{ type: 'client', data: profile }] });
assert.strictEqual(job.draft, true);
const request = JSON.parse(run('f2_research.js', { job, previews: [], files: [] }).body);
assert.strictEqual(request.tools[0].type, 'web_search');

// A published post is never sent twice
const post = { data: JSON.stringify({ publish: { id: 'p1', calls: [['sendMessage', { text: 'Hi' }]] } }), client: JSON.stringify({ channel: '@example' }), chatId: 1 };
assert.strictEqual(run('b2_publish.js', post).calls.length, 1);
assert.strictEqual(run('b2_publish.js', { ...post, kind: 'p1' }).calls.length, 0);

console.log('All checks passed');
