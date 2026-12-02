import { cached, ok, fail } from "@/lib/http";
import { revenueGrowth } from "@/lib/sources/llama";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const kind = new URL(req.url).searchParams.get("kind") === "holders" ? "holders" : "revenue";
  try {
    const rows = await cached(`revenue-growth:${kind}`, 600, () => revenueGrowth(kind));
    return ok({ kind, rows }, 600);
  } catch (e) {
    return fail(e);
  }
}
