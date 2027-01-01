# Content Factory Pro

A Telegram bot that turns a topic, photos, videos or a PDF into a ready-to-review set of social media content: posts, Stories, a carousel and a Reel. A person approves the texts, and nothing is published without a separate button press.

Built with [Make](https://www.make.com), the OpenAI API and a custom Python renderer on [Apify](https://apify.com).

![A Story cover, a carousel page and a text-only slide](docs/images/examples.jpg)

*Sample layouts rendered by this project. Photo: Rachel Michetti (CC0), upscaled by the renderer.*

## Who it is for

Small businesses, creators and people learning automation who want a free, working example of a responsible AI content pipeline. You can study it, reuse parts of it or adapt it to your own channels.

The project is new and maintained by [Svitlana Peregenchuk](https://github.com/Svitlana-Peregenchuk). Questions and ideas are welcome in Issues.

## What it does

- **One task, several formats.** Instagram post, carousel, 5 to 10 Stories, Reel, Facebook post and Telegram post.
- **Facts with sources.** Claims that could not be confirmed are listed for the editor and kept out of the texts.
- **Checked photos.** If you have no photo of your own, the bot searches Openverse and Wikimedia Commons. AI looks at each candidate, and the code checks that the archive caption names the right place. If nothing passes, the slide goes out with text only.
- **Your text stays yours.** In exact mode, the author's words are only split between frames, and the bot warns about any word that was not in the original.
- **Small fixes.** Each item has its own button, so you can change one Story and keep the rest.

## How it works

```mermaid
flowchart LR
  U[Telegram user] --> B[Make scenario 01: Bot]
  B --> F[Make scenario 02: Factory]
  F <--> O[OpenAI API: research, texts, photo check]
  F <--> A[Apify Actor: photo search, layout, video]
  F --> T[Texts for approval]
  T --> U
  F --> D[Finished set in Telegram and Google Drive]
```

1. You send materials to the bot and tick the formats in a poll.
2. The factory studies the materials, looks for sources and writes all the texts.
3. You approve the texts or ask for changes.
4. The Actor lays out the images and edits the Reel.
5. You get the set in Telegram, with a copy in Google Drive.

## Repository

| Path | Contents |
|---|---|
| `actor/` | Python renderer: layout, video editing, photo search, upscaling |
| `make/` | JavaScript for the Make Code modules. `b*` is the bot, `f*` is the factory |
| `docs/` | [Make setup](docs/make-setup.md) and [data store](docs/data-store.md) |

## Try the renderer

You need Python 3.13 and [ffmpeg](https://ffmpeg.org), but no accounts or API keys.

```bash
cd actor
pip install -r requirements.txt
python preview_local.py your_photo.jpg
```

The `preview` folder will contain a Story, a carousel page and a short Reel.

## Run the whole system

You need accounts with Make, Apify, OpenAI and Google Drive, and a Telegram bot from [@BotFather](https://t.me/BotFather). These services can charge for usage.

1. **Deploy the Actor.** Install the [Apify CLI](https://docs.apify.com/cli), then run `apify login` and `apify push` in the `actor` folder.
2. **Create the data store** described in [docs/data-store.md](docs/data-store.md).
3. **Assemble the two scenarios** described in [docs/make-setup.md](docs/make-setup.md).
4. **Connect the bot** to the webhook of the first scenario and send it `/start`.

The Actor has optional settings for videos over 20 MB sent directly in Telegram: `TG_API_ID`, `TG_API_HASH` and `TG_BOT_TOKEN`. Set them as secret environment variables in Apify. The current bot code asks for a Google Drive link instead, so they are not needed for the standard setup.

Keep keys in Make connections and Apify secrets, never in this repository.

## Tests

```bash
cd actor && pip install -r requirements-dev.txt && python -m pytest
node make/test.js   # from the repository root, needs Node.js
```

## Limitations

- The bot's messages and prompts are in Russian.
- The Make scenarios have to be assembled by hand; there is no importable blueprint yet.
- Instagram and Facebook content is prepared for manual publishing. Only the Telegram post can be published by the bot.
- Reels have no music.

## About

This started as a graduation project for an AI automation course in December 2026. It was developed with the help of an AI coding assistant. Issues and suggestions are welcome.

## License

[MIT](LICENSE). Fonts, model weights and sample photos have their own licenses, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
