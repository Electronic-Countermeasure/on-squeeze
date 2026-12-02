import { ok, fail } from "@/lib/http";
import { fundingBoard } from "@/lib/funding";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return ok(await fundingBoard(), 60);
  } catch (e) {
    return fail(e);
  }
}
