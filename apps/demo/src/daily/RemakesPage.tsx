import { ExternalLink } from "lucide-react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { inlineLinkClass } from "../docs/components/chrome";
import { SiteNav } from "../landing/SiteNav";
import { dailyPath, remakeEntries, type DailyOriginal } from "./corpus";
import { DailyThumb } from "./DailyCard";
import { DailyMeta } from "./DailyMeta";
import { useDailyCatalog } from "./useDailyCatalog";

/** Who made the published chart a piece remakes, linked to it. */
export function OriginalCredit({
  original,
  className = "",
}: {
  original: DailyOriginal;
  className?: string;
}) {
  return (
    <p className={`text-sm leading-relaxed text-muted-foreground ${className}`}>
      After{" "}
      <a href={original.url} className={cn("relative z-10", inlineLinkClass)}>
        {original.title}
        <ExternalLink
          className="ml-1 inline size-3.5 align-[-2px]"
          aria-hidden="true"
        />
      </a>{" "}
      by {original.author}
      {original.publisher && `, ${original.publisher}`}, {original.year}
    </p>
  );
}

export default function RemakesPage() {
  const { data, error } = useDailyCatalog();
  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 sm:px-6">
      <DailyMeta
        heading="Remakes"
        description="Well-known published charts, rebuilt in explorEDA from public data. Each one credits and links the original."
      />
      <SiteNav current="remakes" />
      <main>
        <header className="max-w-2xl pb-8 pt-10">
          <h1 className="text-4xl font-bold tracking-[-0.03em] text-site-ink sm:text-5xl">
            Remakes
          </h1>
          <p className="mt-3 text-base leading-relaxed text-muted-foreground sm:text-lg">
            Well-known published charts, rebuilt as explorEDA text from public
            data. The designs belong to their authors, who had no part in these
            copies. Open the original first.
          </p>
        </header>
        {!data && (
          <p className="min-h-96 py-10" role={error ? "alert" : "status"}>
            {error || "Loading the collection…"}
          </p>
        )}
        {data && (
          <ul className="grid grid-cols-1 gap-x-8 gap-y-10 sm:grid-cols-2">
            {remakeEntries(data.entries).map((entry) => (
              <li key={entry.id} className="group relative min-w-0">
                <DailyThumb
                  entry={entry}
                  sizes="(min-width: 640px) 50vw, 100vw"
                  className="transition-colors duration-150 group-hover:border-site-accent/60"
                />
                <h2 className="mt-3 text-lg font-semibold leading-snug text-site-ink">
                  <Link
                    to={dailyPath(entry)}
                    className="after:absolute after:inset-0 after:content-[''] group-hover:text-site-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {entry.title}
                  </Link>
                </h2>
                <OriginalCredit original={entry.original!} className="mt-0.5" />
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  {entry.summary}
                </p>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
