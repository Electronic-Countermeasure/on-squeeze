import { ok, fail } from "@/lib/http";
import { fedOdds } from "@/lib/sources/fed";

export const dynamic = "force-dynamic";

// Kalshi is cached 5 minutes and the New York Fed an hour, inside `fedOdds`.
export async function GET() {
  try {
    return ok(await fedOdds(), 300);
  } catch (e) {
    return fail(e);
  }
}
