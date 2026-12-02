import { cached, ok, fail } from "@/lib/http";
import { categories, global } from "@/lib/sources/coingecko";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const data = await cached("sectors", 300, async () => {
      const [cats, g] = await Promise.all([categories(), global()]);
      return {
        sectors: cats,
        global: g,
        best: [...cats].sort((a, b) => b.change24h - a.change24h).slice(0, 5),
        worst: [...cats].sort((a, b) => a.change24h - b.change24h).slice(0, 5),
      };
    });
    return ok(data, 300);
  } catch (e) {
    return fail(e);
  }
}
