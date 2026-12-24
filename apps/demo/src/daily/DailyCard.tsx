import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  assetPath,
  dailyPath,
  formatDay,
  kindLabel,
  type DailyEntry,
} from "./corpus";

/** Wraps each case-insensitive match of `query` in a mark. */
export function highlight(text: string, query: string): ReactNode {
  const needle = query.trim().toLowerCase();
  if (!needle) return text;
  const parts: ReactNode[] = [];
  let from = 0;
  const lower = text.toLowerCase();
  for (
    let at = lower.indexOf(needle);
    at !== -1;
    at = lower.indexOf(needle, from)
  ) {
    parts.push(text.slice(from, at));
    parts.push(
      <mark key={at} className="rounded-sm bg-site-accent/15 text-inherit">
        {text.slice(at, at + needle.length)}
      </mark>
    );
    from = at + needle.length;
  }
  parts.push(text.slice(from));
  return parts;
}

/**
 * A picture of the piece's lead graphic, whole and centered in a 16:10 frame,
 * or a quiet placeholder of the same size. The frame stays white in dark mode
 * because the pictures are light.
 */
export function DailyThumb({
  entry,
  className = "",
  aspect = "aspect-[16/10]",
  sizes = "(min-width: 1024px) 25vw, (min-width: 640px) 50vw, 100vw",
}: {
  entry: DailyEntry;
  className?: string;
  aspect?: string;
  /** How wide the frame shows, so the browser picks the 640 or 1440 copy. */
  sizes?: string;
}) {
  return (
    <div
      className={`${aspect} overflow-hidden rounded-md border border-border bg-white ${className}`}
    >
      {entry.thumb && (
        <img
          src={assetPath(entry.thumb)}
          srcSet={`${assetPath(entry.thumb.replace(".webp", "-640.webp"))} 640w, ${assetPath(entry.thumb)} 1440w`}
          sizes={sizes}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-contain"
        />
      )}
    </div>
  );
}

/** A piece's day, format, and industry, spaced apart on one line. */
function EntryFacts({
  entry,
  query,
  className,
}: {
  entry: DailyEntry;
  query: string;
  className: string;
}) {
  return (
    <p
      className={`flex flex-wrap gap-x-3 text-xs tabular-nums text-muted-foreground ${className}`}
    >
      {entry.original ? (
        <span>
          After {entry.original.author}, {entry.original.year}
        </span>
      ) : (
        <time dateTime={entry.published}>{formatDay(entry.published)}</time>
      )}
      <span>{kindLabel(entry)}</span>
      <span>{highlight(entry.industry, query)}</span>
    </p>
  );
}

/** One piece as a card: picture, day and format, title, and its question. */
export function DailyCard({
  entry,
  query = "",
  showQuestion = true,
}: {
  entry: DailyEntry;
  query?: string;
  showQuestion?: boolean;
}) {
  return (
    <article className="group relative min-w-0">
      <DailyThumb
        entry={entry}
        className="transition-colors duration-150 group-hover:border-site-accent/60"
      />
      <EntryFacts entry={entry} query={query} className="mt-2" />
      <h3 className="mt-0.5 text-[15px] font-semibold leading-snug text-site-ink">
        <Link
          to={dailyPath(entry)}
          className="after:absolute after:inset-0 after:content-[''] group-hover:text-site-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {highlight(entry.title, query)}
        </Link>
      </h3>
      {showQuestion && (
        <p className="mt-1 text-sm leading-snug text-muted-foreground">
          {highlight(entry.question, query)}
        </p>
      )}
    </article>
  );
}

/** One piece as a dense row: small picture, title over its question, and when and what. */
export function DailyRow({
  entry,
  query = "",
}: {
  entry: DailyEntry;
  query?: string;
}) {
  return (
    <li className="group relative grid grid-cols-[4.5rem_minmax(0,1fr)] items-start gap-x-3 py-2.5 sm:grid-cols-[6rem_minmax(0,1fr)_11rem] sm:gap-x-4">
      <DailyThumb
        entry={entry}
        sizes="96px"
        className="transition-colors duration-150 group-hover:border-site-accent/60"
      />
      <div className="min-w-0">
        <h3 className="text-[15px] font-semibold leading-snug text-site-ink">
          <Link
            to={dailyPath(entry)}
            className="after:absolute after:inset-0 after:content-[''] group-hover:text-site-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {highlight(entry.title, query)}
          </Link>
        </h3>
        <p className="mt-0.5 text-sm leading-snug text-muted-foreground">
          {highlight(entry.question, query)}
        </p>
        <EntryFacts entry={entry} query={query} className="mt-0.5 sm:hidden" />
      </div>
      <EntryFacts
        entry={entry}
        query={query}
        className="hidden leading-relaxed sm:flex"
      />
    </li>
  );
}
