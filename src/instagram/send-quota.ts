// Meta allows 750 private replies to post and reel comments per hour per Instagram professional account
// (https://developers.facebook.com/docs/instagram-platform/overview/, read 2026-10-12). The service stops each
// connection at 700 per rolling hour to keep a margin; docs/specs/2026-10-12-send-quotas.md owns the reasoning.
export const PRIVATE_REPLY_HOURLY_BUDGET = 700;

// An SQL condition that is true while the connection still has private reply budget: the rows of it that had a
// provider send request in the last hour, plus the calls of deleted rows carried on the connection while that
// carry is in force (#189), are fewer than the budget. connectionId is an SQL expression written by the caller
// (a column or a bind parameter), never request input. Pass an expression that does not depend on the outbox
// row being filtered, so PostgreSQL counts once per connection.
export function privateReplyBudgetOpenSql(connectionId: string): string {
  return `((SELECT count(*) FROM private_reply_outbox called WHERE called.connection_id=${connectionId}
    AND called.provider_called_at>now()-interval '1 hour')
    +coalesce((SELECT carry.private_reply_carried_calls FROM instagram_connections carry
      WHERE carry.id=${connectionId} AND carry.private_reply_carried_until>now()),0))<${PRIVATE_REPLY_HOURLY_BUDGET}`;
}

// Campaign deliveries (#36) stop each connection at 1,000 provider calls per rolling hour. This is service policy,
// not a Meta limit: Meta documents 100 Send API calls per second for text messages per Instagram professional
// account and no hourly or app-wide messaging limit (https://developers.facebook.com/docs/instagram-platform/overview/,
// read 2026-10-29). At this rate a 5,000-member run (the snapshot freeze limit) finishes in about 5 hours, inside most
// recipients' 24-hour windows. It is separate from the private reply budget above.
export const CAMPAIGN_HOURLY_BUDGET = 1000;

// The campaign budget counts calls from existing rows and the connection's unexpired carry of deleted rows.
// connectionId is an SQL expression written by the caller (a column or a bind parameter), never request input.
export function campaignBudgetOpenSql(connectionId: string): string {
  return `((SELECT count(*) FROM campaign_deliveries called WHERE called.connection_id=${connectionId}
    AND called.provider_called_at>now()-interval '1 hour')
    +coalesce((SELECT carry.campaign_carried_calls FROM instagram_connections carry
      WHERE carry.id=${connectionId} AND carry.campaign_carried_until>now()),0))<${CAMPAIGN_HOURLY_BUDGET}`;
}

// The budget reopens at the CAMPAIGN_HOURLY_BUDGET-th latest expiry across existing calls and the carry.
// All carried calls share one expiry, which is still useful to queue metrics after it passes.
// connectionId is an SQL expression written by the caller, never request input.
export function campaignBudgetReopenedAtSql(connectionId: string): string {
  return `(SELECT expiry FROM (
    (SELECT called.provider_called_at+interval '1 hour' AS expiry FROM campaign_deliveries called
     WHERE called.connection_id=${connectionId} AND called.provider_called_at IS NOT NULL
     ORDER BY called.provider_called_at DESC LIMIT ${CAMPAIGN_HOURLY_BUDGET})
    UNION ALL
    SELECT carry.campaign_carried_until FROM instagram_connections carry
    CROSS JOIN LATERAL generate_series(1,least(carry.campaign_carried_calls,${CAMPAIGN_HOURLY_BUDGET}))
    WHERE carry.id=${connectionId} AND carry.campaign_carried_until IS NOT NULL
    ) expiries ORDER BY expiry DESC OFFSET ${CAMPAIGN_HOURLY_BUDGET - 1} LIMIT 1)`;
}

// DM-triggered flow starts (#400) and external flow starts (#48) are bounded by service policy, not by a Meta limit:
// Meta documents 100 Send API calls per second for text messages per Instagram professional account and no hourly
// messaging limit (docs/specs/2026-10-12-send-quotas.md). One messaging sender starts at most one run per connection
// in any DM_START_SENDER_COOLDOWN_MINUTES, and one connection starts at most DM_START_HOURLY_LIMIT runs per rolling
// hour. Both kinds of start count toward both limits, so external starts cannot bypass them.
export const DM_START_SENDER_COOLDOWN_MINUTES = 10;
export const DM_START_HOURLY_LIMIT = 700;

// The skip codes a DM start event stores when a limit, not a precedence rule, stopped the start. The order is the
// order of the checks: the sender cooldown wins when both apply. An external start refused by either is 429.
export const DM_START_SKIP_CODES = ["sender_cooldown", "connection_hourly_limit"] as const;
export type DmStartSkipCode = (typeof DM_START_SKIP_CODES)[number];

// An SQL expression: the skip code a new start of this connection and messaging sender gets at decidedAt, or NULL
// when it may start. The started DM start events (skip_code IS NULL) and the external starts (flow_api_starts, whose
// recipient_id is the messaging sender) count, from created_at. The caller reads clock_timestamp(), the same clock
// that writes created_at, once per decision and passes it as decidedAt (a column of a subquery or a bind
// parameter): now() is fixed at transaction start, so a DM that waited on a lock or followed earlier DMs in a batch
// would be judged against an older window, and clock_timestamp() written into the conditions is volatile, so the
// planner could not use it to bound the created_at index scans. A start of the sender in the
// DM_START_SENDER_COOLDOWN_MINUTES before decidedAt gives sender_cooldown, and DM_START_HOURLY_LIMIT or more starts
// of the connection in the hour before decidedAt give connection_hourly_limit. connectionId, senderId and decidedAt
// are SQL expressions written by the caller (columns or bind parameters), never request input.
export function dmStartSkipCodeSql(connectionId: string, senderId: string, decidedAt: string): string {
  return `CASE WHEN EXISTS(SELECT 1 FROM instagram_dm_start_events recent WHERE recent.connection_id=${connectionId}
      AND recent.sender_id=${senderId} AND recent.skip_code IS NULL
      AND recent.created_at>${decidedAt}-make_interval(mins=>${DM_START_SENDER_COOLDOWN_MINUTES}))
    OR EXISTS(SELECT 1 FROM flow_api_starts recent WHERE recent.connection_id=${connectionId}
      AND recent.recipient_id=${senderId}
      AND recent.created_at>${decidedAt}-make_interval(mins=>${DM_START_SENDER_COOLDOWN_MINUTES}))
    THEN '${DM_START_SKIP_CODES[0]}'
    WHEN (SELECT count(*) FROM (SELECT 1 FROM instagram_dm_start_events recent WHERE recent.connection_id=${connectionId}
      AND recent.skip_code IS NULL AND recent.created_at>${decidedAt}-interval '1 hour' LIMIT ${DM_START_HOURLY_LIMIT}) hour)
      +(SELECT count(*) FROM (SELECT 1 FROM flow_api_starts recent WHERE recent.connection_id=${connectionId}
      AND recent.created_at>${decidedAt}-interval '1 hour' LIMIT ${DM_START_HOURLY_LIMIT}) api_hour)
      >=${DM_START_HOURLY_LIMIT}
    THEN '${DM_START_SKIP_CODES[1]}' END`;
}
