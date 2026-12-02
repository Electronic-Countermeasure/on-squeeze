/**
 * The one runnable check on the whale tags: `node scripts/whales-check.mts`.
 *
 * Covers what can be silently wrong: a hedge needs the SAME coin held as spot and in
 * enough size, U-prefixed spot names count, a long is never "hedged", a balanced tag
 * needs both sides and real size, and the maker test needs share AND volume.
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

registerHooks({
  resolve(spec, ctx, next) {
    if (spec.startsWith("@/")) return next(pathToFileURL(resolve("src", spec.slice(2) + ".ts")).href, ctx);
    return next(spec, ctx);
  },
});

const { accountTags, looksLikeMaker, spotValues } = await import("../src/lib/sources/hyperliquid.ts");

// Short BTC $10M with $6M of UBTC on spot: hedged. Short ETH with no spot: not.
{
  const t = accountTags(
    [
      { coin: "BTC", side: "short", notional: 10e6 },
      { coin: "ETH", side: "short", notional: 5e6 },
    ],
    new Map([["UBTC", 6e6]]),
  );
  assert.deepEqual(t[0].tags, ["hedged"]);
  assert.ok(Math.abs(t[0].hedgeRatio! - 0.6) < 1e-9);
  assert.deepEqual(t[1].tags, []);
  assert.equal(t[1].hedgeRatio, null);
}

// Too little spot to count, and a long is never a hedge.
{
  const t = accountTags(
    [
      { coin: "HYPE", side: "short", notional: 10e6 },
      { coin: "BTC", side: "long", notional: 1e6 },
    ],
    new Map([["HYPE", 40_000], ["UBTC", 10e6]]),
  );
  assert.ok(!t[0].tags.includes("hedged"), "$40k of spot against a $10M short is not a hedge");
  assert.ok(!t[1].tags.includes("hedged"));
}

// Balanced: $5M long against $4.5M short; not balanced when tiny or one-sided.
{
  const book = (l: number, s: number) =>
    accountTags([{ coin: "BTC", side: "long", notional: l }, { coin: "ETH", side: "short", notional: s }], new Map());
  assert.ok(book(5e6, 4.5e6).every((p) => p.tags.includes("balanced")));
  assert.ok(!book(5e5, 4.5e5)[0].tags.includes("balanced"), "under $1M gross is noise");
  assert.ok(!book(9e6, 1e6)[0].tags.includes("balanced"));
}

// A squatter token named like the perp is priced on its OWN market, not the perp's:
// 2M of the old TRUMP meme at $0.001 is $2,000, whatever the TRUMP perp trades at.
{
  const usd = spotValues(
    [{ coin: "TRUMP", token: 10, total: "2000000" }, { coin: "UBTC", token: 197, total: "60" }, { coin: "NOPAIR", token: 999, total: "5" }],
    new Map([[10, "@9"], [197, "@142"]]),
    new Map([["@9", 0.001], ["@142", 100_000], ["TRUMP", 1.85]]),
  );
  assert.equal(usd.get("TRUMP"), 2_000);
  assert.equal(usd.get("UBTC"), 6e6);
  assert.equal(usd.has("NOPAIR"), false, "a token with no market counts for nothing");
}
{
  const t = accountTags([{ coin: "TRUMP", side: "short", notional: 5e6 }], new Map([["TRUMP", 2_000]]));
  assert.deepEqual(t[0].tags, []);
}

// Maker: needs both a high resting share and firm-sized volume.
assert.equal(looksLikeMaker({ makerShare: 0.9, volume: 5e9 }), true);
assert.equal(looksLikeMaker({ makerShare: 0.9, volume: 3e7 }), false);
assert.equal(looksLikeMaker({ makerShare: 0.3, volume: 5e9 }), false);
assert.equal(looksLikeMaker(null), false);

console.log("whales-check: ok");
