# Protecting confirmed lesson saves

- Status — implemented for review in [PR #68](https://github.com/Andiewitz/Rugo-TypeFast/pull/68)
- Created — 2026-12-30
- Baseline — `14454a0` after PR #67

## Problem

The [paired readiness test](../scaling-journey/05-where-it-breaks.md)
found simultaneous failures while saves and league reads waited for the
same learning pool. A single private-heavy board could require 782 pages.

## Goals

Keep saves, snapshots and readiness able to acquire connections during a
burst of rank reads. Preserve fresh scores and opt-outs. A busy board can
delay the standing without changing a confirmed lesson to an unsaved one.

## Proposal

1. Separate SQL acquisition from hold time for saves, snapshots, probes,
   personal totals and score pages. Count canceled work and queue depth.
2. Limit competing league checkouts before they enter the connection pool.
   Bound queue length and wait. Stop abandoned batches when all callers leave.
3. Avoid scanning private scores when the full set of eligible accounts is
   small. Preserve the ordered cursor as the exact fallback. Keep the hot
   path free of cross-database writes.
4. Let the result screen request only personal standing. Preserve the
   existing board contract and handling of accounts that have opted out.

## Alternatives and risks

A dedicated write pool can strand idle slots. Expanding the pool needs
a new global SQL budget. A second copy of visibility needs a reliable
consent update protocol before it can serve personalized results.
No worker provisioning, database sharding or provider changes are planned.

## Validation

Run the Go race suite, live database tests, client tests and paired probes
on disposable data. Compare saves and readiness alongside league success.
A refused board is a failed request in the load test. Report it explicitly.

## Findings and adjustments

The [experiment record](../scaling-journey/07-protecting-saves.md) includes
the failed queue settings and final measurements. Point reads bypass the
page guard. Identical requests can join a pending page through connection
acquisition. We also batched transaction boundaries after measuring save
hold times, reproduced an immediate publication miss, and revised the
classroom guards after 20 of 30 learners were refused at one address.

## Rollout and rollback

Keep schema additions compatible with the baseline binary. Apply migrations
once before rolling out the API, then deploy the compatible client. Roll back
the client and API independently. Do not change production pool allowances.
