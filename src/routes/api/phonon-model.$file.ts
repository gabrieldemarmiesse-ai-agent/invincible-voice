import { createFileRoute } from "@tanstack/react-router";
import "@tanstack/react-start";
import { getUserContext } from "@/lib/server-user";
import { phononModelFile } from "@/lib/server-phonon";

export const Route = createFileRoute("/api/phonon-model/$file")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const ctx = await getUserContext(request);
        if (ctx instanceof Response) return ctx;
        return phononModelFile(params.file);
      },
    },
  },
});
