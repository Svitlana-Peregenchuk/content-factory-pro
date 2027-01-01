// Takes the approved post from the set. Never sends an already published post again
const saved = input.data ? JSON.parse(input.data) : {};
const channel = input.client ? JSON.parse(input.client).channel || '' : '', post = saved.publish;
const back = text => JSON.stringify({ chat_id: Number(input.chatId), text });
if (!channel) return { calls: [], reply: back('Для этого клиента канал не настроен, ничего не опубликовано.'), postId: '' };
if (!post) return { calls: [], reply: back('В комплекте нет готового поста Telegram, ничего не опубликовано.'), postId: '' };
if (input.kind === post.id) return { calls: [], reply: back('Этот пост уже опубликован в ' + channel + '.'), postId: post.id };
return {
  calls: post.calls.map(([method, body]) => ({ method, body: JSON.stringify(Object.assign({ chat_id: channel }, body)) })),
  reply: back('✅ Пост опубликован в ' + channel + '.'), postId: post.id,
};
