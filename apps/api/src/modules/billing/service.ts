import { orgWebUrl } from '../../config';
import {
  GRACE_DAYS,
  PLANS,
  licenseState,
  monthsPerInvoice,
  seatCeiling,
  seatPriceCents,
  type BillingInterval,
  type Entitlement,
  type PlanId,
  type SubscriptionDTO,
  type SubscriptionStatus,
} from '@rd/contracts';
import type { ChangePlanResponse } from '@rd/contracts';
import { StripeClient, type StripeEvent } from '../../billing/stripe';
import type { Deps, UserActor } from '../../context';
import { enterScope, many, one, withTx, type Pool, type Queryable } from '../../db/pool';
import { forEachOrganization } from '../../jobs/system-jobs';
import { AppError, errors } from '../../lib/errors';
import { audit } from '../audit/service';
import { publish, type DomainEventInput } from '../engine/events';

interface SubscriptionRow {
  organization_id: string;
  plan: PlanId;
  status: SubscriptionStatus;
  seats: number;
  billing_interval: BillingInterval;
  price_per_seat_cents: number | null;
  trial_ends_at: string | null;
  grace_ends_at: string | null;
  current_period_end: string | null;
  provider: 'manual' | 'stripe';
  provider_customer_id: string | null;
  provider_subscription_id: string | null;
  provider_subscription_item_id: string | null;
  cancel_at_period_end: boolean;
}

const DAY = 86_400_000;

export async function seatCounts(q: Queryable, orgId: string): Promise<{ billable: number; viewer: number }> {
  const r = await one<{ billable: number; viewer: number }>(
    q,
    `SELECT count(*) FILTER (WHERE tracking_enabled)::int AS billable,
            count(*) FILTER (WHERE NOT tracking_enabled)::int AS viewer
     FROM users WHERE organization_id = $1 AND status = 'active'`,
    [orgId],
  );
  return r ?? { billable: 0, viewer: 0 };
}

/**
 * Loads the subscription and applies any time-based transition that is due
 * (trial end, grace end) so every caller sees the current state.
 */
export async function currentSubscription(q: Queryable, orgId: string, now: Date): Promise<SubscriptionRow> {
  let sub = await one<SubscriptionRow>(q, 'SELECT * FROM subscriptions WHERE organization_id = $1', [orgId]);
  if (!sub) throw errors.notFound('Subscription');

  if (sub.status === 'trialing' && sub.plan === 'family' && sub.trial_ends_at && new Date(sub.trial_ends_at) <= now) {
    // A family never falls back to the workforce Free plan.
    sub = (await one<SubscriptionRow>(q, `UPDATE subscriptions SET status = 'active', updated_at = now() WHERE organization_id = $1 RETURNING *`, [orgId]))!;
  }
  if (sub.status === 'trialing' && sub.trial_ends_at && new Date(sub.trial_ends_at) <= now) {
    // Trial ends on Free; organizations with more than 2 tracked users get a grace period to choose a plan.
    const { billable } = await seatCounts(q, orgId);
    const over = billable > (PLANS.free.max_billable_seats ?? 0);
    sub = (await one<SubscriptionRow>(
      q,
      `UPDATE subscriptions SET plan = 'free', seats = 0, status = $2, grace_ends_at = $3, updated_at = now()
       WHERE organization_id = $1 RETURNING *`,
      [orgId, over ? 'grace' : 'active', over ? new Date(now.getTime() + GRACE_DAYS * DAY).toISOString() : null],
    ))!;
  }
  if (sub.status === 'past_due' && !sub.grace_ends_at) {
    sub = (await one<SubscriptionRow>(
      q,
      `UPDATE subscriptions SET status = 'grace', grace_ends_at = $2, updated_at = now() WHERE organization_id = $1 RETURNING *`,
      [orgId, new Date(now.getTime() + GRACE_DAYS * DAY).toISOString()],
    ))!;
  }
  if (sub.status === 'grace' && sub.grace_ends_at && new Date(sub.grace_ends_at) <= now) {
    sub = (await one<SubscriptionRow>(
      q,
      `UPDATE subscriptions SET status = 'inactive', updated_at = now() WHERE organization_id = $1 RETURNING *`,
      [orgId],
    ))!;
  }
  return sub;
}

/** The plan whose entitlements apply: a trial counts as Pro, except for a family (doc 08). */
export function planInEffect(sub: Pick<SubscriptionRow, 'status' | 'plan'>): PlanId {
  return sub.status === 'trialing' && sub.plan !== 'family' ? 'pro' : sub.plan;
}

export async function currentPlan(q: Queryable, orgId: string, now: Date): Promise<PlanId> {
  return (await currentSubscription(q, orgId, now)).plan;
}

/**
 * Throws unless one more billable seat fits (commercial model §4). Call inside the
 * transaction that enables tracking or creates a tracked user.
 */
export async function assertSeatAvailable(q: Queryable, orgId: string, now: Date): Promise<void> {
  const sub = await currentSubscription(q, orgId, now);
  const { billable } = await seatCounts(q, orgId);
  const ceiling = seatCeiling(sub.plan, sub.seats);
  if (billable + 1 <= ceiling) return;
  if (sub.plan === 'free') {
    throw errors.paymentRequired('The Free plan includes up to 2 tracked users. Choose Standard or Pro to add more.');
  }
  throw errors.conflict('seat_limit_reached', `All ${sub.seats} licensed seats (plus overage allowance) are in use. Add seats to continue.`, {
    seats: sub.seats,
    billable,
    ceiling,
  });
}

/** Gate for agent traffic: a lapsed licence or a user without a seat stops collection visibly. */
export async function assertLicensedForTracking(q: Queryable, orgId: string, userId: string, now: Date): Promise<void> {
  const sub = await currentSubscription(q, orgId, now);
  if (licenseState(sub.status) === 'inactive') throw errors.subscriptionInactive();
  const u = await one<{ tracking_enabled: boolean; org_role: string }>(q, 'SELECT tracking_enabled, org_role FROM users WHERE id = $1', [userId]);
  // A child needs no Track seat: their device takes family rules only (OK-102).
  if (!u?.tracking_enabled && u?.org_role !== 'child') throw errors.seatUnavailable();
}

export async function subscriptionDTO(q: Queryable, orgId: string, now: Date): Promise<SubscriptionDTO> {
  const sub = await currentSubscription(q, orgId, now);
  const { billable, viewer } = await seatCounts(q, orgId);
  const plan = PLANS[sub.plan];
  const price = seatPriceCents(sub.plan, sub.billing_interval, sub.price_per_seat_cents);
  const chargedSeats = sub.plan === 'free' ? 0 : Math.max(sub.seats, billable);
  const monthly = sub.status === 'trialing' ? 0 : chargedSeats * price;
  return {
    plan: sub.plan,
    plan_name: sub.status === 'trialing' ? `${plan.name} trial` : plan.name,
    status: sub.status,
    license: licenseState(sub.status),
    seats: sub.plan === 'free' ? (plan.max_billable_seats ?? 0) : sub.seats,
    billable_seats: billable,
    viewer_seats: viewer,
    seat_ceiling: seatCeiling(sub.plan, sub.seats),
    billing_interval: sub.billing_interval,
    price_per_seat_cents: price,
    estimated_monthly_cents: monthly,
    estimated_invoice_cents: monthly * monthsPerInvoice(sub.billing_interval),
    trial_ends_at: sub.trial_ends_at,
    grace_ends_at: sub.grace_ends_at,
    current_period_end: sub.current_period_end,
    billing_provider: sub.provider,
    cancel_at_period_end: sub.cancel_at_period_end,
    entitlements: [...PLANS[planInEffect(sub)].entitlements],
  };
}

function validatePlanChange(plan: PlanId, seats: number, billable: number) {
  const p = PLANS[plan];
  if (p.max_billable_seats !== null && billable > p.max_billable_seats) {
    throw errors.validation(
      `The ${p.name} plan allows ${p.max_billable_seats} tracked users; ${billable} are tracked. Turn tracking off for some users first.`,
    );
  }
  if (plan !== 'free' && seats < billable) {
    throw errors.validation(`Licence at least ${billable} seats — that many users are tracked.`);
  }
}

function stripeFor(deps: Pick<Deps, 'config'>): StripeClient {
  return new StripeClient(deps.config.billing.stripe.secretKey, deps.config.billing.stripe.apiBase);
}

function stripePrice(deps: Pick<Deps, 'config'>, plan: Exclude<PlanId, 'free' | 'family'>, interval: BillingInterval): string {
  const price = deps.config.billing.stripe.prices[plan][interval];
  if (!price) throw new AppError(500, 'billing_not_configured', `No Stripe price configured for ${plan} (${interval})`);
  return price;
}

/** The plan and term a Stripe price stands for, or null for a price this deployment doesn't sell. */
function planForPrice(deps: Pick<Deps, 'config'>, priceId: string | undefined): { plan: Exclude<PlanId, 'free'>; interval: BillingInterval } | null {
  if (!priceId) return null;
  for (const plan of ['standard', 'pro'] as const)
    for (const interval of ['month', 'year'] as const)
      if (deps.config.billing.stripe.prices[plan][interval] === priceId) return { plan, interval };
  return null;
}

/**
 * An annual term is a commitment: seats and plan can change during it (prorated),
 * but moving to monthly billing waits for the renewal date.
 */
function assertTermChange(before: SubscriptionRow, plan: PlanId, interval: BillingInterval, now: Date) {
  const inAnnualTerm =
    before.plan !== 'free' &&
    before.billing_interval === 'year' &&
    before.status !== 'trialing' &&
    before.current_period_end !== null &&
    new Date(before.current_period_end) > now;
  if (inAnnualTerm && plan !== 'free' && interval === 'month') {
    throw errors.conflict(
      'annual_term_active',
      `Your annual term runs until ${before.current_period_end!.slice(0, 10)}. You can switch to monthly billing from that date.`,
      { current_period_end: before.current_period_end },
    );
  }
}

/**
 * Plan/seat change. With the manual provider (invoiced contracts, development) it applies
 * immediately. With Stripe, an existing subscription is updated in place (prorated) and
 * mirrored locally; otherwise the admin is sent to Checkout and the webhook applies it.
 */
export async function changePlan(
  deps: Deps,
  q: Queryable,
  actor: UserActor,
  input: { plan: PlanId; seats: number; interval?: BillingInterval },
  requestId?: string,
): Promise<ChangePlanResponse> {
  const now = deps.now();
  const orgId = actor.organizationId;
  const kind = await one<{ kind: string }>(q, 'SELECT kind FROM organizations WHERE id = $1', [orgId]);
  if (kind?.kind === 'family' || input.plan === 'family')
    throw new AppError(403, 'not_business', 'Families stay on the Family plan; it can’t be changed here.');
  const before = await currentSubscription(q, orgId, now);
  const { billable } = await seatCounts(q, orgId);
  const seats = input.plan === 'free' ? 0 : input.seats;
  validatePlanChange(input.plan, seats, billable);
  // Free has no term; a paid plan keeps its term unless one is chosen (month for a first paid plan).
  const interval: BillingInterval =
    input.plan === 'free' ? 'month' : (input.interval ?? (before.plan === 'free' || before.status === 'trialing' ? 'month' : before.billing_interval));
  assertTermChange(before, input.plan, interval, now);

  let checkoutUrl: string | null = null;
  let applyLocally = true;
  if (deps.config.billing.provider === 'stripe') {
    const stripe = stripeFor(deps);
    const hasLiveSub = before.provider === 'stripe' && before.provider_subscription_id && before.provider_subscription_item_id;
    if (input.plan === 'free') {
      if (hasLiveSub) {
        // Paid time already bought runs to period end; the deletion webhook moves the org to Free.
        await stripe.cancelAtPeriodEnd(before.provider_subscription_id!);
        await q.query(`UPDATE subscriptions SET cancel_at_period_end = true, updated_at = now() WHERE organization_id = $1`, [orgId]);
        applyLocally = false;
      }
    } else if (hasLiveSub) {
      await stripe.updateSubscriptionItem({
        subscription: before.provider_subscription_id!,
        item: before.provider_subscription_item_id!,
        price: stripePrice(deps, input.plan, interval),
        quantity: seats,
      });
    } else {
      let customer = before.provider_customer_id;
      if (!customer) {
        const admin = await one<{ email: string; org_name: string }>(
          q,
          `SELECT u.email, o.name AS org_name FROM users u JOIN organizations o ON o.id = u.organization_id WHERE u.id = $1`,
          [actor.userId],
        );
        customer = (await stripe.createCustomer({ name: admin!.org_name, email: admin!.email, organizationId: orgId })).id;
        await q.query(`UPDATE subscriptions SET provider_customer_id = $2, updated_at = now() WHERE organization_id = $1`, [orgId, customer]);
      }
      const session = await stripe.createCheckoutSession({
        customer,
        price: stripePrice(deps, input.plan, interval),
        quantity: seats,
        organizationId: orgId,
        successUrl: `${await orgWebUrl(deps.config, q, orgId)}/admin/billing?checkout=success`,
        cancelUrl: `${await orgWebUrl(deps.config, q, orgId)}/admin/billing?checkout=cancelled`,
      });
      checkoutUrl = session.url;
      applyLocally = false;
    }
  }

  if (applyLocally) {
    // A new term (first paid plan, or monthly → annual) starts today; otherwise the current one runs on.
    const newTerm = before.plan === 'free' || before.status === 'trialing' || before.billing_interval !== interval || !before.current_period_end;
    const termEnd = new Date(now);
    if (interval === 'year') termEnd.setUTCFullYear(termEnd.getUTCFullYear() + 1);
    else termEnd.setUTCMonth(termEnd.getUTCMonth() + 1);
    await q.query(
      `UPDATE subscriptions SET plan = $2, seats = $3, billing_interval = $4, status = 'active', grace_ends_at = NULL, trial_ends_at = NULL,
         current_period_start = CASE WHEN $5::boolean THEN $6 ELSE current_period_start END,
         current_period_end = CASE WHEN $5::boolean THEN $7 ELSE current_period_end END, updated_at = now()
       WHERE organization_id = $1`,
      [orgId, input.plan, seats, interval, newTerm, now.toISOString(), termEnd.toISOString()],
    );
  }
  await audit(q, {
    organizationId: orgId,
    actor,
    action: checkoutUrl ? 'billing.checkout_started' : 'billing.plan_changed',
    targetType: 'subscription',
    targetId: orgId,
    requestId,
    metadata: {
      from_plan: before.plan,
      to_plan: input.plan,
      from_seats: before.seats,
      to_seats: seats,
      from_interval: before.billing_interval,
      to_interval: interval,
      provider: deps.config.billing.provider,
    },
  });
  return { subscription: await subscriptionDTO(q, orgId, now), checkout_url: checkoutUrl };
}

export async function billingPortalUrl(deps: Deps, q: Queryable, actor: UserActor): Promise<string> {
  const sub = await currentSubscription(q, actor.organizationId, deps.now());
  if (deps.config.billing.provider !== 'stripe' || !sub.provider_customer_id) {
    throw errors.conflict('no_billing_account', 'This organization has no online billing account yet.');
  }
  const r = await stripeFor(deps).createPortalSession({ customer: sub.provider_customer_id, returnUrl: `${await orgWebUrl(deps.config, q, actor.organizationId)}/admin/billing` });
  return r.url;
}

const STRIPE_STATUS: Record<string, SubscriptionStatus | undefined> = {
  active: 'active',
  trialing: 'active',
  past_due: 'past_due',
  unpaid: 'past_due',
};

/**
 * Applies one verified Stripe event. Idempotent: each event id is processed once.
 * Returns what happened, for logging.
 */
export async function applyStripeEvent(deps: Deps, q: Queryable, event: StripeEvent): Promise<string> {
  const fresh = await one(
    q,
    `INSERT INTO billing_webhook_events (provider, event_id, event_type) VALUES ('stripe', $1, $2) ON CONFLICT DO NOTHING RETURNING event_id`,
    [event.id, event.type],
  );
  if (!fresh) return 'duplicate';
  const obj = event.data.object;
  const now = deps.now();

  const orgFor = async (): Promise<string | null> => {
    const fromMeta = obj.metadata?.organization_id ?? obj.client_reference_id ?? obj.subscription_details?.metadata?.organization_id;
    // The webhook's signature was verified: the organization it names (in metadata we set, or
    // through the customer, by the allow-listed definer lookup) is the one this event acts for.
    let candidate: string | null = null;
    if (typeof fromMeta === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(fromMeta)) candidate = fromMeta;
    else if (typeof obj.customer === 'string') {
      candidate = (await one<{ organization_id: string | null }>(q, 'SELECT rd_stripe_org($1) AS organization_id', [obj.customer]))?.organization_id ?? null;
    }
    if (!candidate) return null;
    await enterScope(q, candidate);
    const r = await one<{ organization_id: string }>(q, 'SELECT organization_id FROM subscriptions WHERE organization_id = $1', [candidate]);
    return r?.organization_id ?? null;
  };
  const orgId = await orgFor();
  if (!orgId) return 'ignored:unknown_organization';

  let outcome = 'ignored';
  switch (event.type) {
    case 'checkout.session.completed':
      await q.query(
        `UPDATE subscriptions SET provider = 'stripe', provider_customer_id = $2, provider_subscription_id = COALESCE($3, provider_subscription_id), updated_at = now()
         WHERE organization_id = $1`,
        [orgId, obj.customer, obj.subscription ?? null],
      );
      outcome = 'linked';
      break;
    case 'customer.subscription.created':
    case 'customer.subscription.updated': {
      const item = obj.items?.data?.[0];
      const sold = planForPrice(deps, item?.price?.id);
      const status = STRIPE_STATUS[obj.status as string];
      if (!sold || !status) {
        outcome = `ignored:${sold ? 'status' : 'price'}`;
        break;
      }
      const { plan, interval } = sold;
      const periodEnd = item?.current_period_end ?? obj.current_period_end;
      await q.query(
        `UPDATE subscriptions SET provider = 'stripe', plan = $2, seats = $3, status = $4, billing_interval = $10,
           provider_customer_id = $5, provider_subscription_id = $6, provider_subscription_item_id = $7,
           cancel_at_period_end = $8, current_period_end = $9, trial_ends_at = NULL,
           grace_ends_at = CASE WHEN $4 = 'active' THEN NULL ELSE grace_ends_at END, updated_at = now()
         WHERE organization_id = $1`,
        [orgId, plan, item.quantity ?? 0, status, obj.customer, obj.id, item.id, Boolean(obj.cancel_at_period_end),
          periodEnd ? new Date(periodEnd * 1000).toISOString() : null, interval],
      );
      outcome = `subscription:${plan}:${interval}:${status}`;
      break;
    }
    case 'customer.subscription.deleted': {
      const { billable } = await seatCounts(q, orgId);
      const over = billable > (PLANS.free.max_billable_seats ?? 0);
      await q.query(
        `UPDATE subscriptions SET plan = 'free', seats = 0, status = $2, grace_ends_at = $3,
           provider_subscription_id = NULL, provider_subscription_item_id = NULL, cancel_at_period_end = false, updated_at = now()
         WHERE organization_id = $1`,
        [orgId, over ? 'grace' : 'active', over ? new Date(now.getTime() + GRACE_DAYS * DAY).toISOString() : null],
      );
      outcome = over ? 'downgraded_to_free_grace' : 'downgraded_to_free';
      break;
    }
    case 'invoice.payment_failed':
      await q.query(`UPDATE subscriptions SET status = 'past_due', updated_at = now() WHERE organization_id = $1 AND status = 'active'`, [orgId]);
      outcome = 'past_due';
      break;
    case 'invoice.paid':
      await q.query(
        `UPDATE subscriptions SET status = 'active', grace_ends_at = NULL, updated_at = now()
         WHERE organization_id = $1 AND status IN ('past_due', 'grace', 'inactive') AND plan <> 'free'`,
        [orgId],
      );
      outcome = 'paid';
      break;
  }
  await audit(q, {
    organizationId: orgId,
    actor: { kind: 'system' },
    action: 'billing.webhook',
    targetType: 'subscription',
    targetId: orgId,
    metadata: { provider: 'stripe', event_type: event.type, event_id: event.id, outcome },
  });
  return outcome;
}

export async function snapshotSeats(q: Queryable, now: Date): Promise<number> {
  const r = await q.query(
    `INSERT INTO seat_usage_daily (organization_id, day, billable_seats, viewer_seats)
     SELECT organization_id, $1::date,
            count(*) FILTER (WHERE tracking_enabled AND status = 'active'),
            count(*) FILTER (WHERE NOT tracking_enabled AND status = 'active')
     FROM users GROUP BY organization_id
     ON CONFLICT (organization_id, day) DO UPDATE
       SET billable_seats = GREATEST(seat_usage_daily.billable_seats, EXCLUDED.billable_seats),
           viewer_seats = EXCLUDED.viewer_seats`,
    [now.toISOString().slice(0, 10)],
  );
  return r.rowCount ?? 0;
}

/** 402 unless the organization's plan (trials count as Pro) includes `entitlement`. */
export async function assertEntitlement(q: Queryable, orgId: string, entitlement: Entitlement, now: Date, what: string): Promise<void> {
  const sub = await currentSubscription(q, orgId, now);
  const plan = planInEffect(sub);
  if (!PLANS[plan].entitlements.includes(entitlement)) throw errors.paymentRequired(`${what} is not included in your plan.`);
}

/**
 * Hourly (engine slice 1): tells org admins about each billing milestone once — the trial
 * ending in 7 days and in 1 day, a failed payment, 3 days of grace left, and inactive.
 * Dedupe keys carry the dates, so a new trial or grace period notifies again.
 */
export async function runBillingLifecycle(deps: Pick<Deps, 'now' | 'pool'>): Promise<number> {
  const now = deps.now();
  let published = 0;
  // A system job (OK-101b): org ids in the system scope, then each family in its own scope.
  await forEachOrganization(deps.pool as Pool, 'billing.lifecycle', `SELECT organization_id FROM subscriptions WHERE status <> 'active' OR plan <> 'free'`, [], async (orgId) => {
    published += await withTx(deps.pool, async (q) => {
      const sub = await currentSubscription(q, orgId, now); // applies due transitions first
      const daysLeft = (iso: string) => (Date.parse(iso) - now.getTime()) / DAY;
      const events: DomainEventInput[] = [];
      if (sub.status === 'trialing' && sub.trial_ends_at) {
        const left = daysLeft(sub.trial_ends_at);
        const milestone = left <= 1 ? 1 : left <= 7 ? 7 : null;
        if (milestone && left > 0) {
          events.push({
            organizationId: orgId,
            type: 'billing.trial_ending',
            data: { days_left: Math.max(1, Math.ceil(left)), ends_at: sub.trial_ends_at },
            dedupeKey: `trial_ending:${milestone}:${sub.trial_ends_at}`,
          });
        }
      }
      if ((sub.status === 'past_due' || sub.status === 'grace') && sub.plan !== 'free') {
        events.push({
          organizationId: orgId,
          type: 'billing.payment_failed',
          data: { grace_ends_at: sub.grace_ends_at },
          dedupeKey: `payment_failed:${sub.grace_ends_at ?? 'open'}`,
        });
      }
      if (sub.status === 'grace' && sub.grace_ends_at) {
        const left = daysLeft(sub.grace_ends_at);
        if (left <= 3 && left > 0) {
          events.push({ organizationId: orgId, type: 'billing.grace_ending', data: { grace_ends_at: sub.grace_ends_at }, dedupeKey: `grace_3d:${sub.grace_ends_at}` });
        }
      }
      if (sub.status === 'inactive') {
        events.push({ organizationId: orgId, type: 'billing.inactive', dedupeKey: `inactive:${sub.grace_ends_at ?? sub.trial_ends_at ?? 'unknown'}` });
      }
      let n = 0;
      for (const e of events) if (await publish(q, e)) n++;
      return n;
    });
  });
  return published;
}
