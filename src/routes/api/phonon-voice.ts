import { createFileRoute } from "@tanstack/react-router";
import "@tanstack/react-start";
import { PHONON_CLONE, VOICE_CLONES_BUCKET, cloneVoicePath } from "@/lib/phonon-config";
import { clonePhononVoice } from "@/lib/server-phonon";
import { getUserContext, jsonResponse } from "@/lib/server-user";
import { GRADIUM_VOICE_LANGUAGES } from "@/lib/server-voice";

const MAX_SAMPLE_BYTES = 50 * 1024 * 1024;

export const Route = createFileRoute("/api/phonon-voice")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      /** Clones the caller's voice, keeping the recording and the voice file in their storage folder. */
      POST: async ({ request }) => {
        const ctx = await getUserContext(request);
        if (ctx instanceof Response) return ctx;

        let form: FormData;
        try {
          form = await request.formData();
        } catch {
          return jsonResponse({ error: "bad_request" }, 400);
        }
        const audio = form.get("audio_file");
        const name = String(form.get("name") ?? "").trim();
        const language = String(form.get("language") ?? "");
        if (!(audio instanceof File) || audio.size === 0 || !name || name.length > 100) {
          return jsonResponse({ error: "missing_params" }, 400);
        }
        if (!GRADIUM_VOICE_LANGUAGES.includes(language)) {
          return jsonResponse({ error: "bad_language" }, 400);
        }
        if (audio.size > MAX_SAMPLE_BYTES) {
          return jsonResponse({ error: "file_too_large" }, 400);
        }

        const bucket = ctx.supabase.storage.from(VOICE_CLONES_BUCKET);
        const cloneId = crypto.randomUUID();
        const extension = /\.([a-z0-9]{1,5})$/i.exec(audio.name)?.[1].toLowerCase() ?? "bin";
        const samplePath = `${ctx.userId}/${cloneId}/sample.${extension}`;
        const voicePath = cloneVoicePath(ctx.userId, cloneId);
        const fail = async (error: string, status: number) => {
          await bucket.remove([samplePath, voicePath]);
          return jsonResponse({ error }, status);
        };

        const sample = await bucket.upload(samplePath, audio, {
          contentType: audio.type || "application/octet-stream",
        });
        if (sample.error) {
          console.error("Voice sample not stored", sample.error.message);
          return jsonResponse({ error: "storage_error" }, 502);
        }

        const cloned = await clonePhononVoice(audio, language);
        if ("error" in cloned) return fail(cloned.error, cloned.status);

        const voice = await bucket.upload(voicePath, cloned.voiceFile, {
          contentType: "application/octet-stream",
        });
        if (voice.error) {
          console.error("Voice file not stored", voice.error.message);
          return fail("storage_error", 502);
        }

        const saved = await ctx.supabase.from("user_settings").upsert(
          {
            user_id: ctx.userId,
            voice_provider: "phonon",
            phonon_voice_id: PHONON_CLONE,
            phonon_clone_id: cloneId,
            phonon_clone_name: name,
          },
          { onConflict: "user_id" },
        );
        if (saved.error) {
          console.error("Cloned voice not saved", saved.error.message);
          return fail("storage_error", 502);
        }

        const previous = ctx.settings?.phonon_clone_id;
        if (previous) {
          const folder = `${ctx.userId}/${previous}`;
          const { data: old } = await bucket.list(folder);
          if (old?.length) await bucket.remove(old.map((f) => `${folder}/${f.name}`));
        }

        console.log("Voice cloned", { user: ctx.userId, bytes: audio.size, language });
        return jsonResponse({
          voice: { id: PHONON_CLONE, name, description: null, language, own: true },
          clone: { id: cloneId, name, path: voicePath },
        });
      },
    },
  },
});
