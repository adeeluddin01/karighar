"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useRequireAuth } from "@/lib/useUser";
import { AppShell } from "@/components/AppShell";
import { useToast } from "@/components/Toast";
import { JobChat } from "@/components/JobChat";
import { chatBlockedMessage, chatGate } from "@/lib/chatGate";
import { ProviderTracker } from "@/components/maps/ProviderTracker";
import { TrackingMap } from "@/components/maps/TrackingMap";
import { Directions } from "@/components/maps/JobsMapParts";
import { useRouteToJob } from "@/components/maps/useRouteToJob";
import { googleDirectionsUrl, type LatLng } from "@/lib/maps";
import { DisputeButton } from "@/components/DisputeButton";
import { Icon } from "@/components/Icon";
import { clsx } from "@/lib/clsx";
import {
  Avatar,
  Button,
  Card,
  Input,
  KV,
  LinkButton,
  Pill,
  Rating,
  Spinner,
  formatPKR,
} from "@/components/ui";
import {
  JOB_STATUS_LABEL,
  type CustomerReview,
  type Job,
  type JobStatus,
  type Profile,
  type PublicCustomerRating,
} from "@/lib/types";
import { LIMITS, firstError, validateAmount, validateFreeText } from "@/lib/validate";
import { dbErrorMessage } from "@/lib/dbErrors";
import { canCancelBy } from "@/lib/jobFlow";

// What the provider can do next at each stage.
const NEXT: Partial<Record<JobStatus, { to: JobStatus; label: string }>> = {
  assigned: { to: "en_route", label: "I'm on the way" },
  en_route: { to: "arrived", label: "I've arrived" },
  arrived: { to: "in_progress", label: "Start work" },
  in_progress: { to: "completed", label: "Mark completed" },
  completed: { to: "paid", label: "Cash received" },
};

function ProJobDetailContent() {
  const jobId = useSearchParams().get("id") ?? "";
  const router = useRouter();
  const { user, profile, loading } = useRequireAuth(`/pro/jobs/view/?id=${jobId}`);
  const toast = useToast();
  const [job, setJob] = useState<Job | null>(null);
  const [customer, setCustomer] = useState<Profile | null>(null);
  const [fetching, setFetching] = useState(true);
  // A failed fetch used to leave `fetching` true forever — the page sat on
  // "Loading job…" with no error and no retry. The loader now always clears
  // in `finally`, and a failure renders this instead of the spinner.
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [priceInput, setPriceInput] = useState("");
  const [jobCommission, setJobCommission] = useState<number | null>(null);
  // Claiming / quoting from this page. Until now the page rendered an
  // unclaimed job — RLS allows it inside the dispatch ring — but offered no
  // way to take it, so every route here from the open pool was a dead end.
  const [bidAmount, setBidAmount] = useState("");
  const [bidNote, setBidNote] = useState("");
  const [showCancel, setShowCancel] = useState(false);
  // Provider -> customer rating: whether this job already has one, and the
  // customer's running average.
  const [myRating, setMyRating] = useState<CustomerReview | null>(null);
  const [custRating, setCustRating] = useState<PublicCustomerRating | null>(null);
  const [stars, setStars] = useState(0);
  const [rateNote, setRateNote] = useState("");
  // In-app routing, shared with /pro/map.
  const route = useRouteToJob();
  // Set from <Directions>'s onError — an event callback, not an effect. Once
  // the Directions API has refused, stop offering the in-app route.
  const [inAppBroken, setInAppBroken] = useState(false);
  // The position already being shared through job_tracking, if any — routing
  // from it avoids asking for location permission a second time.
  const livePos = useRef<LatLng | null>(null);

  const load = useCallback(async () => {
    const supabase = createClient();
    setLoadError(false);
    try {
    const { data } = await supabase.from("jobs").select("*").eq("id", jobId).single();
    const j = data as Job | null;
    setJob(j);
    if (j) {
      // BUG FIX 2026-11-03: these bindings were swapped — the 3rd query
      // returns the ledger ARRAY and the 4th returns the single ratings
      // OBJECT, but they were named the other way round. So `ledger.data`
      // was the ratings object, `.reduce` threw "not a function", the
      // loader rejected before clearing `fetching`, and the page sat on
      // "Loading job…" forever. It only fired for customers who already
      // have a ratings row (otherwise ledger.data was null and the throw
      // was skipped) — which is why it looked job-specific. It also
      // silently fed the ledger array into setCustRating, so rated
      // customers showed as "New customer".
      const [{ data: cust }, { data: mine }, { data: ledgerRows }, { data: rating }] =
        await Promise.all([
        supabase.from("profiles").select("*").eq("id", j.customer_id).maybeSingle(),
        supabase.from("customer_reviews").select("*").eq("job_id", j.id).maybeSingle(),
        supabase
          .from("provider_ledger")
          .select("amount")
          .eq("job_id", j.id)
          .eq("type", "commission"),
        // The view, not `customers` — that table holds the address and
        // coordinates, so ratings go out through the aggregates only.
        supabase
          .from("public_customer_ratings")
          .select("*")
          .eq("id", j.customer_id)
          .maybeSingle(),
      ]);
      setCustomer(cust as Profile | null);
      setMyRating(mine as CustomerReview | null);
      setCustRating(rating as PublicCustomerRating | null);
      setJobCommission(
        ledgerRows
          ? Math.abs((ledgerRows as { amount: number }[]).reduce((s, r) => s + r.amount, 0))
          : null,
      );
    }
    } catch {
      setLoadError(true);
    } finally {
      setFetching(false);
    }
  }, [jobId]);

  useEffect(() => {
    if (user) load();
  }, [user, load]);

  // Pro-area page: the read rules let a job's CUSTOMER open this URL too
  // (they're a party to the job), which used to show them pro controls —
  // advance, price proposal, cancel, rate-the-customer. A customer belongs
  // on their booking view for the same job; other roles go to their home.
  // Pending providers pass — the check is profile.role, not approval.
  useEffect(() => {
    if (!loading && profile && profile.role !== "provider") {
      router.replace(
        profile.role === "customer"
          ? `/bookings/view/?id=${jobId}`
          : profile.role === "business"
            ? "/business"
            : "/admin/jobs",
      );
    }
  }, [loading, profile, jobId, router]);

  async function submitCustomerRating() {
    if (!job || !user || !stars) return;
    setBusy(true);
    // Note: no jobs.status write. 'rated' is terminal in the status machine
    // and the customer's own review already sets it — this rating is
    // deliberately independent of it.
    const { error } = await createClient().from("customer_reviews").insert({
      job_id: job.id,
      provider_id: user.id,
      customer_id: job.customer_id,
      rating: stars,
      comment: rateNote.trim() || null,
    });
    setBusy(false);
    if (error) {
      toast(
        error.code === "23505" || /duplicate|unique/i.test(error.message)
          ? "You've already rated this customer."
          : `Couldn't save your rating — ${dbErrorMessage(error)}`,
        "error"
      );
      return;
    }
    toast("Thanks — your rating helps other pros.", "success");
    setRateNote("");
    setStars(0);
    await load();
  }

  async function advance(to: JobStatus) {
    if (to === "completed" && (job?.price == null || job.price === 0)) {
      toast(
        job?.proposed_price != null
          ? "The customer hasn't accepted your proposed price yet."
          : "Propose a price first — the customer must accept it before you can complete.",
        "error",
      );
      return;
    }
    setBusy(true);
    await createClient().from("jobs").update({ status: to }).eq("id", jobId);
    await load();
    setBusy(false);
  }

  // A quote can only be given from on site. 'completed' is excluded too:
  // advance() already refuses to complete a job with no price, so the only
  // way to be there unpriced is an admin override.
  const canPrice = job ? ["arrived", "in_progress"].includes(job.status) : false;
  /** Still in the open pool: nobody has taken it, and this pro could. */
  const unclaimed = !!job && job.provider_id === null && ["created", "bidding"].includes(job.status);

  async function claim() {
    if (!job || !user) return;
    setBusy(true);
    // Exactly what the dashboard and map do. `jobs_claim` re-evaluates
    // `provider_id is null`, so losing a race matches zero rows rather than
    // erroring — hence the reload rather than a success toast.
    const { error } = await createClient()
      .from("jobs")
      .update({ provider_id: user.id, status: "assigned" })
      .eq("id", job.id);
    setBusy(false);
    if (error) {
      toast("Couldn't accept that job — " + dbErrorMessage(error), "error");
      return;
    }
    await load();
  }

  async function sendQuote() {
    if (!job || !user) return;
    const bad = firstError(
      validateAmount(bidAmount, { label: "quote" }),
      validateFreeText(bidNote, { max: LIMITS.bidNote, label: "note" })
    );
    if (bad) {
      toast(bad, "error");
      return;
    }
    setBusy(true);
    const { error } = await createClient().from("bids").insert({
      job_id: job.id,
      provider_id: user.id,
      amount: Number(bidAmount),
      note: bidNote.trim() || null,
    });
    setBusy(false);
    if (error) {
      toast(dbErrorMessage(error), "error");
      return;
    }
    setBidAmount("");
    setBidNote("");
    toast("Quote sent. The customer will be notified.", "success");
    await load();
  }

  async function setPrice() {
    // An upper bound as well as a lower one: numeric(10,2) overflows above
    // 10^8 and the old check only rejected zero and negatives, so a
    // fat-fingered figure reached the database as a raw Postgres error.
    const bad = validateAmount(priceInput, { label: "amount" });
    if (bad) {
      toast(bad, "error");
      return;
    }
    const value = Number(priceInput);
    setBusy(true);
    // A proposal, not a price: the customer must accept it before it
    // becomes the job's price. The old code set the price unilaterally
    // and the customer first saw it on the Bill at completion.
    const { error } = await createClient()
      .from("jobs")
      .update({ proposed_price: value })
      .eq("id", jobId);
    setBusy(false);
    if (error) {
      toast(dbErrorMessage(error), "error");
      return;
    }
    setPriceInput("");
    toast("Price proposed — the customer must accept it before you can complete.", "success");
    await load();
  }

  async function cancelJob() {
    setBusy(true);
    const { error } = await createClient()
      .from("jobs")
      .update({ status: "cancelled" })
      .eq("id", jobId)
      .select("id")
      .single();
    setBusy(false);
    if (error) {
      toast("Couldn't cancel the job — " + dbErrorMessage(error), "error");
      return;
    }
    setShowCancel(false);
    await load();
  }

  if (loading || fetching) {
    return (
      <AppShell>
        <Spinner label="Loading job…" />
      </AppShell>
    );
  }
  if (profile && profile.role !== "provider") return null;
  if (loadError) {
    return (
      <AppShell>
        <Card className="text-center">
          <p className="text-muted-foreground">
            Couldn&apos;t load this job — check your connection and try again.
          </p>
          <Button
            className="mt-4"
            onClick={() => {
              setFetching(true);
              load();
            }}
          >
            Retry
          </Button>
          <LinkButton href="/pro/dashboard" variant="ghost" size="sm" className="mt-4 ms-2">
            Back to dashboard
          </LinkButton>
        </Card>
      </AppShell>
    );
  }
  if (!job) {
    return (
      <AppShell>
        <Card className="text-center">
          <p className="text-muted-foreground">Job not found.</p>
          <LinkButton href="/pro/dashboard" variant="ghost" size="sm" className="mt-4">
            Back to dashboard
          </LinkButton>
        </Card>
      </AppShell>
    );
  }

  const next = NEXT[job.status];
  const isLive = ["en_route", "arrived", "in_progress"].includes(job.status);
  const canRateCustomer =
    !myRating && ["completed", "paid", "rated"].includes(job.status) && !!job.customer_id;
  const pin: LatLng | null =
    job.lat != null && job.lng != null ? { lat: job.lat, lng: job.lng } : null;
  // "" when there is neither a pin nor an address, so the link hides itself.
  const directionsHref = googleDirectionsUrl(pin, { address: job.address });

  return (
    <AppShell>
      {/* Header */}
      <div className="mb-6 flex items-center gap-4">
        <Button variant="ghost" round onClick={() => router.back()} aria-label="Back">
          <Icon name="back" className="rtl:-scale-x-100" />
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-2xl font-extrabold tracking-tight">{job.title}</h1>
          <p className="text-sm text-muted-foreground">{job.address}</p>
        </div>
        <div className="whitespace-nowrap text-end">
          <Pill tone={job.status === "paid" ? "ok" : "info"}>{JOB_STATUS_LABEL[job.status]}</Pill>
          <p className="mt-2 text-lg font-extrabold">{formatPKR(job.price)}</p>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        {/* ---------- left ---------- */}
        <div className="flex flex-col gap-5">
          {/* Live location sharing + route map */}
          {isLive && (
            <Card>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold">Live location</h2>
                <div className="flex items-center gap-2">
                  {route.active && (
                    <span className="text-sm font-semibold">
                      {route.route
                        ? `${route.route.distance} · ${route.route.duration}`
                        : "Finding route…"}
                    </span>
                  )}
                  <Pill tone="ok">
                    <span className="live" /> Sharing
                  </Pill>
                </div>
              </div>

              {/* Google Maps leads here too: it needs neither the Directions
                  API nor a location prompt. Drawing the route on this map is
                  the extra, and it removes itself once the API refuses. */}
              <div className="mb-3 flex flex-wrap gap-2">
                {directionsHref && (
                  <a
                    href={directionsHref}
                    target="_blank"
                    rel="noopener"
                    className="btn-primary btn-sm"
                  >
                    <Icon name="navigate" size="sm" /> Open in Google Maps
                  </a>
                )}
                {pin &&
                  !inAppBroken &&
                  (route.active ? (
                    <Button size="sm" variant="ghost" onClick={route.clearRoute}>
                      <Icon name="x" size="sm" /> Clear route
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={route.locating}
                      onClick={() => route.startDirections(pin, livePos.current)}
                    >
                      <Icon name="send" size="sm" />
                      {route.locating ? "Locating…" : "Show route here"}
                    </Button>
                  ))}
              </div>

              <ProviderTracker jobId={jobId} autoStart={job.status === "en_route"} />
              <div className="mt-3">
                <TrackingMap
                  jobId={jobId}
                  destination={pin}
                  audience="provider"
                  onProPos={(p) => {
                    livePos.current = p;
                  }}
                >
                  <Directions
                    origin={route.origin}
                    destination={route.destination}
                    onResult={route.onResult}
                    onError={(message) => {
                      setInAppBroken(true);
                      route.onError(message);
                    }}
                  />
                </TrackingMap>
              </div>

              {route.routeError && (
                <div className="mt-3 rounded-xl bg-warning-light p-3">
                  <p className="text-sm text-warning-foreground">{route.routeError}</p>
                  {/* Never a dead end — the external link needs none of what
                      just failed. */}
                  {directionsHref && (
                    <a
                      href={directionsHref}
                      target="_blank"
                      rel="noopener"
                      className="btn-primary btn-sm mt-3"
                    >
                      <Icon name="navigate" size="sm" /> Open in Google Maps instead
                    </a>
                  )}
                </div>
              )}
            </Card>
          )}

          {user && (
            <Card>
              <h2 className="mb-2 flex items-center gap-2 text-base font-bold">
                <Icon name="chat" size="sm" /> Messages
              </h2>
              {unclaimed ? (
                // Not a bug to hide: `msg_insert` only accepts a message from
                // a participant, so the box would refuse every send until
                // this pro takes the job. Previously this card rendered empty.
                <p className="text-sm text-muted-foreground">
                  Chat opens once you take this job — the customer can only be
                  messaged by the pro working for them.
                </p>
              ) : (
                <JobChat
                  jobId={jobId}
                  userId={user.id}
                  peerId={job.customer_id}
                  canSend={chatGate(job, user.id).canSend}
                  blockedNote={chatBlockedMessage(chatGate(job, user.id).reason)}
                />
              )}
            </Card>
          )}
        </div>

        {/* ---------- right ---------- */}
        <div className="flex flex-col gap-5">
          {/* Quote job: the Pro proposes a price once on site, and the
              customer must accept it before it becomes the job's price.
              The database enforces the same window — this is the
              explanation, not the gate. */}
          {job.price == null && !["rated", "paid", "cancelled"].includes(job.status) && (
            canPrice ? (
              <Card className="bg-warning-light">
                <p className="text-sm font-semibold text-warning-foreground">This job needs a price</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Inspect the work, then propose a price. The customer must accept it before you
                  can complete the job.
                </p>
                {job.proposed_price != null && (
                  <p className="mt-2 text-sm">
                    Waiting for the customer to accept {formatPKR(job.proposed_price)} — you can
                    propose a different figure below.
                  </p>
                )}
                <div className="mt-3 space-y-2">
                  <Input
                    type="number"
                    inputMode="numeric"
                    placeholder="Proposed price"
                    prefix="Rs"
                    value={priceInput}
                    onChange={(e) => setPriceInput(e.target.value)}
                    aria-label="Proposed price"
                  />
                  <Button disabled={busy} className="w-full" onClick={setPrice}>
                    Propose price
                  </Button>
                </div>
              </Card>
            ) : (
              <Card>
                <p className="text-sm font-semibold">Price after you arrive</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  This is a quote job. Mark yourself <strong>Arrived</strong> and take a look at
                  the work first — you can set the final price from here then.
                </p>
              </Card>
            )
          )}

          {/* Open-pool job: this is the page's reason for existing now that
              the list and the map both link here. A fixed job is claimed
              outright; a quote job takes a bid, the same two fields the
              dashboard shows inline. */}
          {unclaimed && (
            <Card>
              <p className="text-sm font-semibold">
                {job.type === "fixed" ? "Take this job" : "Send a quote"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {job.type === "fixed"
                  ? "Nobody has taken this yet. Accepting assigns it to you straight away."
                  : "The customer compares quotes and picks one. Yours is not binding until they accept it."}
              </p>
              {job.type === "fixed" ? (
                <Button className="mt-3 w-full" disabled={busy} onClick={claim}>
                  {busy ? "Accepting…" : `Accept for ${formatPKR(job.price)}`}
                </Button>
              ) : (
                <div className="mt-3 flex flex-col gap-2">
                  <Input
                    type="number"
                    inputMode="numeric"
                    prefix="Rs"
                    placeholder="Your quote"
                    aria-label="Your quote"
                    value={bidAmount}
                    onChange={(e) => setBidAmount(e.target.value)}
                  />
                  <Input
                    placeholder="Note (optional)"
                    aria-label="Note"
                    maxLength={LIMITS.bidNote}
                    value={bidNote}
                    onChange={(e) => setBidNote(e.target.value)}
                  />
                  <Button disabled={busy} onClick={sendQuote}>
                    {busy ? "Sending…" : "Send quote"}
                  </Button>
                </div>
              )}
            </Card>
          )}

          {/* Next action */}
          {next && (
            <Button className="w-full" disabled={busy} onClick={() => advance(next.to)}>
              {next.label}
            </Button>
          )}

          {job.status === "paid" && (
            <Card className="bg-success-light text-center">
              <p className="text-sm font-semibold text-success">Job complete</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {job.business_id
                  ? "Commission on this job is billed to your business, not to you."
                  : jobCommission != null
                    ? `Commission owed: ${formatPKR(jobCommission)}`
                    : "See History for the exact commission figure."}
              </p>
            </Card>
          )}

          {/* Pro cancel, owner rule (lib/jobFlow canCancelBy): provider may
              cancel before setting off and once arrived, but NOT while
              en_route ("On my way") and not once work is in progress. */}
          {canCancelBy(job.status, "provider") && (
            <>
              {showCancel ? (
                <Card>
                  <p className="text-sm font-semibold">Cancel this job?</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    The customer will be notified and the job will end.
                  </p>
                  <div className="mt-3 flex gap-2">
                    <Button variant="danger" size="sm" className="flex-1" disabled={busy} onClick={cancelJob}>
                      Confirm cancellation
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setShowCancel(false)}>
                      Keep job
                    </Button>
                  </div>
                </Card>
              ) : (
                <Button variant="ghost" size="sm" onClick={() => setShowCancel(true)}>
                  Cancel job
                </Button>
              )}
            </>
          )}

          {/* Rate the customer — available from 'completed' on, and still
              available at 'rated' if the customer reviewed first. */}
          {canRateCustomer && (
            <Card>
              <h2 className="text-base font-bold">Rate this customer</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                How was the job? Other pros see this before they accept.
              </p>
              <div className="rate mt-3 flex justify-center gap-1">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setStars(n)}
                    aria-label={`${n} star${n > 1 ? "s" : ""}`}
                    aria-pressed={stars === n}
                    className={clsx(n <= stars && "on")}
                  >
                    ★
                  </button>
                ))}
              </div>
              <Input
                className="mt-3"
                maxLength={LIMITS.reviewComment}
                value={rateNote}
                onChange={(e) => setRateNote(e.target.value)}
                placeholder="Anything worth noting? (optional)"
                aria-label="Comment about this customer"
              />
              <Button
                className="mt-3 w-full"
                disabled={!stars || busy}
                onClick={submitCustomerRating}
              >
                {busy ? "Saving…" : "Submit rating"}
              </Button>
            </Card>
          )}

          {myRating && (
            <Card className="bg-success-light">
              <p className="text-sm font-semibold text-success">
                You rated this customer {myRating.rating} / 5.
              </p>
              {myRating.comment && (
                <p className="mt-1 text-xs text-muted-foreground">“{myRating.comment}”</p>
              )}
            </Card>
          )}

          {/* Customer */}
          {!customer && unclaimed && (
            <Card>
              <p className="text-xs text-muted-foreground">Customer</p>
              <p className="mt-1 text-sm">
                Their name and number are shared once you take the job. You can see the area and
                the full description above to decide first.
              </p>
              <Link
                href={`/customers/view/?id=${job.customer_id}`}
                className="mt-3 inline-block text-sm font-semibold text-primary underline"
              >
                See their rating and reviews
              </Link>
            </Card>
          )}

          {customer && (
            <Card>
              <div className="flex items-center gap-3">
                <Avatar name={customer.full_name} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-muted-foreground">Customer</p>
                  {/* Clickable: what other pros said about them is the thing
                      a pro actually wants before working in someone's home,
                      and there was nowhere to read it. */}
                  <Link
                    href={`/customers/view/?id=${job.customer_id}`}
                    className="block truncate font-semibold underline decoration-dotted underline-offset-2 hover:text-primary"
                  >
                    {customer.full_name ?? "Customer"}
                  </Link>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {custRating && custRating.jobs_rated > 0 ? (
                      <>
                        <Rating value={custRating.rating_avg} /> · {custRating.jobs_rated}{" "}
                        {custRating.jobs_rated === 1 ? "rating" : "ratings"}
                      </>
                    ) : (
                      "New customer"
                    )}
                  </p>
                </div>
              </div>
              <div className="mt-4 flex gap-2">
                {customer.phone && (
                  <a href={`tel:${customer.phone}`} className="btn-primary btn-sm flex-1">
                    <Icon name="phone" size="sm" /> Call
                  </a>
                )}
                <a
                  className="btn-ghost btn-sm flex-1"
                  target="_blank"
                  rel="noopener"
                  href={googleDirectionsUrl(pin, { address: job.address })}
                >
                  <Icon name="navigate" size="sm" /> Directions
                </a>
              </div>
            </Card>
          )}

          {/* Details */}
          <Card>
            <h2 className="mb-2 text-base font-bold">Job details</h2>
            <KV label="When">
              {job.scheduled_at
                ? new Date(job.scheduled_at).toLocaleString("en-PK")
                : "Flexible time"}
            </KV>
            <KV label="Type">{job.type === "custom" ? "Custom job" : "Fixed price"}</KV>
            <KV label="Commission">{Math.round(job.commission_rate * 100)}%</KV>
            {job.description && (
              <>
                <div className="sep" />
                <p className="text-xs font-semibold text-muted-foreground">Customer notes</p>
                <p className="mt-1 text-sm">{job.description}</p>
              </>
            )}
          </Card>

          {user && !unclaimed && <DisputeButton jobId={jobId} userId={user.id} />}
        </div>
      </div>
    </AppShell>
  );
}

export default function ProJobDetailPage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <Spinner label="Loading…" />
        </AppShell>
      }
    >
      <ProJobDetailContent />
    </Suspense>
  );
}
