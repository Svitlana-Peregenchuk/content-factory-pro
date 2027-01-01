# Setting up the Make scenarios

The code for the **Make Code** modules is in [`make/`](../make). This page describes the modules around it. An importable blueprint is not included yet, so for now the scenarios have to be assembled by hand.

In Make, a list is processed with an iterator, one or more modules, and an array aggregator. Below, "for each" means that group.

## Scenario 01: Bot

Trigger: a custom webhook, registered with Telegram `setWebhook` for the `message`, `callback_query` and `poll_answer` updates.

1. **Get a record** `chat:<chat id>`. The chat id comes from the message, the callback query or the poll answer. Continue only if `status` is `allowed`.
2. **Search records** where `type` is `input` and `chatId` is this chat, up to 100, and aggregate `date` (from `data`), `kind`, `name` (from `title`), `text`, `fileId` and `messageId`.
3. **Code** [`b1_bot.js`](../make/b1_bot.js). Inputs: `message`, `callback`, `vote`, `chatId`, `client`, `state` (the chat record's `data`), `inputs` (step 2), `date`.
4. For each of `records`: **update a record**, inserting it if missing.
5. For each of `tg`: **Telegram API call** with the given method and JSON body. Errors are ignored, so one failed reply does not stop the run.
6. For each of `publish`: read the task and client records, run [`b2_publish.js`](../make/b2_publish.js) (inputs: `data`, `client`, `kind`, `chatId`), and send each of `calls`. Only if every part was sent, save `postId` to the task's `kind` field and send `reply`.
7. For each of `runs`: **call scenario 02** with `taskKey`, `mode`, `itemId`, `note` and `files`. On error, tell the user.

## Scenario 02: Factory

Trigger: called by scenario 01. Modes: `create`, `rework`, `approve`.

| Step | Module | Notes |
|---|---|---|
| 1 | Data store | Get the task by `taskKey`; search the client's `client` and `sample` records, up to 10 |
| 2 | Apify API `POST /v2/key-value-stores` | Temporary file storage |
| 3 | Code `f1_prepare.js` | Inputs: `task` (the record's `data`), `records`, `mode`, `itemId`, `note`, `files`, `store` |
| 4 | For each of `files` | Download from Telegram, save as base64 text to `<store>/records/<id>.b64` |
| 5 | For each of `previewRuns` | Run the Actor, wait for it, read its dataset |
| 6 | For each of `researchRuns` | Code `f2_research.js`, OpenAI `POST /v1/responses`, create a Google Drive folder |
| 7 | Code `f3_write.js` | Builds the writing request. Inputs: `job`, `previews`, `research` |
| 8 | For each of `runs` | OpenAI `POST /v1/responses` |
| 9 | Code `f4_items.js` | Inputs: `job`, `prep`, `answers` |
| 10 | For each of `stock` | Get an Openverse token, put it in place of `OPENVERSE_TOKEN` in the body, run the Actor, run `f7_check.js`, then OpenAI `POST /v1/responses` |
| 11 | For each of `ai` | OpenAI `POST /v1/images/generations`, save the base64 result to `<store>/records/<key>.b64` |
| 12 | Code `f5_render.js` | Inputs: `job`, `plan` (step 9), `stock`, `ai` |
| 13 | For each of `runs` | Run the Actor, wait for up to 8 minutes, read its dataset |
| 14 | Code `f6_deliver.js` | Inputs: `job`, `plan`, `research`, `ai`, `rendered`, `missing`, `found`, `credits`, `check`, `usage` |
| 15 | Data store | Save `data` and `title` to the task, set `status` to `review` |
| 16 | For each of `messages` | Telegram API call, errors ignored |
| 17 | For each of `files` | Download and upload to the Google Drive folder, then upload `texts` as `textName` |

Notes:

- `job` is always the result of `f1_prepare.js`.
- Start the Actor with `POST /v2/acts/<your Actor id>/runs` and the `body` from the code. Wait with `GET /v2/actor-runs/<run id>?waitForFinish=30`, repeated as needed.
- Aggregated results are arrays. For example, `f3_write.js` reads `research[0].body` and `research[0].folder`, `f4_items.js` reads `answers[0].body`, and `f6_deliver.js` reads `rendered[0].items`.
