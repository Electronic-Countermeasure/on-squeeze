import { cached, ok, fail } from "@/lib/http";
import { blsSeries } from "@/lib/sources/macro";

export const dynamic = "force-dynamic";

// BLS allows only 25 unauthenticated requests per day, and the data updates
// monthly, so this is cached for six hours.
const TTL = 6 * 3600;

export async function GET() {
  try {
    const data = await cached("macro:cpi", TTL, async () => {
      const [cpi, core, unemployment] = await Promise.all([
        blsSeries("cpi"),
        blsSeries("coreCpi").catch(() => []),
        blsSeries("unemployment").catch(() => []),
      ]);

      const latest = cpi.at(-1);
      const prev = cpi.at(-2);

      return {
        cpi,
        core,
        unemployment,
        headline: latest
          ? {
              label: latest.label,
              yoy: latest.yoy,
              mom: latest.mom,
              accelerating: latest.yoy != null && prev?.yoy != null ? latest.yoy > prev.yoy : null,
            }
          : null,
        coreHeadline: core.at(-1) ? { label: core.at(-1)!.label, yoy: core.at(-1)!.yoy } : null,
        unemploymentHeadline: unemployment.at(-1)
          ? { label: unemployment.at(-1)!.label, value: unemployment.at(-1)!.value }
          : null,
      };
    });
    return ok(data, TTL);
  } catch (e) {
    return fail(e);
  }
}
