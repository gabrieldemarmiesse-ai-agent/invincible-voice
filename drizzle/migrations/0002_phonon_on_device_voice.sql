ALTER TABLE public.user_settings
  ADD COLUMN phonon_voice_id text NOT NULL DEFAULT '',
  ADD COLUMN phonon_clone_id text NOT NULL DEFAULT '',
  ADD COLUMN phonon_clone_name text NOT NULL DEFAULT '';

ALTER TABLE public.user_settings ALTER COLUMN voice_provider SET DEFAULT 'phonon';

INSERT INTO storage.buckets (id, name, public, file_size_limit)
  VALUES ('voice-clones', 'voice-clones', false, 52428800)
  ON CONFLICT (id) DO NOTHING;

CREATE POLICY "own voice clones" ON storage.objects FOR ALL TO authenticated
  USING (bucket_id = 'voice-clones' AND (storage.foldername(name))[1] = auth.uid()::text)
  WITH CHECK (bucket_id = 'voice-clones' AND (storage.foldername(name))[1] = auth.uid()::text);
