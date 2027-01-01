// Collects the task, the client profile and the list of files to download from Telegram
const task = JSON.parse(input.task);
const rows = (input.records || []).filter(r => r && r.data);
const profile = rows.find(r => r.type === 'client');
if (!profile) throw new Error('Нет профиля клиента: ' + task.client);
const client = JSON.parse(profile.data);
const samples = rows.filter(r => r.type === 'sample').map(r => r.data);
const rework = input.mode === 'rework', approve = input.mode === 'approve', create = !rework && !approve;
// Texts first: images are made only after approval
const draft = create || (rework && task.stage === 'text');
if (rework && input.files) task.inputs = task.inputs.concat(JSON.parse(input.files));
const item = rework ? task.items.find(i => i.id === input.itemId) : null;
if (rework && !item) throw new Error('Материал не найден: ' + input.itemId);
// A revision reuses the same storage, so finished images are not created again. It lives for 7 days
const fresh = Date.now() - new Date(task.date) < 6 * 864e5;
// The original list is kept separately: a retry reads the folder again
if (create) { task.source = task.source || task.inputs; task.inputs = task.source; }
const store = !create && fresh && task.store ? task.store : input.store;
let media = task.inputs.filter(m => m.fileId);
if (rework) {
  const added = input.files ? JSON.parse(input.files).map(f => f.id) : [];
  const used = [item.visual].concat(item.clips || []).filter(Boolean).map(v => v.materialId);
  media = media.filter(m => (!draft && used.includes(m.id)) || added.includes(m.id));
}
if (approve && fresh) media = [];
// For a new set: small copies of photos and video frames for the AI to look at
const previews = !create ? [] : task.inputs.filter(m => m.kind !== 'document' && (m.fileId || m.src)).map(m => ({
  id: m.id, type: 'preview', kind: m.kind, name: m.name || '', src: m.src || 'kvs://' + store + '/' + m.id + '.b64',
}));
return {
  task, client, samples, rework, approve, draft, item, store, fresh, note: input.note || '',
  files: media.map(m => ({ id: m.id, fileId: m.fileId, kind: m.kind })),
  previewRuns: previews.length ? [{ body: JSON.stringify({ store, items: previews }) }] : [],
  researchRuns: !create ? [] : [{ step: 'research' }],
  folder: task.date + ' ' + task.topic.replace(/[\\/:*?"<>|\n]/g, ' ').slice(0, 60),
};
