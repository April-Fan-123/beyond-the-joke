import { NextResponse } from 'next/server';
import { createHash } from 'node:crypto';

export const runtime = 'nodejs';
export const maxDuration = 120;

const API = 'https://aihorde.net/api';
const API_KEY = process.env.AI_HORDE_API_KEY || '0000000000';
const CLIENT_AGENT = 'beyond-the-joke:1.2.0:public-web-app';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_VERSION = 'v3';
const MAX_CACHE_ENTRIES = 500;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type CacheEntry = { explanation: string; expiresAt: number };
type HordeGlobals = typeof globalThis & {
  __btjExplanationCache?: Map<string, CacheEntry>;
  __btjExplanationInflight?: Map<string, Promise<string>>;
};
const runtimeGlobal = globalThis as HordeGlobals;
const cache = runtimeGlobal.__btjExplanationCache ??= new Map<string, CacheEntry>();
const inflight = runtimeGlobal.__btjExplanationInflight ??= new Map<string, Promise<string>>();

function cacheKey(text: string, sourceLanguage: string, targetLanguage: string) {
  return createHash('sha256')
    .update(`${CACHE_VERSION}|${text.trim().normalize('NFKC').replace(/\s+/g, ' ').toLocaleLowerCase()}|${sourceLanguage}|${targetLanguage}`)
    .digest('hex');
}

function getCached(key: string) {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return undefined;
  }
  // Refresh insertion order so frequently used entries remain in the bounded cache.
  cache.delete(key);
  cache.set(key, entry);
  return entry.explanation;
}

function saveCache(key: string, explanation: string) {
  cache.set(key, { explanation, expiresAt: Date.now() + CACHE_TTL_MS });
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (!oldest) break;
    cache.delete(oldest);
  }
}

async function readJson(response: Response) {
  try { return await response.json(); }
  catch { return null; }
}

async function generateWithHorde(prompt: string): Promise<string> {
  // Retry only transient submission/network failures. A queued request is not resubmitted,
  // because doing so would create duplicate jobs and consume more volunteer capacity.
  let submit: Response | undefined;
  let submitted: any;
  let lastSubmitError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      submit = await fetch(`${API}/v2/generate/text/async`, {
        method: 'POST',
        headers: {
          apikey: API_KEY,
          'Client-Agent': CLIENT_AGENT,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          prompt,
          params: { max_length: 650, max_context_length: 4096, temperature: 0.65, top_p: 0.9 },
        }),
        signal: AbortSignal.timeout(18000),
        cache: 'no-store',
      });
      submitted = await readJson(submit);
      if (submit.ok && submitted?.id) break;
      if (submit.status < 500 && submit.status !== 429) {
        throw new Error(submitted?.message || `AI Horde rejected the request (${submit.status}).`);
      }
      lastSubmitError = new Error(submitted?.message || `AI Horde returned ${submit.status}.`);
    } catch (error) {
      lastSubmitError = error;
    }
    if (attempt === 0) await sleep(1200);
  }
  if (!submit?.ok || !submitted?.id) {
    console.error('AI Horde submit failed:', lastSubmitError);
    throw new Error('The free community AI could not accept the request right now. Please try again shortly.');
  }

  // Horde generation is asynchronous: keep checking the accepted job instead of
  // treating the first period without a worker as a failure.
  const deadline = Date.now() + 52000;
  let lastQueuePosition: number | undefined;
  let consecutiveStatusErrors = 0;
  while (Date.now() < deadline) {
    await sleep(3000);
    try {
      const statusResponse = await fetch(`${API}/v2/generate/text/status/${submitted.id}`, {
        headers: { 'Client-Agent': CLIENT_AGENT, apikey: API_KEY },
        cache: 'no-store',
        signal: AbortSignal.timeout(7000),
      });
      const status = await readJson(statusResponse);
      if (!statusResponse.ok || !status) {
        consecutiveStatusErrors++;
        if (consecutiveStatusErrors >= 5) break;
        continue;
      }
      consecutiveStatusErrors = 0;
      lastQueuePosition = typeof status.waiting === 'number' ? status.waiting : lastQueuePosition;

      if (status.faulted) {
        throw new Error('The volunteer AI worker could not complete this request. Please try again.');
      }
      if (status.done) {
        const result = status.generations?.find((item: { text?: string }) => item.text)?.text?.trim();
        if (result) return result;
        throw new Error('The AI worker finished but returned an empty answer. Please try again.');
      }
    } catch (error) {
      if (error instanceof Error && !error.name.includes('Timeout')) throw error;
      console.warn('AI Horde status check timed out; continuing to wait.');
    }
  }

  console.warn('AI Horde generation still pending:', submitted.id, 'queue:', lastQueuePosition);
  throw new Error('The free community AI is still waiting for an available volunteer. Your request may take longer; please try again shortly.');
}

async function enforceTargetLanguage(answer: string, targetLanguage: string): Promise<string> {
  // Always run a dedicated language-normalization pass. Prompting only during the
  // first generation proved unreliable with smaller volunteer-hosted models.
  const languageNames: Record<string, string> = {
    '简体中文': 'Simplified Chinese', '繁體中文': 'Traditional Chinese',
    '日本語': 'Japanese', '한국어': 'Korean', 'English': 'English',
    'Español': 'Spanish', 'Français': 'French', 'Deutsch': 'German',
    'Português': 'Portuguese', 'العربية': 'Arabic', 'हिन्दी': 'Hindi',
    'বাংলা': 'Bengali', 'اردو': 'Urdu', 'Bahasa Indonesia': 'Indonesian',
    'Bahasa Melayu': 'Malay', 'ไทย': 'Thai', 'Tiếng Việt': 'Vietnamese',
    'Türkçe': 'Turkish', 'Русский': 'Russian', 'Українська': 'Ukrainian',
    'Polski': 'Polish', 'Italiano': 'Italian', 'Nederlands': 'Dutch',
    'Kiswahili': 'Swahili', 'Yorùbá': 'Yoruba'
  };
  const language = languageNames[targetLanguage] || targetLanguage;
  const translationPrompt = `You are a professional multilingual editor. Rewrite the entire explanation below in ${language}. This is a strict output-language requirement: every heading and every explanatory sentence must be in ${language}. Do not leave English explanations untranslated. Preserve the original meme phrase only as a clearly marked quotation when necessary, and preserve proper names. Keep all five numbered sections and all factual meaning. Do not add facts. Output only the complete rewritten explanation in ${language}.

TEXT TO REWRITE:
${answer}`;
  return generateWithHorde(translationPrompt);
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const text = body?.text;
    const sourceLanguage = typeof body?.sourceLanguage === 'string' ? body.sourceLanguage : 'Auto-detect';
    const targetLanguage = typeof body?.targetLanguage === 'string' ? body.targetLanguage : 'English';

    if (typeof text !== 'string' || !text.trim()) {
      return NextResponse.json({ error: 'Please enter a phrase or meme first.' }, { status: 400 });
    }
    if (text.length > 1500) {
      return NextResponse.json({ error: 'Please keep the text under 1,500 characters.' }, { status: 400 });
    }

    const key = cacheKey(text, sourceLanguage, targetLanguage);
    const cached = getCached(key);
    if (cached) return NextResponse.json({ explanation: cached, cached: true });

    // Make the requested output language an explicit, non-negotiable instruction.
    // The target language is user-selected and is independent of the website UI language.
    const languageRules: Record<string, string> = {
      '简体中文': '用简体中文回答。所有标题、解释、翻译、例子和说明都必须使用简体中文。除原梗引用、专有名词及确实没有对应译法的词语外，不要使用英文。',
      '繁體中文': '請使用繁體中文回答。所有標題、解釋、翻譯、例子和說明都必須使用繁體中文。除原梗引用、專有名詞及確實沒有對應譯法的詞語外，不要使用英文。',
      'English': 'Write the entire explanation in English.',
      '日本語': '回答全体を自然な日本語で書いてください。原文の引用と固有名詞以外は、英語を使わないでください。',
      '한국어': '답변 전체를 자연스러운 한국어로 작성하세요. 원문 인용과 고유명사를 제외하고 영어를 사용하지 마세요.',
      'Español': 'Escribe toda la explicación en español. No uses inglés salvo al citar el texto original o nombres propios.',
      'Français': 'Rédige toute l’explication en français. N’utilise pas l’anglais sauf pour citer le texte original ou les noms propres.',
      'Deutsch': 'Schreibe die gesamte Erklärung auf Deutsch. Verwende Englisch nur für Zitate des Originals oder Eigennamen.',
      'Português': 'Escreva toda a explicação em português. Use inglês apenas ao citar o texto original ou nomes próprios.',
      'العربية': 'اكتب الشرح بالكامل باللغة العربية. لا تستخدم الإنجليزية إلا عند اقتباس النص الأصلي أو الأسماء الخاصة.',
      'हिन्दी': 'पूरा उत्तर हिंदी में लिखें। मूल वाक्य के उद्धरण और व्यक्तिवाचक नामों को छोड़कर अंग्रेज़ी का उपयोग न करें।',
      'বাংলা': 'সম্পূর্ণ ব্যাখ্যাটি বাংলায় লিখুন। মূল বাক্যের উদ্ধৃতি ও বিশেষ নাম ছাড়া ইংরেজি ব্যবহার করবেন না।',
      'اردو': 'پورا جواب اردو میں لکھیں۔ اصل عبارت کے اقتباس اور خاص ناموں کے علاوہ انگریزی استعمال نہ کریں۔',
      'Bahasa Indonesia': 'Tulis seluruh penjelasan dalam bahasa Indonesia. Jangan gunakan bahasa Inggris kecuali untuk mengutip teks asli atau nama khusus.',
      'Bahasa Melayu': 'Tulis seluruh penerangan dalam bahasa Melayu. Jangan gunakan bahasa Inggeris kecuali untuk memetik teks asal atau nama khas.',
      'ไทย': 'เขียนคำอธิบายทั้งหมดเป็นภาษาไทย ยกเว้นการอ้างข้อความต้นฉบับและชื่อเฉพาะ ไม่ใช้ภาษาอังกฤษ',
      'Tiếng Việt': 'Viết toàn bộ phần giải thích bằng tiếng Việt. Không dùng tiếng Anh, ngoại trừ khi trích dẫn câu gốc hoặc tên riêng.',
      'Türkçe': 'Açıklamanın tamamını Türkçe yaz. Orijinal ifadeyi alıntılamak ve özel isimler dışında İngilizce kullanma.',
      'Русский': 'Весь ответ должен быть написан на русском языке. Не используй английский, кроме цитаты оригинала и имён собственных.',
      'Українська': 'Напиши всю відповідь українською мовою. Не використовуй англійську, крім цитати оригіналу та власних назв.',
      'Polski': 'Napisz całe wyjaśnienie po polsku. Nie używaj angielskiego poza cytatem oryginału i nazwami własnymi.',
      'Italiano': 'Scrivi tutta la spiegazione in italiano. Non usare l’inglese, tranne nelle citazioni del testo originale e nei nomi propri.',
      'Nederlands': 'Schrijf de volledige uitleg in het Nederlands. Gebruik geen Engels, behalve bij citaten van de oorspronkelijke tekst en eigennamen.',
      'Kiswahili': 'Andika maelezo yote kwa Kiswahili. Usitumie Kiingereza isipokuwa unaponukuu maandishi ya awali au majina maalum.',
      'Yorùbá': 'Kọ gbogbo àlàyé náà ní èdè Yorùbá. Má lo èdè Gẹ̀ẹ́sì àfi fún ọ̀rọ̀ tí a fa yọ láti inú àpilẹ̀kọ àtilẹ̀ àti orúkọ pàtó.'
    };
    const outputLanguageRule = languageRules[targetLanguage] || `Write the entire response in ${targetLanguage}. Do not switch to English.`;
    const prompt = `You are Beyond the Joke, an expert cross-cultural internet humor explainer.\n\nCRITICAL OUTPUT-LANGUAGE RULE: The user's selected explanation language is: ${targetLanguage}. ${outputLanguageRule} This instruction has the highest priority. Do not answer in English merely because this prompt is written in English. Do not mix languages. English is forbidden unless it is part of the original phrase being quoted, a proper noun, or an unavoidable term.\n\nSource language: ${sourceLanguage}. Analyze the phrase carefully. Be accurate, concise and culturally sensitive. Never invent an origin or claim a phrase is universally used if it is regional. If context is insufficient, clearly state the uncertainty in ${targetLanguage} instead of guessing.\n\nReturn exactly these five numbered sections, with their headings translated into ${targetLanguage}:\n1) Plain meaning — give a natural translation.\n2) Why it's funny — explain the joke, irony, wordplay or social reference.\n3) Cultural context — explain where/how it is used; mention origin only when well-established.\n4) Tone & when to use it — explain whether it is playful, rude, sarcastic, affectionate, outdated or context-dependent.\n5) Closest equivalent — give one natural equivalent in ${targetLanguage}, noting any important difference.\n\nBefore submitting, check that every explanatory sentence is written in ${targetLanguage}. Rewrite any sentence that is in another language.\n\nOriginal phrase (quote it only when useful):\n${text}`;

    let job = inflight.get(key);
    if (!job) {
      job = generateWithHorde(prompt).finally(() => {
        inflight.delete(key);
      });
      inflight.set(key, job);
    }
    const firstPass = await job;
    const explanation = await enforceTargetLanguage(firstPass, targetLanguage);
    saveCache(key, explanation);
    return NextResponse.json({ explanation, cached: false });
  } catch (error) {
    console.error('Explain API error:', error);
    const message = error instanceof Error ? error.message : 'Unknown error';
    const timeout = /still waiting|timeout/i.test(message);
    return NextResponse.json({ error: message }, { status: timeout ? 504 : 503 });
  }
}
