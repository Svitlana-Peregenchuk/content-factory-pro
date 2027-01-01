// Request 2: texts for all selected platforms at once, or a revision of one item
const { task, client, samples, rework, approve, item, note } = input.job;
const usage = task.usage || [];
// Texts are approved: nothing to rewrite
if (approve) return { task, brief: task.brief, usage, trouble: [], runs: [] };
const exact = task.textMode === 'exact';
// A Drive folder becomes the list of files inside it
const previews = (input.previews && input.previews[0] && input.previews[0].items) || [];
const trouble = [], reasons = {};
for (const p of previews.filter(x => !x.ok)) { const why = p.error || 'файл не прочитан'; (reasons[why] = reasons[why] || []).push(p.name); }
for (const [why, list] of Object.entries(reasons)) trouble.push(why + (list.length > 1 ? ' (файлов: ' + list.length + ' из ' + previews.filter(p => p.type === 'preview').length + ')' : list[0] ? ' (' + list[0] + ')' : ''));
for (const p of previews) if (p.skipped) trouble.push('в папке больше 60 файлов, не посмотрела: ' + p.skipped);
if (!rework) {
  const files = previews.filter(p => p.ok && p.type === 'preview').map(p => {
    const m = task.inputs.find(x => x.id === p.id) || {};
    return Object.assign({ id: p.id }, m, { kind: p.kind, name: p.name || '', seconds: p.seconds || 0 }, m.fileId ? {} : { src: p.src });
  });
  task.inputs = task.inputs.filter(m => m.kind === 'document').concat(files);
}
const clean = s => String(s).replace(/\s*\(\[[^\]]*\]\([^)]*\)\)/g, '').replace(/[?&]utm_source=openai/g, '').trim();
const deep = v => Array.isArray(v) ? v.map(deep) : v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : typeof v === 'string' ? clean(v) : v;
let brief = task.brief;
if (!rework) {
  const r = input.research[0].body;
  const out = (r.output || []).filter(o => o.type === 'message').pop();
  if (!out || r.status !== 'completed') throw new Error('Исследование не завершено: ' + r.status);
  brief = deep(JSON.parse(out.content[0].text));
  const searches = r.output.filter(o => o.type === 'web_search_call').length;
  if (task.visual === 'own' && !task.inputs.some(m => m.kind !== 'document')) trouble.push('не вижу ни одного вашего фото или видео');
  usage.push({ step: 'research', in: r.usage.input_tokens, cached: r.usage.input_tokens_details.cached_tokens, out: r.usage.output_tokens, searches });
}
const str = { type: 'string' }, num = { type: 'number' };
const obj = props => ({ type: 'object', properties: props, required: Object.keys(props), additionalProperties: false });
const visual = obj({ source: { type: 'string', enum: ['own', 'stock', 'ai'] }, material_id: str, ai_prompt: str,
  stock: obj({ place: str, city: str, query: str, broad_query: str, must_show: str }) });
const frame = { title: str, subtitle: str, body: str, visual };
const clip = { title: str, body: str, seconds: num, start: num, visual };
const arr = props => ({ type: 'array', items: obj(props) });
const all = {
  ig_post: obj({ text: str, visual }), fb_post: obj({ text: str }), tg_post: obj({ text: str, visuals: { type: 'array', items: visual } }),
  ig_carousel: obj({ text: str, slides: arr(frame) }), ig_stories: arr(frame),
  ig_reel: obj({ text: str, sound: { type: 'boolean' }, clips: arr(clip) }),
};
const single = { text: obj({ text: str }), frame: obj(frame), post: obj({ text: str, visual }), tg: all.tg_post, reel: all.ig_reel };
const props = rework ? { item: single[item.kind] } : Object.fromEntries(task.formats.map(f => [f, all[f]]));
const own = task.visual === 'own';
const shots = task.inputs.filter(m => m.kind !== 'document').length, films = task.inputs.filter(m => m.kind === 'video').length;
const slides = exact ? 'от 4 до 10, столько, сколько нужно тексту и порядку из задания,' : own ? 'от 3 до ' + Math.min(7, Math.max(3, shots * 2)) : '5-7';
const rules = {
  ig_post: 'ig_post: подпись ' + (exact ? '500-1100' : '300-600') + ' знаков, первая строка останавливает взгляд, в конце 3-5 точных хештегов.',
  fb_post: exact ? 'fb_post: 500-1200 знаков, больше контекста и пользы, без хештегов.' : 'fb_post: 300-600 знаков, одна польза или деталь, которой нет в других постах, без хештегов.',
  tg_post: 'tg_post: ' + (exact ? '400-850' : '300-500') + ' знаков, первая строка заголовок, без хештегов. visuals: ' + (shots ? 'от 1 до 5 лучших разных материалов к этому тексту, фото и видео вперемешку, первый самый сильный.' : 'ровно один снимок.'),
  ig_carousel: 'ig_carousel: ' + slides + ' слайдов. Первый: интрига и сразу ясно, о каком городе и предмете речь. Дальше одна история по шагам, каждый слайд отвечает на вопрос предыдущего и открывает новый. Последний: вывод, ради которого стоило дочитать. text: подпись к карусели до 700 знаков.',
  ig_stories: 'ig_stories: ровно ' + task.stories + ' кадров, одна история с развитием: обложка на самом эффектном снимке, а не на пустой комнате, по одной мысли на кадр, финал.',
  ig_reel: 'ig_reel: ' + (films ? '7-14 фрагментов по 2-3.5 секунды. Главное в ролике движение: не меньше трёх четвертей фрагментов из видео, фото только там, где нужного момента нет в видео. Из длинного видео можно взять два разных момента, если start отличается хотя бы на 4 секунды. '
    : '5-8 фрагментов по 1.5-2.5 секунды, последний 3 секунды. ') + 'Другую длину, до 60 секунд, выбирай, если о ней просят в задании. Одно и то же фото или момент второй раз не бери. Если просят без надписей, title и body пустые у всех фрагментов. sound = true, если просят живой звук или он важен для сцены: огонь, готовка, море. Монтаж быстрый, поэтому титр читается за секунду: title до 28 знаков, body пустая строка или до 40 знаков, не на каждом фрагменте. ' + (exact ? '' : 'Первый титр цепляет: вопрос, неожиданный факт или прямая выгода, а не название темы. ') + 'Первый фрагмент: самый эффектный снимок из всех. Соседние фрагменты из разных материалов, общие планы чередуй с деталями. Если фрагмент из видео, start это одна из секунд, названных в описании материала, а титр говорит о том, что видно именно на ней. text: подпись до 500 знаков.',
};
const place = { own: 'только материалы пользователя: у каждого кадра и фрагмента source = own, stock и ai запрещены. Если материалов меньше, чем кадров, повторяй их, но не подряд, когда есть выбор', stock: 'только поиск фото (stock)', ai: 'только генерация (ai), если тема это разрешает', auto: 'сначала own, если подходящих материалов не хватает, то stock или ai' };
const order = [
  'ЗАДАНИЕ ЗАКАЗЧИКА важнее общих правил. Если он называет файлы (IMG_1493 или просто 1493), бери именно их, на тех кадрах и в том порядке, как он просит. Если предлагает два файла на выбор, возьми лучший. Видео годится и для кадра Stories или карусели: программа возьмёт из него стоп-кадр. Если вариантов текста несколько и сказано, какой нравится больше, работай с ним.',
  'БЕЗ ПОВТОРОВ: внутри одного формата два кадра не могут быть с одним материалом или с одинаковым scene в brief.materials, пока есть другие сцены. Почти одинаковые снимки зритель принимает за ошибку.',
];
const author = [
  'Ты редактор-монтажёр. Текст уже написал автор, и он просил его НЕ МЕНЯТЬ. Твоя работа: разложить этот текст по кадрам и подобрать к каждому куску подходящий материал.',
  'Все title, subtitle, body и подписи это дословные непрерывные куски текста автора: те же слова в том же порядке, те же знаки. Можно только выбрать, где кусок начинается и заканчивается. Нельзя добавлять ни слова от себя: ни фактов, ни пояснений, ни хештегов, ни призывов. Текст автора бери из задания или из замечания заказчика.',
  'Указания заказчика (какие файлы взять, форматы, ссылки, названия вариантов вроде «С юмором» или «Короткий») это не текст публикации.',
  'Раскладывай рассказ по порядку, развязка на последнем кадре. title: короткая сильная фраза, до 60 знаков. body: продолжение, до 190 знаков, длинное разбивай на соседние кадры. Один кусок не повторяй на разных кадрах одного формата. Если кадров больше, чем текста, оставляй title, subtitle и body пустыми: выйдет чистое фото. Подпись поста, карусели и Reels: выбранный вариант текста целиком.',
];
const writer = [
  'Ты пишешь для клиента: ' + client.about, 'ГОЛОС:\n' + client.voice, 'ЗАПРЕТЫ:\n' + client.bans,
  'Используй только факты из brief.facts. Непроверенное из brief.unverified в тексты не включай и не намекай на него: читатель не должен видеть оговорок о проверке, источниках и часах работы. Не пиши «по нашим данным» и не выдумывай опыт клиента.',
  'Одна идея на все площадки, но тексты разные, а не сокращённые копии друг друга.',
  'ПОНЯТНОСТЬ: читатель никогда не был в этом месте и видит кадр впервые. Каждое название, предмет и деталь при первом появлении поясни в той же фразе: что это и где. Нельзя писать «те самые апельсины» или «на площади», если не сказано, какие апельсины и какая площадь. Кадр понятен без подписи и соседних кадров.',
  'СООТВЕТСТВИЕ: текст кадра рассказывает о том, что видно на его снимке, сверяйся с описанием в brief.materials. Не ставь отвлечённую мысль на фото комнаты и не обещай вид, которого на снимке нет: если моря на фото не видно, заголовок не о море.',
  'ИНТЕРЕС: в каждом тексте один главный факт, который человек сам захочет пересказать, и два-три факта, без которых он непонятен. Остальное выброси. Рассказывай просто, как знакомому: не справка, не экскурсия и не литература. Не больше одной даты на кадр. Заголовок обещает конкретное, а не называет тему.',
  'ЧТО ВЫДАЁТ ИИ, этого не делай: шутка или комментарий после каждого факта, объяснение, почему это интересно, красивая финальная фраза и вывод, оживление предметов, конструкция «не X, а Y», тройки однородных слов ради ритма, рубленые предложения подряд, слова «настоящий», «знаковый», «атмосфера», «мало кто знает», «самое интересное». Своя реплика, лёгкая ирония или простой вопрос читателю, не больше одной на текст. Закончи, когда всё сказано. Длину и манеру бери из этих правил, даже если эталонный текст длиннее или шутит чаще.',
  'КАДРЫ (Stories, карусель): title до 38 знаков, subtitle до 45 или пустая строка, body до 190 знаков, без хештегов и эмодзи. Автора фото, архив и лицензию в тексты не пиши: подпись к снимку программа ставит сама. Титры Reels: title до 38, body до 70 знаков или пустая строка.',
];
const instructions = (exact ? author : writer).concat(order, [
  'ВИЗУАЛ: ' + place[task.visual] + '. own требует material_id из brief.materials. stock: place это официальное местное название конкретного объекта, если кадр о нём, например Plaza de los Naranjos, иначе пустая строка. city: город латиницей, например Marbella. query: поиск точного объекта на испанском или английском, 2-4 слова, например Plaza Naranjos Marbella. broad_query: запасной поиск нейтрального вида этого города, который подойдёт, если точного объекта в архиве нет: 2-3 слова, например Marbella old town, Marbella street, Marbella beach. Не называй в нём объект того же рода, что place, и не повторяй на разных кадрах. must_show: что должно быть видно на снимке, чтобы он соответствовал тексту. Архивы содержат обычные виды, поэтому не проси редкие детали и пиши кадр о том, что реально снимают. ai: ai_prompt на английском, фотореалистичная сцена без текста и узнаваемых людей. Ненужные поля оставляй пустыми.',
  'КАДРЫ С ФОТО ИЗ АРХИВА (stock): точных снимков зданий там мало, поэтому обложка и большинство кадров рассказывают о городе или районе в целом: улицы, повседневная жизнь, история города. У них place пустая строка, в тексте нет конкретного здания, а must_show это обычный вид улицы или города. О конкретной площади или здании не больше двух кадров.',
  'Конкретный дом, отель, ресторан или клуб показывай только через own. Для недвижимости, отелей, ресторанов и путешествий ai запрещён, для видов города и природы подходит stock. Не повторяй один query на разных кадрах.',
  samples.length && !exact ? 'ЭТАЛОННЫЕ ТЕКСТЫ, только ритм и интонация, не факты:\n' + samples.join('\n---\n') : '',
]).concat(rework ? ['Исправь ОДИН материал по замечанию. Меняй только то, о чём просят, остальное сохрани дословно, включая visual. Если прислан новый материал, используй его.']
  : task.formats.map(f => rules[f])).filter(Boolean).join('\n\n');
const data = rework ? { task: exact ? task.topic : '', brief, current: item.content, format: item.label, note, new_materials: input.job.files.map(f => f.id) } : { task: task.topic, brief };
return { task, brief, usage, trouble, runs: task.visual === 'own' && !shots ? [] : [{ body: JSON.stringify({
  model: client.model, store: false, reasoning: { effort: 'medium' }, max_output_tokens: 14000, instructions,
  input: JSON.stringify(data),
  text: { format: { type: 'json_schema', name: 'content', strict: true, schema: obj(props) } },
}) }] };
