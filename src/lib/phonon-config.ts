/** Phonon, the text-to-speech model that runs in the browser. Shared by the server and the page. */

/** Gated on Hugging Face (CC BY-NC 4.0), so /api/phonon-model serves it with the site's token. */
export const PHONON_MODEL = {
  repo: "gradium/phonon-40m-multilingual",
  revision: "1537ce46c64f42903e0d608b132ccb073dac46d2",
  files: { weights: "model.q8.gguf", tokenizer: "tokenizer.json", config: "config.json" },
} as const;

/** Public catalog of ready-made voices, read by the browser straight from Hugging Face. */
export const PHONON_VOICES = {
  repo: "gradium/phonon-voices",
  revision: "0ee17205f254b5abc43b266c8a0f215565c352f7",
} as const;

/** `phonon_voice_id` of the voice cloned from the user's own recording. */
export const PHONON_CLONE = "clone";

/** Spoken when `phonon_voice_id` is empty: a catalog voice in the language of the page. */
export const PHONON_DEFAULT_VOICES = {
  fr: { id: "FXxJ9mANRq6BCTX5", name: "Noémie" },
  en: { id: "NbpkqMVS3CJeq2j8", name: "Zoey" },
} as const;

/** Private bucket holding, per user, the recording a voice was cloned from and its voice file. */
export const VOICE_CLONES_BUCKET = "voice-clones";

export function cloneVoicePath(userId: string, cloneId: string) {
  return `${userId}/${cloneId}/voice.safetensors`;
}
