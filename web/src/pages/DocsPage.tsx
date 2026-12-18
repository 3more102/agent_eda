import {
  ArrowRight,
  BookOpen,
  Check,
  ClipboardList,
  Cpu,
  Layers,
  ShieldCheck,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { Link } from "react-router";
import { cn } from "@/lib/utils";
import { PluginSlot } from "@/plugins";

const WORKFLOW_STEPS: {
  number: string;
  icon: LucideIcon;
  title: string;
  description: string;
}[] = [
  {
    number: "01",
    icon: ClipboardList,
    title: "Capture requirements",
    description:
      "Record function, power range, loads, environment, mechanical limits, and the deliverable you want.",
  },
  {
    number: "02",
    icon: Layers,
    title: "Map blocks and pins",
    description:
      "Resolve functional blocks, exact component variants, packages, pin maps, connectors, and intended nets.",
  },
  {
    number: "03",
    icon: BookOpen,
    title: "Verify component evidence",
    description:
      "Check symbols, footprint geometry, and pin-to-pad mapping against datasheets or other appropriate sources.",
  },
  {
    number: "04",
    icon: Zap,
    title: "Review and simulate",
    description:
      "Inspect the editable schematic, run ERC where available, and simulate the actual circuit against stated criteria.",
  },
  {
    number: "05",
    icon: Cpu,
    title: "Plan and check the PCB",
    description:
      "Review dimensions, layers, clearances, thermal and mechanical constraints, then inspect routing and DRC results.",
  },
];

const COMMANDS = [
  { command: "eda", purpose: "Start the interactive Agent-EDA CLI." },
  { command: "eda model", purpose: "Choose or authenticate a model provider." },
  { command: "eda status", purpose: "Check runtime, provider, profile, and tool status." },
  { command: "eda doctor", purpose: "Diagnose setup and environment problems." },
  { command: "/help", purpose: "See commands available in an active CLI session." },
  { command: "/skills", purpose: "Browse the design guidance available to the agent." },
];

function SectionHeading({
  id,
  eyebrow,
  title,
  description,
}: {
  id: string;
  eyebrow: string;
  title: string;
  description: string;
}) {
  return (
    <div className="max-w-2xl">
      <p className="font-mondwest text-display text-xs tracking-[0.14em] text-primary">
        {eyebrow}
      </p>
      <h2
        id={id}
        className="mt-2 text-xl font-semibold text-foreground sm:text-2xl"
      >
        {title}
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        {description}
      </p>
    </div>
  );
}

export default function DocsPage() {
  return (
    <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col">
      <PluginSlot name="docs:top" />
      <div className="mx-auto w-full max-w-6xl space-y-10 px-4 py-6 sm:px-6 sm:py-8">
        <section className="relative overflow-hidden border border-border bg-card p-6 shadow-sm sm:p-9">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-20 -top-28 size-80 rounded-full bg-primary/10 blur-3xl"
          />
          <div className="relative grid gap-8 lg:grid-cols-[minmax(0,1.3fr)_minmax(15rem,0.7fr)] lg:items-end">
            <div>
              <div className="inline-flex items-center gap-2 border border-primary/25 bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary">
                <Wrench aria-hidden="true" className="size-3.5" />
                BoltzPCB · Electronics design
              </div>
              <h2 className="mt-5 max-w-3xl text-3xl font-semibold leading-tight tracking-tight text-foreground sm:text-4xl">
                From circuit intent to a reviewable board.
              </h2>
              <p className="mt-4 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
                Agent-EDA helps research components, build KiCad libraries and
                schematics, simulate circuits, and work through PCB layout.
                Keep requirements and engineering evidence visible at every
                step.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Link
                  to="/chat"
                  className="inline-flex min-h-10 items-center gap-2 bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                >
                  Start a design conversation
                  <ArrowRight aria-hidden="true" className="size-4" />
                </Link>
                <Link
                  to="/skills"
                  className="inline-flex min-h-10 items-center gap-2 border border-border bg-background-base px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                >
                  Browse design skills
                </Link>
              </div>
            </div>

            <div className="border border-border bg-background-base/70 p-4 sm:p-5">
              <p className="font-mondwest text-display text-xs tracking-[0.14em] text-text-secondary">
                QUICK START
              </p>
              <ol className="mt-4 space-y-3">
                {[
                  "Choose a provider and model with eda model.",
                  "Describe the circuit and its constraints.",
                  "Review parts, assumptions, and generated artifacts.",
                ].map((step, index) => (
                  <li key={step} className="flex items-start gap-3 text-sm">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                      {index + 1}
                    </span>
                    <span className="leading-relaxed text-text-secondary">
                      {step}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        <section aria-labelledby="workflow-title" id="workflow" className="space-y-5">
          <SectionHeading
            id="workflow-title"
            eyebrow="DESIGN WORKFLOW"
            title="Make each engineering step reviewable"
            description="Adapt the sequence to the requested deliverable. These checks guide the work; they are not artificial prerequisites."
          />
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {WORKFLOW_STEPS.map(({ number, icon: Icon, title, description }) => (
              <article
                key={number}
                className="border border-border bg-card/70 p-4 transition-colors hover:bg-card sm:p-5"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="flex size-9 items-center justify-center bg-primary/10 text-primary">
                    <Icon aria-hidden="true" className="size-4" />
                  </span>
                  <span className="font-mono-ui text-xs text-text-tertiary">
                    {number}
                  </span>
                </div>
                <h3 className="mt-4 text-sm font-semibold text-foreground">
                  {title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {description}
                </p>
              </article>
            ))}
          </div>
        </section>

        <section
          aria-labelledby="commands-title"
          id="commands"
          className="grid gap-6 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]"
        >
          <div className="space-y-5">
            <SectionHeading
              id="commands-title"
              eyebrow="CLI REFERENCE"
              title="Useful commands"
              description="Use these from a terminal. In an interactive session, slash commands are entered directly in the prompt."
            />
            <div className="flex flex-wrap gap-2">
              {["/model", "/skills", "/help"].map((command) => (
                <code
                  key={command}
                  className="border border-border bg-background-base px-2.5 py-1.5 font-mono-ui text-xs text-primary"
                >
                  {command}
                </code>
              ))}
            </div>
          </div>
          <div className="divide-y divide-border border border-border bg-card/70">
            {COMMANDS.map(({ command, purpose }) => (
              <div
                key={command}
                className="grid gap-1 px-4 py-3 sm:grid-cols-[9rem_1fr] sm:items-center"
              >
                <code className="font-mono-ui text-xs text-primary">
                  {command}
                </code>
                <span className="text-sm leading-relaxed text-text-secondary">
                  {purpose}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section
          aria-labelledby="principles-title"
          id="evidence"
          className={cn(
            "grid gap-5 border border-primary/20 bg-primary/5 p-5 sm:p-6",
            "md:grid-cols-[auto_1fr]",
          )}
        >
          <span className="flex size-10 items-center justify-center bg-primary/10 text-primary">
            <ShieldCheck aria-hidden="true" className="size-5" />
          </span>
          <div>
            <p className="font-mondwest text-display text-xs tracking-[0.14em] text-primary">
              EVIDENCE FIRST
            </p>
            <h2
              id="principles-title"
              className="mt-2 text-lg font-semibold text-foreground"
            >
              Generated is not the same as verified.
            </h2>
            <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted-foreground">
              Separate user requirements, datasheet evidence, engineering
              assumptions, and unresolved inputs. Inspect native KiCad files and
              relevant ERC, simulation, and DRC results. If a check is skipped
              or unavailable, report it as unverified—do not imply that a design
              is manufacturing-ready.
            </p>
            <ul className="mt-4 grid gap-2 text-sm text-text-secondary sm:grid-cols-2">
              {[
                "Confirm exact parts, packages, and pin-to-pad mapping.",
                "Review generated files instead of trusting file creation alone.",
                "Tie simulation results to the actual circuit and acceptance criteria.",
                "Report partial work, failures, and remaining violations clearly.",
              ].map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-primary"
                  />
                  <span className="leading-relaxed">{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>
      <PluginSlot name="docs:bottom" />
    </div>
  );
}
