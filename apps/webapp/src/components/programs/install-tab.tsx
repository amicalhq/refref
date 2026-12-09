import { type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown, RotateCw } from "lucide-react";
import { CodeCell } from "@refref/ui/components/cells";
import { EntityStatus } from "@refref/ui/components/entity-status";
import {
  Frame,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@refref/ui/components/reui/frame";
import { Button } from "@refref/ui/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@refref/ui/components/ui/collapsible";
import { landingPageOf } from "@refref/types";
import { formatAgo, formatCount } from "@refref/ui/lib/format";
import { config } from "../../lib/config";
import { CodeBlock } from "../code-block";
import { useConsoleQuery, useUrlWorkspaceId } from "../../lib/console";
import type { Program } from "./program-model";

const day = 24 * 60 * 60 * 1000;

/** A code sample behind a "Show" disclosure, for a secondary step. */
function CodeDisclosure({ code, label }: { code: string; label: string }) {
  return (
    <Collapsible>
      <CollapsibleTrigger className="text-muted-foreground hover:text-foreground group flex items-center gap-1 text-[12px]">
        Show the {label}
        <ChevronDown className="size-3.5 transition-transform group-data-[panel-open]:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2">
        <CodeBlock label={label} code={code} />
      </CollapsibleContent>
    </Collapsible>
  );
}

/** One numbered install step. */
function Step({
  number,
  title,
  children,
}: {
  number: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <li className="grid grid-cols-[1.5rem_1fr] gap-3">
      <span className="bg-muted text-muted-foreground mt-0.5 grid size-6 place-items-center rounded-full text-[11px] font-medium tabular-nums">
        {number}
      </span>
      <div className="min-w-0 space-y-2">
        <h3 className="text-[13px] font-medium">{title}</h3>
        {children}
      </div>
    </li>
  );
}

const landingSnippet = `<script src="${config.assetsURL}/attribution.v1.js" data-api-url="${config.apiURL}"></script>`;

export const widgetSnippet = `<script src="${config.assetsURL}/widget.v1.js"></script>
<script>
async function widgetToken() {
  const response = await fetch('/refref/widget-token', { credentials: 'same-origin' });
  if (!response.ok) throw new Error('Widget authorization failed');
  return (await response.json()).token;
}
async function showReferralWidget() {
  // The token names the Program; the page names none.
  await window.RefRef.init({
    token: await widgetToken(),
    // The Widget gets a new token when one expires.
    getToken: widgetToken,
    apiUrl: '${config.apiURL}'
    // Inline in a page instead of a launcher: mount: '#refer'
  });
}
// Any element with a data-refref-open attribute opens the Widget, for
// example <button data-refref-open>Refer a friend</button>.
showReferralWidget().catch((error) => console.error('RefRef Widget', error));
</script>`;

const tokenSnippet = (program: Program) => `import { SignJWT } from "jose";

// Trusted Project backend only. Authorize the logged-in user to see the
// participant before issuing a token. programId is the Program that the
// Widget shows: the customer joins it at the first Widget load. The subject
// is your external ID of the participant, and participantKind is
// 'individual' or 'group'. The email is optional: RefRef keeps it as
// contact data.
const token = await new SignJWT({
  programId: '${program.id}', scope: 'widget:read',
  participantKind: 'individual', email: user.email
})
  .setProtectedHeader({ alg: 'HS256', typ: 'refref-widget+jwt' })
  .setAudience('refref-widget')
  .setSubject(externalId)
  .setIssuedAt()
  .setExpirationTime('15m')
  .sign(new TextEncoder().encode(projectClientSecret));`;

const enrollSnippet = (
  program: Program,
) => `// Your server, with a Workspace API key.
await fetch('${config.apiURL}/v1/enrollments', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey },
  body: JSON.stringify({
    projectId: '${program.projectId}',
    programId: '${program.id}',
    participant: { kind: 'individual', externalId: user.id }
  })
});`;

const loyaltyEventSnippet = (program: Program) =>
  `// Your server: any event a rule names, for example a custom one.
await fetch('${config.apiURL}/v1/track/events', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey },
  body: JSON.stringify({
    type: 'custom_review_posted',
    projectId: '${program.projectId}',
    sourceEventId: review.id,
    occurredAt: new Date().toISOString(),
    participant: { kind: 'individual', externalId: user.id }
  })
});`;

const signupSnippet = (
  program: Program,
) => `// Your server, when the account is created. The landing script keeps
// the referral click in the refref_handle cookie of the browser.
const handle = request.cookies.refref_handle;
await fetch('${config.apiURL}/v1/track/events', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey },
  body: JSON.stringify({
    type: 'signup',
    projectId: '${program.projectId}',
    sourceEventId: user.id,
    occurredAt: user.createdAt,
    participant: { kind: 'individual', externalId: user.id },
    ...(handle && { identify: { handle } })
  })
});`;

const codeSignupSnippet = (
  program: Program,
) => `// Your server, when the account is created. Your sign-up form asks for
// a referral code; RefRef finds the customer who owns it.
await fetch('${config.apiURL}/v1/track/events', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey },
  body: JSON.stringify({
    type: 'signup',
    projectId: '${program.projectId}',
    sourceEventId: user.id,
    occurredAt: user.createdAt,
    participant: { kind: 'individual', externalId: user.id },
    ...(form.referralCode && { refCode: form.referralCode.trim() })
  })
});`;

const identifySnippet = (
  program: Program,
) => `// The signup counts later, for example at email verification. Identify
// the browser when the account is created:
const handle = request.cookies.refref_handle;
if (handle)
  await fetch('${config.apiURL}/v1/identify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey },
    body: JSON.stringify({
      projectId: '${program.projectId}',
      handle,
      participant: { kind: 'individual', externalId: user.id }
    })
  });
// Then send the signup event, without identify, when it counts.`;

const purchaseSnippet = (
  program: Program,
) => `// Your server, after a payment succeeds. No cookie is needed.
await fetch('${config.apiURL}/v1/track/events', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey },
  body: JSON.stringify({
    type: 'purchase',
    projectId: '${program.projectId}',
    participant: { kind: 'individual', externalId: user.id },
    purchase: {
      resourceType: 'invoice',
      externalResourceId: invoice.id,
      paidAt: invoice.paidAt,
      currency: 'USD',
      currencyExponent: 2,
      paidAmountMinor: '4900',
      taxMinor: '0',
      commissionableAmountMinor: '4900'
    }
  })
});`;

/**
 * The Widget install steps of a referral Program, under its designer in the
 * Widget tab.
 */
export function WidgetInstall({
  projectId,
  program,
}: {
  projectId: string;
  program: Program;
}) {
  const workspaceId = useUrlWorkspaceId();
  const byCode = !landingPageOf(program.config);
  return (
    <section className="max-w-3xl space-y-4">
      <h2 className="text-[15px] font-semibold">Install the Widget</h2>
      <ol className="space-y-7">
        <Step number={1} title="Show the Widget in your app">
          <p className="text-muted-foreground text-[13px]">
            Load the script on pages where signed-in customers can share their{" "}
            {byCode ? "code" : "link"}. The Widget token names this Program.
          </p>
          <CodeBlock label="Widget snippet" code={widgetSnippet} />
        </Step>
        <Step number={2} title="Sign a Widget token on your server">
          <p className="text-muted-foreground text-[13px]">
            Implement <code>GET /refref/widget-token</code>: authenticate the
            viewer, then sign a short-lived token for that customer and this
            Program with the Project client secret from{" "}
            <Link
              to="/$workspaceId/$projectId/settings"
              params={{ workspaceId, projectId }}
              className="text-foreground underline underline-offset-2"
            >
              Settings
            </Link>
            . Keep the secret on your server.
          </p>
          <CodeDisclosure label="token code" code={tokenSnippet(program)} />
        </Step>
      </ol>
    </section>
  );
}

/**
 * The tracking of this Program: is it connected, then the steps with this
 * Program's IDs. The Widget steps are in the Widget tab of a referral
 * Program; a loyalty Program has no referral click.
 */
export function InstallTab({
  projectId,
  program,
}: {
  projectId: string;
  program: Program;
}) {
  const events = useConsoleQuery("events.getAll", { offset: 0 }, projectId);
  const summary = useConsoleQuery(
    "analytics.summary",
    { programId: program.id },
    projectId,
  );
  const loyalty = program.kind === "loyalty";
  // A Program without a landing page shares codes: no click to capture.
  const byCode = !landingPageOf(program.config);
  const newest = events.data
    ?.map((event) => event.receivedAt)
    .reduce<Date | undefined>(
      (latest, at) => (!latest || at > latest ? at : latest),
      undefined,
    );
  const serverStatus = !newest
    ? "not_set_up"
    : events.dataUpdatedAt - newest.getTime() < day
      ? "connected"
      : "quiet";
  const enrolled = summary.data?.enrollments;
  let step = 0;

  return (
    <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <ol className="max-w-3xl space-y-7">
        {!loyalty && (
          <>
            {byCode ? (
              <Step number={++step} title="Ask for a referral code at sign-up">
                <p className="text-muted-foreground text-[13px]">
                  Customers share a code, not a link. Add an optional referral
                  code field to your sign-up, and send it with the signup event
                  below. To share links instead, add a landing page in Settings.
                </p>
              </Step>
            ) : (
              <Step number={++step} title="Capture referral clicks">
                <p className="text-muted-foreground text-[13px]">
                  Load the landing script on the page that referral links open.
                  It keeps the referral click in a first-party{" "}
                  <code>refref_handle</code> cookie that all subdomains of your
                  site share; your server hosts nothing.
                </p>
                <CodeBlock label="landing script" code={landingSnippet} />
              </Step>
            )}
          </>
        )}
        {loyalty ? (
          <Step number={++step} title="Enroll your members">
            <p className="text-muted-foreground text-[13px]">
              Only enrolled customers earn in this Program. Enroll them from
              your server, or one at a time on a customer&apos;s page.
            </p>
            <CodeDisclosure
              label="enrollment code"
              code={enrollSnippet(program)}
            />
          </Step>
        ) : (
          <Step number={++step} title="Show customers the Widget">
            <p className="text-muted-foreground text-[13px]">
              Install the Widget from the Widget tab. When it first opens for a
              customer, it enrolls the customer in this Program with their own{" "}
              {byCode ? "code" : "link"}; your server enrolls no one.
            </p>
          </Step>
        )}
        <Step number={++step} title="Send events from your server">
          <p className="text-muted-foreground text-[13px]">
            Events are Project-wide.{" "}
            {loyalty
              ? "RefRef applies this Program's rules to each event of an enrolled member."
              : `A signup or purchase of a referred customer applies this Program's rules. ${
                  byCode
                    ? "Send the referral code that the customer entered with the signup."
                    : "Send the refref_handle cookie with the signup, so RefRef finds the referral click of that browser."
                }`}
          </p>
          {loyalty ? (
            <CodeBlock
              label="server event example"
              code={loyaltyEventSnippet(program)}
            />
          ) : (
            <>
              <CodeBlock
                label="signup example"
                code={
                  byCode ? codeSignupSnippet(program) : signupSnippet(program)
                }
              />
              {!byCode && (
                <CodeDisclosure
                  label="code for a later signup"
                  code={identifySnippet(program)}
                />
              )}
              <CodeDisclosure
                label="purchase code"
                code={purchaseSnippet(program)}
              />
            </>
          )}
        </Step>
      </ol>

      <Frame spacing="sm" className="xl:sticky xl:top-0">
        <FrameHeader>
          <FrameTitle className="text-[13px] font-medium">
            Is it connected?
          </FrameTitle>
        </FrameHeader>
        <FramePanel className="flex flex-col p-0 text-[13px]">
          <div className="space-y-1 px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <span>Server events</span>
              <EntityStatus kind="tracking" value={serverStatus} />
            </div>
            <p className="text-muted-foreground text-[12px]">
              {newest
                ? `Last event ${formatAgo(newest)}, in this Project`
                : "No event received in this Project yet."}
            </p>
          </div>
          <div className="space-y-1 border-t px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <span>{loyalty ? "Members" : "Customers enrolled"}</span>
              <span className="font-medium tabular-nums">
                {enrolled === undefined ? "-" : formatCount(enrolled)}
              </span>
            </div>
            <p className="text-muted-foreground text-[12px]">
              {loyalty
                ? "Members can earn once they are enrolled."
                : enrolled
                  ? "Customers can share their link."
                  : "Waiting for the first Widget load. The Widget enrolls each customer when it first opens."}
            </p>
          </div>
          <div className="space-y-1.5 border-t px-4 py-3">
            <CodeCell value={program.projectId} secondary="Project ID" />
            <CodeCell value={program.id} secondary="Program ID" />
          </div>
          <div className="mt-auto flex justify-end border-t px-3 py-2">
            <Button
              size="sm"
              variant="ghost"
              disabled={events.isFetching || summary.isFetching}
              onClick={() => {
                void events.refetch();
                void summary.refetch();
              }}
            >
              <RotateCw /> Check again
            </Button>
          </div>
        </FramePanel>
      </Frame>
    </div>
  );
}
