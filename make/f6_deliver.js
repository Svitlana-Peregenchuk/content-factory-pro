// Builds the Telegram messages, the files for Google Drive and the database record
const { rework, approve, draft, client } = input.job;
const { task, items, changed, brief, trouble, notes } = input.plan;
const usage = input.usage || input.plan.usage;
for (const a of input.ai || []) usage.push({ step: 'image', in: a.usage.input_tokens, cached: 0, out: a.usage.output_tokens, searches: 0 });
const chat = task.chatId;
const folder = approve || rework ? { id: task.folderId, link: task.folderLink } : input.research[0].folder || {};
const ready = {}, failed = [];
const rendered = (input.rendered && input.rendered[0] && input.rendered[0].items) || [];
for (const r of rendered) r.ok ? ready[r.id] = r : failed.push((items.find(i => i.id === r.id.split('_')[0]) || {}).label + ': ' + r.error);
if (!draft && !rendered.length && items.some(i => changed.includes(i.id) && i.kind !== 'text') && !input.missing.length) failed.push('программа вёрстки не успела или не ответила, картинок нет. Нажмите кнопку материала, чтобы повторить');
const list = items.filter(i => changed.includes(i.id));
for (const i of list) for (const v of [i.visual].concat(i.clips || [])) if (v && input.found[v.key]) Object.assign(v, input.found[v.key]);
const messages = [], files = [];
const send = (method, body) => messages.push({ method, body: JSON.stringify(Object.assign({ chat_id: chat }, body)) });
const album = (group, name) => {
  const media = group.filter(i => ready[i.id]).map(i => ({ type: 'photo', media: ready[i.id].url }));
  if (!media.length) return;
  media[0].caption = name;
  if (media.length === 1) send('sendPhoto', { photo: media[0].media, caption: rework ? group[0].label : name });
  else send('sendMediaGroup', { media });
};
const suffix = rework ? '_v' + Date.now().toString(36) : '';
for (const i of list.filter(x => ready[x.id])) files.push({ name: i.label.replace(/ (\d)$/, ' 0$1') + suffix + (i.kind === 'reel' ? '.mp4' : '.jpg'), url: ready[i.id].url });
// The Telegram post is assembled exactly as it will appear in the channel: an album with a caption
let publish = task.publish || null;
const tgPost = !draft && list.find(i => i.kind === 'tg');
if (tgPost) {
  const media = tgPost.clips.map((v, n) => ready[tgPost.id + '_' + (n + 1)]).filter(Boolean).map(r => ({ type: r.key && r.key.endsWith('.mp4') ? 'video' : 'photo', media: r.light || r.url }));
  tgPost.clips.forEach((v, n) => { const r = ready[tgPost.id + '_' + (n + 1)]; if (r) files.push({ name: 'Пост Telegram 0' + (n + 1) + suffix + (r.key && r.key.endsWith('.mp4') ? '.mp4' : '.jpg'), url: r.url }); });
  const authors = [...new Set(tgPost.clips.map(v => (String(v.credit || '').match(/Фото: .*/) || [''])[0]).filter(Boolean))];
  const text = [tgPost.content.text].concat(authors).join('\n\n');
  const calls = [], inside = text.length <= 1024;
  if (media.length > 1) calls.push(['sendMediaGroup', { media: media.map((m, n) => Object.assign({}, m, n || !inside ? {} : { caption: text })) }]);
  if (media.length === 1) calls.push([media[0].type === 'video' ? 'sendVideo' : 'sendPhoto', Object.assign({ [media[0].type]: media[0].media }, inside ? { caption: text } : {})]);
  if (!media.length || !inside) calls.push(['sendMessage', { text, link_preview_options: { is_disabled: true } }]);
  publish = { id: Date.now().toString(36), calls };
}
// Texts for approval: each frame shows which photo was chosen for it
const inputs = Object.fromEntries(task.inputs.map(m => [m.id, m])), about = Object.fromEntries((brief.materials || []).map(m => [m.id, m]));
const shot = v => {
  if (v.source === 'stock') return '🔎 найду фото: ' + ((v.stock && (v.stock.place || v.stock.must_show)) || v.query);
  if (v.source !== 'own') return v.source === 'ai' ? '🎨 картинка AI' : '❗ нужно ваше фото';
  const m = inputs[v.materialId] || {}, seen = (about[v.materialId] || {}).scene || '';
  return (m.kind === 'video' ? '🎬 ' : '📷 ') + ([(m.name || '').replace(/\.\w+$/, ''), seen].filter(Boolean).join(', ') || 'ваш материал');
};
const words = c => [c.title, c.subtitle, c.body].filter(Boolean).join('\n') || 'без текста';
const say = blocks => {
  let text = '';
  const flush = () => text && send('sendMessage', { text, link_preview_options: { is_disabled: true } });
  for (const b of blocks) {
    if (text && (text + b).length > 3800) { flush(); text = ''; }
    text += (text ? '\n\n' : '') + b;
  }
  flush();
};
if (draft) {
  for (const type of ['story', 'carousel']) say(list.filter(i => i.type === type).map(i => i.label.toUpperCase() + '\n' + shot(i.visual) + '\n' + words(i.content)));
  for (const i of list.filter(x => x.kind === 'reel')) say(['REELS, ' + Math.round(i.content.clips.reduce((n, c) => n + c.seconds, 0)) + ' c' + (i.content.sound ? ', живой звук' : '')]
    .concat(i.content.clips.map((c, n) => (n + 1) + '. ' + shot(i.clips[n]) + (c.title || c.body ? '\n' + words(c) : ''))));
}
if (draft) for (const i of list.filter(x => x.kind === 'tg')) say([i.label.toUpperCase() + '\n' + i.clips.map(shot).join('\n') + '\n\n' + i.content.text]);
album(list.filter(i => i.type === 'story'), 'Stories');
album(list.filter(i => i.type === 'carousel'), 'Карусель');
for (const i of list) {
  if (i.kind === 'post' && ready[i.id]) send('sendPhoto', { photo: ready[i.id].url, caption: 'Фото к посту Instagram' });
  if (i.kind === 'reel' && ready[i.id]) send('sendVideo', { video: ready[i.id].light || ready[i.id].url, supports_streaming: true, caption: (ready[i.id].sound ? 'Reels с живым звуком' : 'Reels без звука: музыку добавьте в Instagram') + (ready[i.id].light ? '. Здесь облегчённая копия, для публикации берите файл из папки на Диске' : '') });
  if (i.kind === 'tg') {
    if (!draft) { send('sendMessage', { text: 'ПОСТ TELEGRAM. Так он будет выглядеть в канале:' }); for (const [method, body] of publish.calls) send(method, body); }
  } else if (i.content.text) send('sendMessage', { text: (i.kind === 'reel' ? 'Подпись Reels' : i.label).toUpperCase() + '\n\n' + i.content.text, link_preview_options: { is_disabled: true } });
}
const short = list.filter(i => ready[i.id] && ready[i.id].shortened).map(i => i.label);
const small = list.filter(i => ready[i.id] && ready[i.id].enlarged).map(i => i.label);
const seen = (input.check && input.check.verified) || [], bare = (input.check && input.check.textOnly) || [];
const cut = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;
const lines = [draft ? (rework ? 'Текст исправлен: ' + list[0].label : 'Тексты готовы: ' + brief.title) + '. Картинки ещё не делала.' : rework ? 'Исправлено: ' + list[0].label : 'Комплект готов: ' + brief.title];
if (trouble.length) lines.push('❗ Не всё прочитала: ' + trouble.join('; '));
lines.push(...notes);
if (input.missing.length) lines.push('Нужны ваши фото для: ' + input.missing.join(', ') + '. Нажмите кнопку материала и пришлите фото.');
if (failed.length) lines.push('Не получилось: ' + failed.join('; '));
if (short.length) lines.push('Текст сокращён, чтобы поместиться: ' + short.join(', '));
if (small.length) lines.push('Маленькие фото увеличены: ' + small.join(', '));
if (seen.length) lines.push('Проверка места на фото:\n' + seen.map(s => (s.exact ? '✅ ' + s.place : '🟡 общий вид, ' + s.place) + ': ' + cut(s.seen, 90)).join('\n'));
if (bare.length) lines.push('Подтверждённого фото не нашлось, оставлен только текст: ' + bare.join(', '));
if (draft && !rework && brief.unverified.length) lines.push('Не подтверждено, в тексты не вошло:\n' + brief.unverified.map(x => '• ' + cut(x, 200)).join('\n'));
if (draft && !rework && brief.facts.length) lines.push('Источники:\n' + [...new Set(brief.facts.map(f => f.source_url))].slice(0, 8).join('\n'));
if (input.credits.length) lines.push('Найденные фото, авторы и лицензии:\n' + input.credits.map(c => '• ' + c.text).join('\n')
  + (input.credits.some(c => c.must) ? '\nВ Stories и карусели автор CC BY уже подписан на кадре. Для поста и Reels добавьте его в текст публикации.' : ''));
if (folder.link && !draft) lines.push('Папка: ' + folder.link);
const buttons = items.map(i => ({ text: i.label, callback_data: 'fix|' + task.id + '|' + i.id }));
const rowsOf = n => Array.from({ length: Math.ceil(buttons.length / n) }, (_, k) => buttons.slice(k * n, k * n + n));
send('sendMessage', { text: cut(lines.join('\n\n'), 3900) + (draft ? '\n\nЕсли тексты подходят, нажмите «✅ Оформлять». Чтобы изменить текст или фото, нажмите кнопку кадра.' : '\n\nЧтобы изменить один материал, нажмите его кнопку.'), link_preview_options: { is_disabled: true },
  reply_markup: { inline_keyboard: [[draft ? { text: '✅ Оформлять', callback_data: 'design|' + task.id } : { text: '✅ Принять комплект', callback_data: 'ok|' + task.id }]].concat(!draft && client.channel && publish ? [[{ text: '📣 Опубликовать в ' + client.channel, callback_data: 'pub|' + task.id }]] : [], rowsOf(3)) } });
if (!items.length) {
  messages.length = 0;
  send('sendMessage', { text: 'Не начинаю: ' + trouble.join('; ') + '.\n\nЧужие фото вместо ваших не беру. Откройте доступ к папке или пришлите файлы сюда, затем нажмите кнопку.',
    reply_markup: { inline_keyboard: [[{ text: '🔄 Попробовать ещё раз', callback_data: 'again|' + task.id }]] } });
}
const texts = items.map(i => {
  const c = i.content;
  const frame = f => [f.title, f.subtitle, f.body].filter(Boolean).join('\n');
  return '=== ' + i.label + ' ===\n' + [c.text, frame(c), c.clips && c.clips.map(frame).join('\n\n')].filter(Boolean).join('\n\n');
}).join('\n\n') + '\n\n=== Источники ===\n' + brief.facts.map(f => f.fact + '\n' + f.source_url).join('\n\n');
const saved = Object.assign({}, task, { publish, stage: draft ? 'text' : 'ready', items, brief, usage, store: input.job.store, folderId: folder.id, folderLink: folder.link });
return { messages, files, folderId: folder.id, texts, textName: (draft ? 'Тексты на согласование' : 'Тексты') + suffix + '.txt', data: JSON.stringify(saved), title: brief.title };
