import type { PhononTTS } from "phonon-tts";
import { supabase } from "@/integrations/supabase/client";
import { authFetch } from "@/lib/auth-fetch";
import {
  PHONON_CLONE,
  PHONON_DEFAULT_VOICES,
  PHONON_MODEL,
  PHONON_VOICES,
  VOICE_CLONES_BUCKET,
} from "@/lib/phonon-config";

export type PhononLang = "fr" | "en";

/** What the account speaks with: `voiceId` is "" (the page language's default), "clone" or a catalog voice. */
export type PhononChoice = {
  voiceId: string;
  clone: { id: string; name: string; path: string } | null;
};

export type CatalogVoice = {
  id: string;
  name: string;
  language: string;
  description: string | null;
};

const CACHE = "invincible-voice-phonon-v1";

async function openCache(): Promise<Cache | null> {
  if (typeof caches === "undefined") return null;
  try {
    return await caches.open(CACHE);
  } catch {
    return null;
  }
}

/** Downloads once per browser. `key` names the bytes for good: a new revision is a new key. */
async function cached(key: string, download: () => Promise<Blob>): Promise<Blob> {
  const cache = await openCache();
  const hit = await cache?.match(key).catch(() => undefined);
  if (hit) return hit.blob();
  const blob = await download();
  await cache
    ?.put(key, new Response(blob, { headers: { "content-length": String(blob.size) } }))
    .catch(() => undefined);
  return blob;
}

/** Drops what an older model revision or a replaced cloned voice left under `prefix`. */
async function prune(prefix: string, keep: string) {
  const cache = await openCache();
  for (const request of (await cache?.keys().catch(() => [])) ?? []) {
    const path = new URL(request.url).pathname;
    if (path.startsWith(prefix) && !path.startsWith(keep)) await cache?.delete(request);
  }
}

let download: number | null = null;
const downloadListeners = new Set<(fraction: number | null) => void>();

function setDownload(fraction: number | null) {
  download = fraction;
  downloadListeners.forEach((listener) => listener(fraction));
}

/** Reports the model download, from 0 to 1, and null when nothing is being downloaded. */
export function watchPhononDownload(listener: (fraction: number | null) => void) {
  downloadListeners.add(listener);
  listener(download);
  return () => void downloadListeners.delete(listener);
}

const MODEL_CACHE = "/phonon-cache/model/";

function modelFile(file: string, onBytes?: (loaded: number, total: number) => void) {
  return cached(`${MODEL_CACHE}${PHONON_MODEL.revision}/${file}`, async () => {
    const res = await authFetch(`/api/phonon-model/${file}?rev=${PHONON_MODEL.revision}`);
    if (!res.ok) throw new Error((await res.text().catch(() => "")) || "upstream_error");
    const total = Number(res.headers.get("content-length"));
    if (!res.body || !onBytes || !total) return res.blob();
    const reader = res.body.getReader();
    const parts: BlobPart[] = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      loaded += value.length;
      onBytes(loaded, total);
    }
    if (loaded !== total) throw new TypeError("The model download was cut short");
    return new Blob(parts);
  });
}

let engine: { lang: PhononLang; tts: Promise<PhononTTS> } | null = null;

/** The model, loaded once per language: `lang` decides how numbers and symbols are read out. */
export function loadPhonon(lang: PhononLang): Promise<PhononTTS> {
  if (engine?.lang === lang) return engine.tts;
  const previous = engine;
  const tts = (async () => {
    if (previous)
      await previous.tts.then(
        (old) => old.dispose(),
        () => undefined,
      );
    const { PhononTTS } = await import("phonon-tts");
    void navigator.storage?.persist?.().catch(() => false);
    const { weights, tokenizer, config } = PHONON_MODEL.files;
    const blobs = await Promise.all([
      modelFile(weights, (loaded, total) => setDownload(loaded / total)),
      modelFile(tokenizer),
      modelFile(config),
    ]).finally(() => setDownload(null));
    void prune(MODEL_CACHE, `${MODEL_CACHE}${PHONON_MODEL.revision}/`);
    const urls = blobs.map((blob) => URL.createObjectURL(blob));
    try {
      return await PhononTTS.load({
        lang,
        cache: false,
        model: { weights: { q8: urls[0] }, tokenizer: urls[1], config: urls[2] },
      });
    } finally {
      urls.forEach((url) => URL.revokeObjectURL(url));
    }
  })();
  const loading = { lang, tts };
  engine = loading;
  tts.catch(() => {
    if (engine === loading) engine = null;
  });
  return tts;
}

const VOICE_CACHE = `/phonon-cache/voices/${PHONON_VOICES.revision}/`;
const CLONE_CACHE = "/phonon-cache/clone/";

function catalogFile(path: string) {
  return cached(VOICE_CACHE + path, async () => {
    const res = await fetch(
      `https://huggingface.co/${PHONON_VOICES.repo}/resolve/${PHONON_VOICES.revision}/${path}`,
    );
    if (!res.ok) throw new Error("voice_unavailable");
    return res.blob();
  });
}

let catalog: Promise<CatalogVoice[]> | null = null;

/** The ready-made voices, in every language Phonon speaks. */
export function phononCatalog(): Promise<CatalogVoice[]> {
  if (catalog) return catalog;
  const listed = catalogFile("voices.jsonl").then(async (file) =>
    (await file.text())
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => {
        const v = JSON.parse(line) as {
          voice_id: string;
          name: string;
          language: string;
          description?: string | null;
        };
        return {
          id: v.voice_id,
          name: v.name,
          language: v.language,
          description: v.description ?? null,
        };
      }),
  );
  catalog = listed;
  listed.catch(() => {
    if (catalog === listed) catalog = null;
  });
  return listed;
}

function resolveVoice(choice: PhononChoice, lang: PhononLang) {
  const clone = choice.voiceId === PHONON_CLONE ? choice.clone : null;
  if (clone) {
    const key = CLONE_CACHE + clone.id;
    return {
      name: `clone-${clone.id}`,
      label: clone.name as string | null,
      file: async () => {
        const file = await cached(key, async () => {
          const { data, error } = await supabase.storage
            .from(VOICE_CLONES_BUCKET)
            .download(clone.path);
          if (error || !data) throw new Error("voice_unavailable");
          return data;
        });
        void prune(CLONE_CACHE, key);
        return file;
      },
    };
  }
  const fallback = PHONON_DEFAULT_VOICES[lang];
  const picked = choice.voiceId && choice.voiceId !== PHONON_CLONE;
  const id = picked ? choice.voiceId : fallback.id;
  return {
    name: id,
    label: id === fallback.id ? fallback.name : null,
    file: () => catalogFile(`voices/${encodeURIComponent(id)}.safetensors`),
  };
}

/** The name shown for the voice a choice speaks with in `lang`. */
export async function phononVoiceName(choice: PhononChoice, lang: PhononLang): Promise<string> {
  const voice = resolveVoice(choice, lang);
  if (voice.label) return voice.label;
  const listed = await phononCatalog().catch(() => []);
  return listed.find((v) => v.id === voice.name)?.name ?? "Phonon";
}

const added = new WeakMap<PhononTTS, Map<string, Promise<void>>>();

async function ensureVoice(tts: PhononTTS, choice: PhononChoice, lang: PhononLang) {
  const voice = resolveVoice(choice, lang);
  const voices = added.get(tts) ?? new Map<string, Promise<void>>();
  added.set(tts, voices);
  let ready = voices.get(voice.name);
  if (!ready) {
    ready = voice.file().then((file) => tts.addVoice(voice.name, file));
    voices.set(voice.name, ready);
    ready.catch(() => voices.delete(voice.name));
  }
  await ready;
  return voice.name;
}

/** Downloads the model and the voice ahead of the first "Lire", so that one starts at once. */
export function preloadPhonon(choice: PhononChoice, lang: PhononLang) {
  loadPhonon(lang)
    .then((tts) => ensureVoice(tts, choice, lang))
    .catch(() => undefined);
}

const SAMPLE_RATE = 24000;
/** Delay before the first chunk, and before the next one when generation fell behind playback. */
const LEAD_S = 0.03;
const REBUFFER_S = 0.4;

/** Plays PCM chunks back to back as they arrive. Created inside the click that asks for sound. */
function createPlayer() {
  let context: AudioContext;
  try {
    context = new AudioContext({ sampleRate: SAMPLE_RATE });
  } catch {
    context = new AudioContext();
  }
  // iOS mutes Web Audio with the ringer switch unless the page says it plays media.
  const session = (navigator as { audioSession?: { type: string } }).audioSession;
  if (session) session.type = "playback";
  void context.resume().catch(() => undefined);

  let next = 0;
  let closed = false;
  let wake: (() => void) | null = null;
  return {
    push(pcm: Float32Array, sampleRate: number) {
      if (closed) return;
      const buffer = context.createBuffer(1, pcm.length, sampleRate);
      buffer.getChannelData(0).set(pcm);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      const now = context.currentTime;
      if (next < now) next = now + (next === 0 ? LEAD_S : REBUFFER_S);
      source.start(next);
      next += buffer.duration;
    },
    /** Resolves once everything pushed has been heard, or the player is closed. */
    async drained() {
      while (!closed && next > context.currentTime) {
        const left = (next - context.currentTime) * 1000;
        await new Promise<void>((resolve) => {
          wake = resolve;
          setTimeout(resolve, left + 50);
        });
      }
    },
    close() {
      if (closed) return;
      closed = true;
      wake?.();
      void context.close().catch(() => undefined);
    },
  };
}

/**
 * Speaks `text` on this device, each 80 ms of audio played as soon as it is generated.
 * Call it synchronously from the click: browsers only let a user gesture start sound.
 */
export function speakWithPhonon(
  text: string,
  choice: PhononChoice,
  lang: PhononLang,
  onAudio: () => void,
): { done: Promise<void>; stop: () => void } {
  const player = createPlayer();
  const abort = new AbortController();
  const done = (async () => {
    try {
      const tts = await loadPhonon(lang);
      const voice = await ensureVoice(tts, choice, lang);
      if (abort.signal.aborted) return;
      let silent = true;
      for await (const pcm of tts.stream(text, { voice, signal: abort.signal })) {
        player.push(pcm, tts.sampleRate);
        if (silent) onAudio();
        silent = false;
      }
      await player.drained();
    } finally {
      player.close();
    }
  })();
  return {
    done,
    stop() {
      abort.abort();
      player.close();
    },
  };
}
