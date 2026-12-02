"use client";

import clsx from "clsx";
import { Card, ErrorState, Skeleton } from "@/components/ui/Card";
import { Sparkline } from "@/components/ui/Charts";
import { useApi } from "@/lib/useApi";
import { readNews } from "@/lib/reads";
import { pct, since, toneClass } from "@/lib/format";

/** Below a twentieth of a percent, "-0.0%" reads as a bug rather than as stillness. */
const FLAT = 0.05;
const moveLabel = (move: number) => (Math.abs(move) < FLAT ? "flat" : pct(move, Math.abs(move) >= 1 ? 1 : 2));
/**
 * A flat reading is neither good nor bad, and neither is a move the model already
 * called noise — colouring those green would contradict the ranking underneath.
 */
const NOISE_FLOOR = 1.2;
const moveTone = (move: number, unusualness: number | null) =>
  Math.abs(move) < FLAT || (unusualness ?? 0) < NOISE_FLOOR ? "text-[var(--faint)]" : toneClass(move);

type Story = {
  id: string;
  title: string;
  summary: string | null;
  url: string;
  source: string;
  alsoIn: string[];
  publishedAt: number;
  coin: string | null;
  move: number | null;
  unusualness: number | null;
  series: number[] | null;
  publishedIndex: number | null;
  score: number;
  reactionState: "measured" | "tooEarly" | "outOfRange" | "noCoin" | "noPrices";
};

type News = {
  stories: Story[];
  sources: string[];
  missed: string[];
  total: number;
  measured: number;
};

/** Plain-English read on how big the move was for that coin, on that day. */
const strength = (u: number | null) => {
  if (u == null) return null;
  if (u >= 3) return "far bigger than usual";
  if (u >= 2) return "twice its usual half-hour move";
  if (u >= 1.2) return "bigger than usual";
  return "about its usual drift";
};

function Byline({ story }: { story: Story }) {
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10.5px] text-[var(--faint)]">
      <span className="text-[var(--muted)]">{story.source}</span>
      {story.alsoIn.length > 0 && <span>+ {story.alsoIn.join(", ")}</span>}
      <span>·</span>
      <span>{since(story.publishedAt)}</span>
    </div>
  );
}

/** Why a story carries no reaction figure, in the words that are actually true. */
const WHY_BLANK: Record<Story["reactionState"], string> = {
  measured: "Its coin barely moved in the half hour after: about its usual drift, so there is no reaction to chart.",
  tooEarly: "Published moments ago — the half hour it is judged on has not finished yet.",
  outOfRange: "Published too long ago to read the market's reaction to it.",
  noCoin: "No major coin named in this headline, so there is nothing to measure it against.",
  noPrices: "Price data could not be read just now, so the reaction is unknown.",
};

/** The evidence: what the coin did over the half hour after the story landed. */
function Reaction({ story, big = false }: { story: Story; big?: boolean }) {
  if (story.reactionState === "tooEarly") {
    return <span className="text-[10.5px] text-[var(--faint)]">{story.coin} · too early to tell</span>;
  }
  if (story.move == null || story.coin == null) return null;

  return (
    <div className={clsx("flex items-baseline gap-1.5", big ? "text-[15px]" : "text-[11px]")}>
      <span className="font-medium text-[var(--muted)]">{story.coin}</span>
      <span className={clsx("tnum font-semibold", moveTone(story.move, story.unusualness))}>
        {moveLabel(story.move)}
      </span>
      {big && <span className="text-[10.5px] text-[var(--faint)]">in the 30 min after</span>}
    </div>
  );
}

/** How many stories the card shows at most: one lead and four beneath it. */
const SHOWN = 5;
const DAY_MS = 24 * 3600_000;

/**
 * A story is notable when the market moved after it, or when more than one outlet
 * ran it. Everything else is the feed's ordinary churn and stays off the card.
 * Movers rank first by the route's score; corroborated-only stories follow, most
 * outlets first, then newest.
 */
function notable(stories: Story[]) {
  const now = Date.now();
  const moved = (s: Story) => s.unusualness != null && s.unusualness >= NOISE_FLOOR;
  return stories
    .filter((s) => now - s.publishedAt <= DAY_MS && (moved(s) || s.alsoIn.length > 0))
    .sort(
      (a, b) =>
        Number(moved(b)) - Number(moved(a)) ||
        b.score - a.score ||
        b.alsoIn.length - a.alsoIn.length ||
        b.publishedAt - a.publishedAt,
    )
    .slice(0, SHOWN);
}

export function NewsCard() {
  const { data, error, isLoading, refresh } = useApi<News>("/api/crypto/news", 300_000);

  const picked = notable(data?.stories ?? []);
  // A quiet day still shows something: the newest headlines, labelled as such.
  const quiet = data != null && picked.length === 0;
  const shown = quiet ? [...data.stories].sort((a, b) => b.publishedAt - a.publishedAt).slice(0, 3) : picked;
  const [lead, ...secondary] = shown;

  return (
    <Card
      read={data ? readNews(data) : null}
      weight="primary"
      hideTitle
      title="Crypto news"
      subtitle={
        data
          ? quiet
            ? `Quiet day · nothing moved a market or ran in more than one outlet · latest ${shown.length} shown`
            : `The ${picked.length} most notable of the latest stories`
          : "The stories that moved a market or ran across outlets"
      }
      info={
        <>
          <p>
            Headlines from Cointelegraph, Decrypt, The Block and CoinDesk, straight from their own feeds. When
            two outlets word the same story closely enough to recognise, it appears once under whoever published
            first, with the others named beneath it. Rewrites that share few words still slip through as
            separate entries — the matching errs towards showing a story twice rather than hiding one.
          </p>
          <p>
            <strong className="text-[var(--text)]">What makes the cut:</strong> at most five of the most recent
            stories, and only notable ones. A story is notable if its coin moved more than usual in the half
            hour after it published, or if more than one outlet ran it. Stories that moved a market come first,
            biggest recent reaction on top; stories that only ran across outlets follow, most outlets first. Each
            reaction is compared against how much that coin normally moves in half an hour today. On a quiet day
            with nothing notable, the card says so and shows the three newest headlines instead.
          </p>
          <p>
            <strong className="text-[var(--text)]">This is not cause and effect.</strong> A story publishing two
            minutes before a jump did not necessarily cause it — the market may have been moving anyway, or both
            may be reacting to something else entirely. It shows which headlines arrived alongside real movement,
            nothing more.
          </p>
          <p className="text-[var(--faint)]">
            Only stories naming one of about twenty major coins can be measured, and only within the last sixteen
            hours of price data; older or unmatched stories can still make the cut by running across outlets. A story less than half an hour old says
            &quot;too early to tell&quot;, because the window it is judged on has not finished yet.
          </p>
        </>
      }
      note={
        data
          ? `${data.measured} of ${data.total} matched to a coin and measured${data.missed.length ? ` · no reply from ${data.missed.join(", ")}` : ""}`
          : undefined
      }
    >
      {isLoading && <Skeleton className="h-[420px] w-full" />}
      {error && !data && <ErrorState message={error} onRetry={refresh} />}

      {lead && (
        <div className="space-y-3">
          {/* Lead story: the headline that landed next to the biggest move. */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            <a
              href={lead.url}
              target="_blank"
              rel="noopener noreferrer"
              className="group lg:col-span-2"
            >
              <h4 className="text-[19px] font-semibold leading-snug tracking-tight text-[var(--text)] group-hover:text-[var(--accent)]">
                {lead.title}
              </h4>
              {lead.summary && (
                <p className="mt-2 line-clamp-3 max-w-2xl text-[12.5px] leading-relaxed text-[var(--muted)]">
                  {lead.summary}
                </p>
              )}
              <div className="mt-2">
                <Byline story={lead} />
              </div>
            </a>

            {lead.series && lead.series.length > 1 ? (
              <div className="rounded-lg border border-[var(--border)] p-2.5">
                <Reaction story={lead} big />
                <div className="relative mt-2">
                  <Sparkline data={lead.series} height={54} />
                  {lead.publishedIndex != null && (
                    <div
                      className="pointer-events-none absolute inset-y-0 border-l border-dashed border-[var(--accent)]"
                      style={{ left: `${(lead.publishedIndex / (lead.series.length - 1)) * 100}%` }}
                    />
                  )}
                </div>
                <div className="mt-1 flex items-baseline justify-between text-[9.5px] text-[var(--faint)]">
                  <span>1h before</span>
                  <span className="text-[var(--accent)]">published</span>
                  <span>1h after</span>
                </div>
                {strength(lead.unusualness) && (
                  <p className="mt-1.5 text-[10.5px] leading-relaxed text-[var(--muted)]">
                    {strength(lead.unusualness)} for {lead.coin} today.
                  </p>
                )}
              </div>
            ) : (
              <div className="flex items-center justify-center rounded-lg border border-dashed border-[var(--border)] p-3 text-center text-[10.5px] text-[var(--muted)]">
                {WHY_BLANK[lead.reactionState]}
              </div>
            )}
          </div>

          {/* The rest of the notable stories, sized beneath the lead. */}
          {secondary.length > 0 && (
            <div className="grid grid-cols-1 gap-2 border-t border-[var(--border)] pt-3 md:grid-cols-2 xl:grid-cols-4">
              {secondary.map((s) => (
                <a
                  key={s.id}
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group rounded-lg border border-[var(--border)] p-2.5 transition-colors hover:border-[var(--accent)]"
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <Reaction story={s} />
                    {s.unusualness != null && s.unusualness >= 1.2 && (
                      <span className="rounded bg-[var(--accent-soft)] px-1 py-0.5 text-[9px] font-medium uppercase tracking-wider text-[var(--accent)]">
                        moved
                      </span>
                    )}
                  </div>
                  <h5 className="line-clamp-3 text-[12.5px] font-medium leading-snug text-[var(--text)] group-hover:text-[var(--accent)]">
                    {s.title}
                  </h5>
                  <div className="mt-1.5">
                    <Byline story={s} />
                  </div>
                </a>
              ))}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
