import { supabase } from "@/integrations/supabase/client";

/** fetch() that attaches the signed-in user's session to our own API routes. */
export async function authFetch(input: string, init: RequestInit = {}) {
  const { data } = await supabase.auth.getSession();
  const headers = new Headers(init.headers);
  if (data.session) headers.set("authorization", `Bearer ${data.session.access_token}`);
  return fetch(input, { ...init, headers });
}

export const ERROR_HINTS: Record<string, string> = {
  no_ai_key: "Ajoutez votre clé Claude, ChatGPT ou Mistral dans les Paramètres (⚙).",
  ai_key_rejected:
    "Votre clé d'IA est refusée par le fournisseur. Vérifiez-la ou remplacez-la dans les Paramètres (⚙).",
  ai_no_credit:
    "Votre compte d'IA (Claude, ChatGPT ou Mistral) n'a plus de crédit ou a atteint sa limite. Ajoutez du crédit chez le fournisseur, puis réessayez.",
  phonon_not_configured:
    "La voix intégrée n'est pas disponible sur ce site pour le moment. Vous pouvez choisir ElevenLabs ou Kyutai (Gradium) dans les Paramètres (⚙).",
  voice_unavailable:
    "Votre voix n'a pas pu être chargée. Vérifiez votre connexion, ou choisissez-la à nouveau dans les Paramètres (⚙).",
  voice_text_too_long:
    "Ce message dépasse 1 500 caractères, la limite de l'offre gratuite Gradium. Raccourcissez-le ou passez à une offre payante.",
};

/** Tells apart a refused generation, an unreachable site and a browser that could not play the sound. */
export function ttsErrorMessage(err: unknown, fallback: string, lang: "fr" | "en") {
  const message = err instanceof Error ? err.message : "";
  if (ERROR_HINTS[message]) return ERROR_HINTS[message];
  if (typeof DOMException !== "undefined" && err instanceof DOMException) {
    return lang === "fr"
      ? `Le son a bien été généré, mais votre navigateur n'a pas pu le lire (${err.name}). Touchez « Lire » à nouveau.`
      : `The sound was generated, but your browser could not play it (${err.name}). Tap "Play" again.`;
  }
  if (err instanceof TypeError) {
    return lang === "fr"
      ? "Le site n'a pas pu être joint. Vérifiez votre connexion ou désactivez votre bloqueur de contenu."
      : "The site could not be reached. Check your connection or turn off your content blocker.";
  }
  const code = /^[a-z_]{3,40}$/.test(message) ? ` (${message})` : "";
  return fallback + code;
}
