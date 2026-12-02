import { cached, ok, fail } from "@/lib/http";
import { analyse, loadWindow, RULES } from "@/lib/volLiquidity";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    // An hour: Binance publishes one new day a day, and finished days come from disk,
    // so a refresh downloads at most the day or two not yet saved.
    const data = await cached("crypto:vol-liquidity", 3600, async () => {
      const { days, failed } = await loadWindow(Date.now());
      if (days.length < 30) throw new Error(`only ${days.length} of ${RULES.days} days of Binance history loaded`);
      return { ...analyse(days), rules: RULES, failed };
    });
    return ok(data, 3600);
  } catch (e) {
    return fail(e);
  }
}
