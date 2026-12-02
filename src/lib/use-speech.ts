import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/auth-fetch";
import {
  phononVoiceName,
  preloadPhonon,
  speakWithPhonon,
  watchPhononDownload,
  type PhononChoice,
  type PhononLang,
} from "@/lib/phonon";

export type TtsState = "idle" | "loading" | "playing";

type Voice =
  | { provider: "elevenlabs" | "gradium"; name: string }
  | ({ provider: "phonon" } & PhononChoice);

type Speech = { done: Promise<void>; stop: () => void };

/** Has the server generate the whole message with the account's ElevenLabs or Gradium key. */
function speakWithCloud(text: string, onAudio: () => void): Speech {
  const abort = new AbortController();
  const stopped = new Promise<void>((resolve) =>
    abort.signal.addEventListener("abort", () => resolve()),
  );
  let audio: HTMLAudioElement | null = null;
  const done = (async () => {
    const res = await authFetch("/api/tts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
      signal: abort.signal,
    });
    if (!res.ok) throw new Error(await res.text());
    const url = URL.createObjectURL(await res.blob());
    try {
      if (abort.signal.aborted) return;
      const player = new Audio(url);
      audio = player;
      const ended = new Promise<void>((resolve) => {
        player.onended = () => resolve();
        player.onerror = () => resolve();
      });
      onAudio();
      await player.play();
      await Promise.race([ended, stopped]);
    } finally {
      URL.revokeObjectURL(url);
    }
  })();
  return {
    done,
    stop() {
      abort.abort();
      if (!audio) return;
      audio.pause();
      audio.src = "";
    },
  };
}

/** The account's voice and the "Lire" buttons of a page: one message speaks at a time. */
export function useSpeech(lang: PhononLang, onError: (err: unknown) => void) {
  const [voice, setVoice] = useState<Voice | null>(null);
  const [voiceName, setVoiceName] = useState<string | null>(null);
  const [voiceFailed, setVoiceFailed] = useState(false);
  const [ttsState, setTtsState] = useState<Record<string, TtsState>>({});
  const [download, setDownload] = useState<number | null>(null);
  const current = useRef<{ id: string; stop: () => void } | null>(null);
  const reportError = useRef(onError);
  reportError.current = onError;

  useEffect(() => {
    let cancelled = false;
    authFetch("/api/voices")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(
        (data: {
          provider: Voice["provider"];
          voice_id: string;
          name?: string;
          clone?: PhononChoice["clone"];
        }) => {
          if (cancelled) return;
          setVoice(
            data.provider === "phonon"
              ? { provider: "phonon", voiceId: data.voice_id, clone: data.clone ?? null }
              : { provider: data.provider, name: data.name ?? "" },
          );
        },
      )
      .catch(() => {
        if (!cancelled) setVoiceFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const stop = useCallback(() => {
    const speaking = current.current;
    if (!speaking) return;
    current.current = null;
    speaking.stop();
    setTtsState((s) => ({ ...s, [speaking.id]: "idle" }));
  }, []);

  useEffect(() => {
    if (!voice) return;
    if (voice.provider !== "phonon") {
      setVoiceName(voice.name);
      return;
    }
    let cancelled = false;
    void phononVoiceName(voice, lang).then((name) => {
      if (!cancelled) setVoiceName(name);
    });
    preloadPhonon(voice, lang);
    return () => {
      cancelled = true;
      // The other language needs the model loaded again, which ends what was being said.
      stop();
    };
  }, [voice, lang, stop]);

  useEffect(() => watchPhononDownload(setDownload), []);
  useEffect(() => stop, [stop]);

  /** Speaks the message `id`, or stops it when it is the one speaking. Call it from the click. */
  const play = useCallback(
    async (id: string, text: string) => {
      if (!voice) return;
      const toggledOff = current.current?.id === id;
      stop();
      if (toggledOff) return;
      const setState = (state: TtsState) => setTtsState((s) => ({ ...s, [id]: state }));
      const entry = { id, stop: () => {} };
      const onAudio = () => {
        if (current.current === entry) setState("playing");
      };
      setState("loading");
      current.current = entry;
      const speech =
        voice.provider === "phonon"
          ? speakWithPhonon(text, voice, lang, onAudio)
          : speakWithCloud(text, onAudio);
      entry.stop = speech.stop;
      try {
        await speech.done;
      } catch (err) {
        if (current.current !== entry) return;
        console.error("Speech failed", err);
        reportError.current(err);
      } finally {
        if (current.current === entry) {
          current.current = null;
          setState("idle");
        }
      }
    },
    [voice, lang, stop],
  );

  return { canSpeak: voice !== null, voiceName, voiceFailed, ttsState, download, play };
}
