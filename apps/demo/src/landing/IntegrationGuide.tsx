import orderBookSource from "./OrderBook.example.tsx?raw";
import ordersExplorerSource from "./OrdersExplorer.example.tsx?raw";
import { docsPath } from "../docs/paths";
import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { CodePanel, InstallCommand } from "./CodePanel";
import { SectionHeading } from "./SectionHeading";

const requirements = [
  "React 18 or 19",
  "A viewport at least 1024 pixels wide",
  "WebGL, for the 3D scatter plot only",
];

export function IntegrationGuide() {
  return (
    <section
      aria-labelledby="integration-heading"
      id="integration"
      tabIndex={-1}
      className="scroll-mt-8 focus:outline-none"
    >
      <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)]">
        <div className="min-w-0">
          <SectionHeading
            id="integration-heading"
            heading="Embed it in a React app"
          >
            Pass your rows in. Edits come back as JSON settings for your app to
            store.
          </SectionHeading>
          <div className="mt-6">
            <InstallCommand command="pnpm add exploreda" />
          </div>
          <h3 className="mt-8 text-sm font-semibold text-site-ink">Requires</h3>
          <ul className="mt-1.5 space-y-1 text-sm text-muted-foreground">
            {requirements.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <Link
            to={docsPath("developers")}
            className="mt-6 inline-flex items-center gap-1 rounded-sm text-sm font-medium text-site-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Read the React guide
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
        <CodePanel
          files={[
            { name: "OrdersExplorer.tsx", code: ordersExplorerSource },
            { name: "OrderBook.tsx", code: orderBookSource },
          ]}
        />
      </div>
    </section>
  );
}
