// Decides what to do with a message or a button press: store material, show the menu, start the factory
const msg = input.message || null, cq = input.callback || null, vote = input.vote || null;
const chatId = Number(input.chatId);
const state = input.state ? JSON.parse(input.state) : {};
const cutoff = state.cutoff || 0;
const waiting = (input.inputs || []).filter(x => x && x.messageId > cutoff).sort((a, b) => a.messageId - b.messageId);
// A pause of more than 6 hours starts a new task, so that old materials do not mix with a new topic
const start = waiting.reduce((from, x, i) => i && Number(x.date || 0) - Number(waiting[i - 1].date || 0) > 21600 ? i : from, 0);
const inputs = waiting.slice(start);
const tg = [], records = [], runs = [], publish = [];
const send = (method, body) => tg.push({ method, body: JSON.stringify(Object.assign({ chat_id: chatId }, body)) });
const say = (text, extra) => send('sendMessage', Object.assign({ text }, extra));
const save = next => records.push({ key: 'chat:' + chatId, fields: { data: JSON.stringify(Object.assign({}, state, next)) } });
const done = () => ({ tg, records, runs, publish });
const MENU = 'Выбрать форматы';
// A poll with checkboxes: Telegram ticks them instantly and sends the whole choice in one update
const OPTIONS = [['ig_carousel', 'Карусель'], ['ig_stories', '5 Stories', 5], ['ig_stories', '8 Stories', 8], ['ig_stories', '10 Stories', 10],
  ['ig_reel', 'Reels'], ['ig_post', 'Пост Instagram'], ['fb_post', 'Пост Facebook'], ['tg_post', 'Пост Telegram']];
const ORDER = ['ig_post', 'ig_carousel', 'ig_stories', 'ig_reel', 'fb_post', 'tg_post'];
const LINK = /https:\/\/drive\.google\.com\/[^\s]+/g;
const isFolder = link => link.includes('/folders/');
const links = [...new Set([].concat(...inputs.map(x => String(x.text || '').match(LINK) || [])).map(l => l.split('?')[0].includes('/folders/') ? l.split('?')[0] : l))];
const words = inputs.map(x => String(x.text || '').replace(LINK, '').trim()).filter((t, i, all) => t && all.indexOf(t) === i).join('\n');
const count = k => inputs.filter(x => x.kind === k).length;
const parts = [['image', 'фото'], ['video', 'видео'], ['document', 'PDF']].map(([k, t]) => count(k) ? t + ': ' + count(k) : '')
  .concat(links.filter(isFolder).length ? 'папка на Диске' : '', links.filter(l => !isFolder(l)).length ? 'файлы на Диске: ' + links.filter(l => !isFolder(l)).length : '').filter(Boolean);
const poll = () => send('sendPoll', { question: 'Что создать?' + (parts.length ? ' Вижу ' + parts.join(', ') + '.' : '') + ' Отметьте всё нужное и нажмите «Голосовать»',
  options: OPTIONS.map(o => ({ text: o[1] })), is_anonymous: false, allows_multiple_answers: true });
const chosen = pick => pick.formats.map(f => f === 'ig_stories' ? pick.stories + ' Stories' : OPTIONS.find(o => o[0] === f)[1]).join(', ');
const fileOf = m => {
  if (m.photo && m.photo.length) return { kind: 'image', fileId: m.photo[m.photo.length - 1].file_id };
  if (m.video) return { kind: 'video', fileId: m.video.file_id, size: m.video.file_size };
  const d = m.document;
  if (!d) return null;
  const type = String(d.mime_type || '');
  const kind = type.startsWith('image/') ? 'image' : type.startsWith('video/') ? 'video' : type === 'application/pdf' ? 'document' : 'other';
  return { kind, fileId: d.file_id, size: d.file_size, name: d.file_name || '' };
};

if (vote) {
  const picked = (vote.option_ids || []).map(i => OPTIONS[i]).filter(Boolean);
  if (!picked.length) return done();
  if (!inputs.length) { say('Материалы не найдены. Пришлите тему, фото или ссылку на папку ещё раз.'); return done(); }
  const pick = { formats: ORDER.filter(f => picked.some(o => o[0] === f)), stories: Math.max(0, ...picked.map(o => o[2] || 0)) || 5 };
  save({ pick, note: null });
  const media = parts.some(p => !p.startsWith('PDF'));
  const b = (text, data) => [{ text, callback_data: data }];
  const rows = (words ? [b(media ? '✍️ Мой текст не менять, фото мои' : '✍️ Мой текст не менять, фото найти', 'go|exact|' + (media ? 'own' : 'auto'))] : [])
    .concat(media ? [b('📝 Написать текст, фото только мои', 'go|write|own'), b('📝 Написать текст, недостающие фото найти', 'go|write|auto')]
      : [b('📝 Написать текст, фото найти', 'go|write|auto'), b('📝 Написать текст, картинки AI', 'go|write|ai')])
    .concat([b('Удалить материалы и начать заново', 'clear')]);
  say('Создам: ' + chosen(pick) + '.\n' + (parts.length ? 'Материалы: ' + parts.join(', ') + '.\n' : '') + (words ? 'Ваш текст: ' + words.slice(0, 200) + (words.length > 200 ? '…' : '') + '\n' : '')
    + (start ? 'Прежние материалы не беру: ' + start + '\n' : '') + '\nКак быть с текстом? После нажатия я сначала пришлю тексты на согласование, картинки сделаю потом.', { reply_markup: { inline_keyboard: rows }, link_preview_options: { is_disabled: true } });
  return done();
}

if (cq) {
  const [cmd, a, b] = String(cq.data || '').split('|');
  const menuId = cq.message.message_id;
  const answer = (text, alert) => tg.unshift({ method: 'answerCallbackQuery', body: JSON.stringify({ callback_query_id: cq.id, text: text || '', show_alert: !!alert }) });
  if (cmd === 'f' || cmd === 'n' || cmd === 'v') {
    answer('Меню обновилось. Нажмите «' + MENU + '» внизу', true);
  } else if (cmd === 'clear') {
    answer('Начинаем заново');
    save({ cutoff: Math.max(menuId, ...waiting.map(x => x.messageId)), note: null });
    send('editMessageText', { message_id: menuId, text: 'Материалы убраны. Пришлите новую тему.' });
  } else if (cmd === 'go') {
    const pick = state.pick, used = inputs; // materials can still be sent after the poll
    if (!pick) { answer('Уже в работе. Для нового задания нажмите «' + MENU + '»', true); return done(); }
    if (!used.length) { answer('Материалы не найдены. Пришлите тему ещё раз.', true); return done(); }
    const id = menuId.toString(36);
    const files = used.filter(x => x.fileId).map((x, i) => ({ id: 'm' + (i + 1), kind: x.kind, fileId: x.fileId, name: x.name || '', text: String(x.text || '').slice(0, 300) }));
    for (const link of links) files.push({ id: 'm' + (files.length + 1), kind: isFolder(link) ? 'folder' : 'video', src: link, text: '' });
    const task = { id, chatId, client: input.client, date: input.date, topic: words.slice(0, 9000) || 'Определи тему по присланным материалам',
      formats: pick.formats, stories: pick.stories, textMode: a || 'write', visual: b || 'auto', inputs: files };
    answer('Принято');
    records.push({ key: 'task:' + chatId + ':' + id, fields: { type: 'task', client: input.client, title: task.topic.replace(/\s+/g, ' ').slice(0, 80), status: 'new', chatId: String(chatId), data: JSON.stringify(task) } });
    save({ cutoff: Math.max(menuId, used[used.length - 1].messageId), note: null, pick: null });
    send('editMessageText', { message_id: menuId, text: 'Готовлю тексты: ' + chosen(pick) + '. Обычно это 1-3 минуты, с папкой на Диске до 5. Пришлю их на согласование.' });
    runs.push({ taskKey: 'task:' + chatId + ':' + id, mode: 'create', itemId: '', note: '', files: '' });
  } else if (cmd === 'design') {
    if (state.design === a + '|' + menuId) { answer('Уже оформляю'); return done(); }
    answer('Оформляю');
    save({ design: a + '|' + menuId, note: null });
    send('editMessageReplyMarkup', { message_id: menuId, reply_markup: { inline_keyboard: [] } });
    say('Тексты приняты. Делаю картинки и монтаж, это 2-10 минут: дольше всего собирается Reels из видео.');
    runs.push({ taskKey: 'task:' + chatId + ':' + a, mode: 'approve', itemId: '', note: '', files: '' });
  } else if (cmd === 'pub') {
    // The press is recorded before sending, so a double press cannot create two posts
    if (state.pub === a + '|' + menuId) { answer('Этот пост уже отправляла', true); return done(); }
    answer('Публикую');
    save({ pub: a + '|' + menuId, note: null });
    publish.push({ key: 'task:' + chatId + ':' + a, taskId: a });
  } else if (cmd === 'again') {
    answer('Запускаю ещё раз');
    send('editMessageReplyMarkup', { message_id: menuId, reply_markup: { inline_keyboard: [] } });
    runs.push({ taskKey: 'task:' + chatId + ':' + a, mode: 'create', itemId: '', note: '', files: '' });
  } else if (cmd === 'fix') {
    const button = [].concat(...cq.message.reply_markup.inline_keyboard).find(x => x.callback_data === cq.data);
    answer();
    save({ note: { task: a, item: b } });
    say('Что изменить: ' + button.text + '? Напишите замечание одним сообщением или пришлите новое фото или видео с подписью.', { reply_markup: { inline_keyboard: [[{ text: 'Ничего не менять', callback_data: 'nofix' }]] } });
  } else if (cmd === 'nofix') {
    answer('Оставляем как есть');
    save({ note: null });
    send('editMessageText', { message_id: menuId, text: 'Оставила без изменений.' });
  } else if (cmd === 'ok') {
    answer('Комплект принят');
    records.push({ key: 'task:' + chatId + ':' + a, fields: { status: 'accepted' } });
    send('editMessageReplyMarkup', { message_id: menuId, reply_markup: { inline_keyboard: [[{ text: '✅ Комплект принят', callback_data: 'none' }]] } });
  } else answer();
  return done();
}

if (!msg) return done();
const text = String(msg.text || msg.caption || '').trim();
const permanent = { keyboard: [[{ text: MENU }]], resize_keyboard: true, is_persistent: true };

if (/^\/(start|help)/.test(text)) {
  if (state.note) save({ note: null });
  say('Я готовлю посты, Stories, карусели и Reels.\n\n1. Пришлите тему или готовый текст, фото, видео или ссылку на папку Google Drive, можно несколькими сообщениями. Фото лучше отправлять файлом: так сохраняется качество.\n2. Нажмите «' + MENU + '».\n3. Отметьте форматы галочками и выберите, менять ли ваш текст.\n4. Проверьте тексты и нажмите «Оформлять»: только тогда я сделаю картинки и Reels.\n\nВ готовом комплекте можно изменить любой материал отдельно.', { reply_markup: permanent });
  return done();
}
if (/^\/client/.test(text)) {
  const name = text.split(/\s+/)[1];
  if (!name) { say('Сейчас выбран клиент: ' + input.client + '. Чтобы сменить, напишите /client и имя, например: /client demo'); return done(); }
  records.push({ key: 'chat:' + chatId, fields: { client: name.toLowerCase() } });
  say('Клиент для новых заданий: ' + name.toLowerCase());
  return done();
}
if (text === MENU || text === '/new') {
  if (state.note) save({ note: null });
  if (!inputs.length) { say('Сначала пришлите тему, текст, фото или видео.', { reply_markup: permanent }); return done(); }
  poll();
  return done();
}

const file = fileOf(msg);
if (msg.voice || msg.audio || msg.video_note || (file && file.kind === 'other') || (!file && !text)) {
  say('Этот вид сообщений я пока не понимаю. Пришлите текст, ссылку, фото, видео или PDF.', { reply_parameters: { message_id: msg.message_id } });
  return done();
}
if (file && file.size > 20000000) {
  say('Файл больше 20 МБ, Telegram не даёт ботам его скачать. Загрузите его на Google Drive, откройте доступ по ссылке и пришлите ссылку.', { reply_parameters: { message_id: msg.message_id } });
  return done();
}
if (state.note && !(file && file.kind === 'document')) {
  const files = file ? JSON.stringify([{ id: 'r' + msg.message_id, name: file.name || '', kind: file.kind, fileId: file.fileId, text }]) : '';
  save({ note: null });
  say('Исправляю, остальной комплект не трогаю.');
  runs.push({ taskKey: 'task:' + chatId + ':' + state.note.task, mode: 'rework', itemId: state.note.item, note: text || 'Замени фото или видео на присланное, текст не меняй', files });
  return done();
}
records.push({ key: 'input:' + chatId + ':' + (msg.message_id % 100), fields: { type: 'input', chatId: String(chatId), messageId: msg.message_id, kind: file ? file.kind : 'text', fileId: file ? file.fileId : '', title: file ? file.name || '' : '', text, data: String(msg.date || 0) } });
send('setMessageReaction', { message_id: msg.message_id, reaction: [{ type: 'emoji', emoji: '👍' }] });
if (text) say((LINK.test(text) && text.includes('/folders/') ? 'Папку увидела, прочитаю её, когда начну. Доступ должен быть «Все, у кого есть ссылка». ' : 'Принято. ') + 'Когда всё пришлёте, нажмите «' + MENU + '» внизу, и я спрошу, что создать.', { reply_markup: permanent });
return done();
