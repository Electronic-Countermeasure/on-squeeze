import { cached, ok, fail } from "@/lib/http";
import { gex } from "@/lib/sources/deribit";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const currency = searchParams.get("currency") === "ETH" ? "ETH" : "BTC";
  const filter = searchParams.get("expiry") === "near" ? "near" : "all";

  try {
    const data = await cached(`gex:${currency}:${filter}`, 300, () => gex(currency, filter));
    return ok(data, 300);
  } catch (e) {
    return fail(e);
  }
}
