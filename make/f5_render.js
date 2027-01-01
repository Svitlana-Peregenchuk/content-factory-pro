// Prepares the job for the content-factory-render Actor
const { client, store, draft } = input.job;
const { task, items, changed, brief } = input.plan;
if (draft) return { missing: [], credits: [], found: {}, usage: input.plan.usage, check: { verified: [], textOnly: [] }, runs: [] };
const found = {}, credits = [];
const taken = new Set();
for (const v of input.ai || []) found[v.key] = { src: 'kvs://' + store + '/' + v.key + '.b64' };
// The AI picks a photo and the code verifies it: the archive caption must name the place, or at least the city
const plain = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9а-я]+/g, ' ');
const small = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'the', 'of', 'and', 'en', 'san', 'santa', 'plaza', 'calle', 'square', 'street', 'iglesia', 'church']);
const names = (text, name) => {
  const all = plain(name).split(' ').filter(w => w.length > 1), main = all.filter(w => !small.has(w));
  return all.length > 0 && (main.length ? main : all).every(w => (' ' + plain(text) + ' ').includes(' ' + w + ' '));
};
const verified = [], unproven = [];
for (const s of input.stock || []) {
  const out = ((s.answer && s.answer.output) || []).filter(o => o.type === 'message').pop();
  const picks = out && s.answer.status === 'completed' ? JSON.parse(out.content[0].text).picks : [];
  if (s.answer && s.answer.usage) input.plan.usage.push({ step: 'photo_check', in: s.answer.usage.input_tokens, cached: s.answer.usage.input_tokens_details.cached_tokens, out: s.answer.usage.output_tokens, searches: 0 });
  for (const shot of s.shots.filter(x => x.key !== 'pool')) {
    const options = [];
    for (const p of (picks.find(x => x.key === shot.key) || { ranked: [] }).ranked) {
      const photo = (s.shots.find(x => x.key === p.from) || shot).found.find(f => f.n === p.n);
      if (!photo || taken.has(photo.page)) continue;
      const label = photo.title + ' ' + photo.about;
      const exact = p.match === 'exact' && shot.place && names(label, shot.place) && names(label, shot.city);
      if (exact || (p.match === 'general' && names(label, shot.city))) options.push({ photo, p, exact });
    }
    const best = options.find(o => o.exact) || options[0];
    if (!best) { unproven.push(shot.key); continue; }
    const { photo, p, exact } = best;
    taken.add(photo.page);
    found[shot.key] = { src: photo.url, focusX: p.focus_x, focusY: p.focus_y, credit: [shot.place && !exact ? 'Общий вид города' : '',
      photo.license ? 'Фото: ' + (photo.author || 'автор не указан').slice(0, 50) + ', ' + photo.license : ''].filter(Boolean).join('. ') };
    verified.push({ key: shot.key, exact: !!exact, place: exact ? shot.place : shot.city, seen: p.reason, page: photo.page });
    credits.push({ must: !!photo.license, text: (photo.author || 'автор не указан') + ', ' + (photo.license || 'свободное использование') + ': ' + photo.page });
  }
}
const mats = Object.fromEntries((brief.materials || []).map(m => [m.id, m]));
const inputs = Object.fromEntries(task.inputs.map(m => [m.id, m]));
const source = v => {
  if (!v) return null;
  if (v.source === 'own') {
    const m = inputs[v.materialId], d = mats[v.materialId] || {};
    return { src: m.src || 'kvs://' + store + '/' + m.id + '.b64', kind: m.kind, second: m.kind === 'video' ? d.best_start || 0 : undefined, focusX: d.focus_x, focusY: d.focus_y, best: d.best_start };
  }
  const f = v.src ? v : found[v.key];
  return f ? { src: f.src, kind: 'image', focusX: f.focusX, focusY: f.focusY, credit: f.credit } : null;
};
// Large text on the cover: the place from the topic. The client's signature only when the topic is about their region or has no place
const short = t => { const s = String(t || '').trim(); return s.length <= 16 ? s : ''; };
const brand = short(brief.masthead) || short(String(brief.place || '').split(',')[0]) || (brief.place ? '' : client.signature);
const render = [], missing = [], textOnly = [];
const frame = (i, s) => ({ id: i.id, type: i.type, image: s.src, second: s.second, focusX: s.focusX, focusY: s.focusY, credit: s.credit, title: i.content.title,
  subtitle: i.content.subtitle, body: i.content.body, number: i.number, brand, signature: brief.place || client.signature, logo: client.logo || '' });
for (const i of items.filter(x => changed.includes(x.id))) {
  if (i.kind === 'text') continue;
  if (i.kind === 'reel') {
    const clips = i.content.clips.map((c, n) => {
      const s = source(i.clips[n]);
      return s && { src: s.src, kind: s.kind, focusX: s.focusX, focusY: s.focusY, title: c.title, body: c.body, seconds: c.seconds, start: c.start || s.best || 0 };
    }).filter(Boolean);
    const lost = i.clips.map((v, n) => source(v) ? 0 : n + 1).filter(Boolean);
    if (lost.length && lost.some(n => i.clips[n - 1].source !== 'stock')) missing.push(i.label + (clips.length ? ' (фрагменты ' + lost.join(', ') + ')' : ''));
    if (clips.length) render.push({ id: i.id, type: 'reel', brand, sound: !!i.content.sound, clips });
    continue;
  }
  if (i.kind === 'tg') {
    const media = i.clips.map(source);
    if (!media.some(Boolean)) missing.push(i.label);
    media.forEach((s, n) => s && render.push(Object.assign({ id: i.id + '_' + (n + 1) }, s.kind === 'video'
      ? { type: 'reel', sound: true, clips: [{ src: s.src, kind: 'video', start: s.best || 0, seconds: 10, title: '', body: '' }] }
      : { type: 'carousel', image: s.src, focusX: s.focusX, focusY: s.focusY })));
    continue;
  }
  const s = source(i.visual);
  // The place in the photo was not confirmed: the slide goes out with text only, not with a view of somewhere else
  const wordsOnly = !s && i.kind === 'frame' && i.visual.source === 'stock';
  if (wordsOnly) { textOnly.push(i.label); render.push(frame(i, {})); continue; }
  if (!s) { missing.push(i.label); continue; }
  if (i.kind === 'post') { render.push({ id: i.id, type: 'carousel', image: s.src, second: s.second, focusX: s.focusX, focusY: s.focusY }); continue; }
  render.push(frame(i, s));
}
return { missing, credits, found, usage: input.plan.usage, check: { verified, textOnly }, runs: render.length ? [{ body: JSON.stringify({ store, items: render }) }] : [] };
