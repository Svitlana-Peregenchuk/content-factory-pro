# Data store

Both scenarios share one Make data store. Create a data structure with these fields and a data store that uses it.

| Field | Type | Used for |
|---|---|---|
| `type` | text | `client`, `sample`, `chat`, `input` or `task` |
| `client` | text | client key, for example `demo` |
| `title` | text | name or topic |
| `status` | text | `allowed` for chats, task progress for tasks |
| `chatId` | text | Telegram chat |
| `messageId` | number | Telegram message |
| `kind` | text | kind of material; for tasks, the id of the published post |
| `fileId` | text | Telegram file |
| `text` | text, multiline | message text |
| `data` | text, multiline | JSON |
| `updatedAt` | date | last update |

## Records you add by hand

**1. Allowed chat.** The bot answers only the chats listed here.

- Key: `chat:<your Telegram chat id>`
- `type`: `chat`, `status`: `allowed`, `client`: `demo`

**2. Client profile.** One record for each brand you write for.

- Key: `client:demo`
- `type`: `client`, `client`: `demo`, `data`: the JSON below

```json
{
  "about": "A small travel blog about Andalusia for people planning their first trip.",
  "voice": "Friendly and precise. Short sentences. One useful detail in every text.",
  "bans": "No superlatives, no invented reviews, no prices without a source.",
  "signature": "Andalusia",
  "model": "YOUR_OPENAI_MODEL",
  "channel": "@your_channel",
  "logo": ""
}
```

`model` must support the OpenAI Responses API with image input, web search and structured outputs. Keep `signature` at 16 characters or fewer. `channel` can be an empty string: the publish button then does not appear. `logo` is an optional link to a PNG file with a transparent background.

**3. Sample texts (optional).** Up to nine texts that show the rhythm you want.

- Key: `sample:demo:1`
- `type`: `sample`, `client`: `demo`, `data`: the text

**4. Openverse access (optional).** Needed only for photo search in Openverse. Get the pair from the [Openverse API](https://api.openverse.org/v1/).

- Key: `secret:openverse`
- `title`: client id, `text`: client secret

The bot creates the `input` and `task` records itself.
