// Turns the AI answer into a list of items and a list of images to find or create
const { rework, approve, draft, item, fresh } = input.job;
const { task, brief, usage, trouble } = input.prep;
if (!approve && !input.prep.runs.length) return { task, items: [], changed: [], usage, brief, trouble, notes: [], stock: [], ai: [] };
const r = approve ? null : input.answers[0].body;
let data;
if (r) {
  const out = (r.output || []).filter(o => o.type === 'message').pop();
  if (!out || r.status !== 'completed') throw new Error('Тексты не готовы: ' + r.status);
  // The author's own text is left untouched, including punctuation
  data = JSON.parse(task.textMode === 'exact' ? out.content[0].text : out.content[0].text.replace(/—/g, '–'));
  usage.push({ step: rework ? 'rework' : 'write', in: r.usage.input_tokens, cached: r.usage.input_tokens_details.cached_tokens, out: r.usage.output_tokens, searches: 0 });
}
const noAi = brief.category !== 'general';
const inputs = Object.fromEntries(task.inputs.map(m => [m.id, m]));
const usable = m => m && (m.kind === 'image' || m.kind === 'video');
// Photo rules are enforced here, not only in the prompt
const check = v => {
  const x = { source: v.source, materialId: v.material_id, query: v.stock && v.stock.query, stock: v.stock, prompt: v.ai_prompt };
  if (x.source === 'own' && !usable(inputs[x.materialId])) x.source = 'missing';
  if (x.source === 'ai' && noAi) { x.source = x.query && !brief.specific_object ? 'stock' : 'missing'; }
  if (x.source === 'stock' && (brief.specific_object || !x.query)) x.source = 'missing';
  if (task.visual === 'own' && x.source !== 'own') x.source = 'missing';
  return x;
};
const pad = n => String(n).padStart(2, '0');
const frames = (list, prefix, type, label) => list.map((c, i) => ({
  id: prefix + (i + 1), type, kind: 'frame', label: label + ' ' + (i + 1), content: c, visual: check(c.visual),
  number: pad(i + 1) + ' / ' + pad(list.length),
}));
const make = {
  ig_post: c => [{ id: 'ig', kind: 'post', label: 'Пост Instagram', content: c, visual: check(c.visual) }],
  fb_post: c => [{ id: 'fb', kind: 'text', label: 'Пост Facebook', content: c }],
  tg_post: c => [{ id: 'tg', kind: 'tg', label: 'Пост Telegram', content: c, clips: c.visuals.slice(0, 10).map(check) }],
  ig_carousel: c => [{ id: 'car', kind: 'text', label: 'Подпись карусели', content: { text: c.text } }].concat(frames(c.slides, 'car', 'carousel', 'Слайд')),
  ig_stories: c => frames(c, 'st', 'story', 'Story'),
  ig_reel: c => [{ id: 'reel', type: 'reel', kind: 'reel', label: 'Reels', content: c, clips: c.clips.map(x => check(x.visual)) }],
};
let items, changed;
if (approve) {
  items = changed = task.items;
} else if (rework) {
  const next = Object.assign({}, item, { content: data.item });
  // If the image was not part of the request, keep the previous one: the program stores it for 7 days
  const before = [item.visual].concat(item.clips || []).filter(v => v && v.src && (fresh || v.source === 'stock'));
  const keep = v => {
    const old = before.find(b => b.source === v.source && b.query === v.query && b.prompt === v.prompt);
    return old ? Object.assign(v, { src: old.src, credit: old.credit, focusX: old.focusX, focusY: old.focusY }) : v;
  };
  if (data.item.visual) next.visual = keep(check(data.item.visual));
  if (data.item.clips) next.clips = data.item.clips.map(x => keep(check(x.visual)));
  if (data.item.visuals) next.clips = data.item.visuals.slice(0, 10).map(x => keep(check(x)));
  items = task.items.map(i => i.id === item.id ? next : i);
  changed = [next];
} else {
  items = [].concat(...task.formats.map(f => make[f](data[f])));
  changed = items;
}
// Checks for approval: words that are not in the author's text, and repeated scenes
const notes = [];
const plain = t => String(t || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, ' ').trim();
if (rework) task.remarks = (task.remarks || []).concat(input.job.note || '');
if (draft && task.textMode === 'exact') {
  const source = ' ' + plain([task.topic].concat(task.remarks || []).join(' ')) + ' ';
  const own = t => !plain(t) || source.includes(' ' + plain(t) + ' ');
  const added = changed.filter(i => [i.content].concat(i.content.clips || []).some(c => ![c.text, c.title, c.subtitle, c.body].every(own)));
  if (added.length) notes.push('⚠️ Здесь есть слова не из вашего текста: ' + added.map(i => i.label).join(', '));
}
if (draft) {
  const scene = v => v && v.source === 'own' && (((brief.materials || []).find(m => m.id === v.materialId) || {}).scene || v.materialId);
  for (const [type, name] of [['story', 'Stories'], ['carousel', 'карусели']]) {
    const seen = {};
    for (const i of items.filter(x => x.type === type)) { const s = scene(i.visual); if (s) (seen[s] = seen[s] || []).push(i.label.replace(/\D+/, '')); }
    for (const [s, n] of Object.entries(seen)) if (n.length > 1) notes.push('⚠️ Похожие снимки в ' + name + ', кадры ' + n.join(' и ') + ': ' + s);
  }
  return { task, items, changed: changed.map(i => i.id), usage, brief, trouble, notes, stock: [], ai: [] };
}
const visuals = [];
const words = c => [c.title, c.subtitle, c.body].filter(Boolean).join('. ') || String(c.text || '').slice(0, 300);
for (const i of changed) (i.clips || [i.visual]).forEach((v, n) => {
  if (!v || v.src || (v.source !== 'stock' && v.source !== 'ai')) return;
  const same = visuals.find(x => x.source === v.source && x.text === (v.source === 'ai' ? v.prompt : v.query));
  v.key = same ? same.key : 'v' + i.id + '_' + n;
  if (!same) visuals.push({ key: v.key, source: v.source, text: v.source === 'ai' ? v.prompt : v.query, stock: v.stock, words: words(i.content.clips ? i.content.clips[n] : i.content) });
});
const shots = visuals.filter(v => v.source === 'stock').map(v => ({ key: v.key, text: v.words, place: v.stock.place, city: v.stock.city,
  show: v.stock.must_show, query: v.stock.query, broad: v.stock.broad_query }));
// Fallback set of city views, used when the archive has no photo of the exact place
const city = shots.map(s => s.city).find(Boolean);
if (city) shots.push({ key: 'pool', text: '', place: '', city, show: '', query: city + ' old town', broad: city + ' beach', more: city + ' casco antiguo' });
return { task, items, changed: changed.map(i => i.id), usage, brief, trouble, notes,
  stock: shots.length ? [{ shots, body: JSON.stringify({ items: shots.map(s => ({ id: s.key, type: 'search', token: 'OPENVERSE_TOKEN', queries: [s.query, s.broad, s.more].filter(Boolean) })) }) }] : [],
  ai: visuals.filter(v => v.source === 'ai').map(v => ({ key: v.key, body: JSON.stringify({
    model: 'gpt-image-2.6-flare', prompt: v.text + ' Photorealistic, natural light, no text, no logos. Main subject in the upper half, calm darker lower third.',
    size: '1024x1536', quality: 'medium', output_format: 'jpeg',
  }) })) };
