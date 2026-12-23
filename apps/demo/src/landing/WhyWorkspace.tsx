import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { docsPath } from "../docs/paths";
import { SectionHeading } from "./SectionHeading";

const moves = [
  {
    title: "Filter from any chart",
    body: "Click a bar or drag a range. Every other view narrows to the same rows.",
    topic: "filters",
  },
  {
    title: "Trace a mark to its rows",
    body: "Alt-click a bar, a point, or a total to see the source records behind it.",
    topic: "trace",
  },
  {
    title: "Write formulas you can check",
    body: "A calculated field shows what it depends on, and previews before any chart uses it.",
    topic: "calculated-fields",
  },
];

export function WhyWorkspace() {
  return (
    <section aria-labelledby="why-heading">
      <SectionHeading
        id="why-heading"
        heading="What you can do in every view"
      />
      <ul className="mt-6 grid gap-x-10 gap-y-6 md:grid-cols-3">
        {moves.map(({ title, body, topic }) => (
          <li key={title} className="group relative">
            <h3 className="font-semibold text-site-ink">
              <Link
                to={docsPath(topic)}
                className="inline-flex items-center gap-1.5 after:absolute after:inset-0 after:content-[''] group-hover:text-site-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {title}
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </h3>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              {body}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
