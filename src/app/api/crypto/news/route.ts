import { cached, ok, fail } from "@/lib/http";
import { cryptoNews } from "@/lib/sources/news";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const data = await cached("crypto:news", 300, async () => {
      const { stories, sources, missed } = await cryptoNews();

      // Only the four biggest carry a price series; on the rest it would inflate the
      // payload for a sparkline nothing draws.
      const ranked = stories.slice(0, 24).map((s, i) => (i < 4 ? s : { ...s, series: null, publishedIndex: null, summary: null }));

      return {
        stories: ranked,
        sources,
        missed,
        total: stories.length,
        measured: stories.filter((s) => s.move !== null).length,
      };
    });

    return ok(data, 300);
  } catch (e) {
    return fail(e);
  }
}
