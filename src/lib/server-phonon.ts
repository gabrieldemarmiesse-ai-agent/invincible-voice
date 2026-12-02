import { PHONON_MODEL } from "@/lib/phonon-config";

const GRADIUM_API = "https://eu.api.gradium.ai/api";
const HF_HOST = "huggingface.co";

const MODEL_FILES: ReadonlySet<string> = new Set(Object.values(PHONON_MODEL.files));

/**
 * Streams one file of the Phonon model from Hugging Face with the site's HF_TOKEN.
 * The token is sent to Hugging Face only: its download redirects to a signed URL elsewhere.
 */
export async function phononModelFile(file: string): Promise<Response> {
  if (!MODEL_FILES.has(file)) return new Response("not_found", { status: 404 });
  const token = process.env.HF_TOKEN?.trim();
  if (!token) return new Response("phonon_not_configured", { status: 503 });

  let url = `https://${HF_HOST}/${PHONON_MODEL.repo}/resolve/${PHONON_MODEL.revision}/${file}`;
  let upstream: Response | null = null;
  for (let hop = 0; hop < 5; hop++) {
    const target = new URL(url);
    upstream = await fetch(target, {
      redirect: "manual",
      headers: target.host === HF_HOST ? { authorization: `Bearer ${token}` } : {},
    });
    const location = upstream.headers.get("location");
    if (upstream.status < 300 || upstream.status >= 400 || !location) break;
    url = new URL(location, target).href;
  }
  if (!upstream?.ok || !upstream.body) {
    console.error("Phonon model error", file, upstream?.status);
    const denied = upstream?.status === 401 || upstream?.status === 403;
    return new Response(denied ? "phonon_not_configured" : "upstream_error", {
      status: denied ? 503 : 502,
    });
  }
  const headers = new Headers({
    "content-type": "application/octet-stream",
    "cache-control": "private, max-age=31536000, immutable",
  });
  const length = upstream.headers.get("content-length");
  if (length && !upstream.headers.get("content-encoding")) headers.set("content-length", length);
  return new Response(upstream.body, { status: 200, headers });
}

const CLONE_POLL_MS = 1500;
const CLONE_POLL_TRIES = 40;

/**
 * Clones a voice with the site's own Gradium account (GRADIUM_CLONING_KEY) and returns the
 * Phonon voice file. The account only clones: the voice is deleted from it once downloaded.
 */
export async function clonePhononVoice(
  audio: File,
  language: string,
): Promise<{ voiceFile: ArrayBuffer } | { error: string; status: number }> {
  const key = process.env.GRADIUM_CLONING_KEY?.trim();
  if (!key) return { error: "cloning_not_configured", status: 503 };
  const headers = { "x-api-key": key };

  const form = new FormData();
  form.append("audio_file", audio, audio.name);
  form.append("name", `invincible-voice-${crypto.randomUUID().slice(0, 8)}`);
  form.append("language", language);
  const created = await fetch(`${GRADIUM_API}/voices/`, { method: "POST", headers, body: form });
  if (created.status === 401 || created.status === 403) {
    console.error("Gradium cloning key refused", created.status);
    return { error: "cloning_not_configured", status: 503 };
  }
  if (created.status === 409) return { error: "cloning_quota", status: 503 };
  const body = (await created.json().catch(() => null)) as {
    uid?: string | null;
    error?: string | null;
  } | null;
  const uid = body?.uid;
  if (!created.ok || !uid) {
    console.error("Gradium cloning error", created.status, body);
    return created.ok && body?.error
      ? { error: "bad_audio", status: 400 }
      : { error: "upstream_error", status: 502 };
  }

  try {
    const embedding = `${GRADIUM_API}/voices/embeddings/${encodeURIComponent(uid)}/default`;
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(embedding, { headers });
      if (r.ok && ((await r.json()) as { found?: boolean }).found) break;
      if (attempt + 1 >= CLONE_POLL_TRIES) {
        console.error("Gradium voice file not ready", r.status);
        return { error: "upstream_error", status: 502 };
      }
      await new Promise((resolve) => setTimeout(resolve, CLONE_POLL_MS));
    }
    const blob = await fetch(`${embedding}/blob?as_safetensors=1`, { headers });
    if (!blob.ok) {
      console.error("Gradium voice file error", blob.status, await blob.text());
      return { error: "upstream_error", status: 502 };
    }
    const voiceFile = await blob.arrayBuffer();
    if (voiceFile.byteLength < 16) return { error: "upstream_error", status: 502 };
    return { voiceFile };
  } finally {
    const removed = await fetch(`${GRADIUM_API}/voices/${encodeURIComponent(uid)}`, {
      method: "DELETE",
      headers,
    }).catch(() => null);
    if (!removed?.ok) console.error("Gradium cloned voice not deleted", uid, removed?.status);
  }
}
