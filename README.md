# Beyond the Joke

A responsive Next.js app for decoding memes, slang and cross-cultural internet humor.

## Features in this starter
- Editorial collage-style home page based on the approved visual direction.
- Meme Wall with multilingual examples, language filters and search.
- Joke Lab with source/target language selectors and a server-side OpenAI Responses API route.
- Global interface language selector (English / Simplified Chinese / Japanese / Korean / Spanish / French). Preference persists in local storage.
- Responsive layouts for desktop and mobile.

## Run locally
1. Install Node.js 20.9+.
2. In this folder run `npm install`.
3. Copy `.env.example` to `.env.local` and add your OpenAI API key.
4. Run `npm run dev` and open http://localhost:3000.

Without an API key, the website UI still runs; Joke Lab will show a clear configuration message instead of pretending to return an AI answer.

## Deploy
Push this folder to GitHub, then import the repository into Vercel. Add `OPENAI_API_KEY` and (optionally) `OPENAI_MODEL` in the Vercel project environment variables before deploying. Do not put the API key in client-side code.

## Notes
The Meme Wall currently uses original typographic meme cards and curated sample phrases, not scraped third-party meme images. Confirm rights and provenance before adding externally sourced images. The language labels on meme cards describe the source language/culture; the header selector controls the website interface language.


## AI explanation service

The Joke Lab uses the community-powered AI Horde text-generation API. It works without an OpenAI API key. By default, the server uses AI Horde anonymous access; you can optionally set `AI_HORDE_API_KEY` in `.env.local` to use your own Horde account key. Never put service keys in client-side code.

AI Horde depends on volunteer-operated workers, so generation can be delayed or temporarily unavailable. This is a free community service, not an unlimited or guaranteed-uptime service.

Copy `.env.example` to `.env.local` only if you want to configure an optional AI Horde key. Then run `npm install` and `npm run dev`.
