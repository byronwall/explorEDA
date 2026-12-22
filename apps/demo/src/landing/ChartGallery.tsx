import { ActionTooltip } from "@/components/ui/tooltip";
import { Link } from "react-router-dom";
import { catalogue as docsPages } from "../docs/catalogue";
import { docsPath } from "../docs/paths";
import { SectionHeading } from "./SectionHeading";

const views = docsPages.filter((page) => page.chartType);

/** Every chart and table view, each linking to its guide. */
export function ChartGallery() {
  return (
    <section aria-labelledby="views-heading" id="views" className="scroll-mt-8">
      <SectionHeading
        id="views-heading"
        heading={`${views.length} chart and table views`}
      />
      <ul className="-mx-2.5 mt-5 grid grid-cols-2 gap-x-6 sm:grid-cols-3 lg:grid-cols-5">
        {views.map(({ topic, title, summary, icon: Icon }) => (
          <li key={topic}>
            <ActionTooltip content={summary}>
              <Link
                to={docsPath(topic)}
                className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-site-ink transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                {title}
              </Link>
            </ActionTooltip>
          </li>
        ))}
      </ul>
    </section>
  );
}
