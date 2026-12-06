# Authentication background work

AuthWorkDispatcherService is the current in-process handoff for password-reset requests and password-change notices.
It separates public HTTP admission from account lookup, token issuance and SMTP work.
The [backend contract](../requirements/BACKEND_REQUIREMENTS.md#password-reset-requests) owns endpoint and quota rules;
the [backend guide](../../backend/README.md#password-reset) owns local operation.

## Why the dispatcher exists

The public request validates email and admits the same kind of job for every valid address.
It returns generic 202 without awaiting account-specific database or SMTP outcomes.
Unknown, ineligible and quota-suppressed accounts therefore use the same admission response.
This reduces direct enumeration signals; it is not a guarantee of identical network timing under every load condition.

Two active/reserved jobs and twenty waiting jobs bound each process to 22 accepted unfinished jobs.
New work starts through setImmediate, after the caller returns. Full or closing dispatchers reject admission with safe 503.
The separate route guard limits socket-IP attempts; user-row locks serialize durable account quotas across issuers.
Both dispatcher capacity and socket-IP counters remain process-local.

```text
public POST request -> DTO -> dispatcher admission -> generic 202
  -> deferred PasswordResetService.request -> user/credential locks -> quota/digest insert -> commit
  -> PasswordResetMailService -> templates/helpers -> local SMTP

POST confirm -> transactional password/proof/session updates -> commit
  -> dispatcher admission -> proof-free password-change notice
```

Every job rejection is handled with a static warning. No address, proof, password, message body or dependency error is logged.
SMTP uncertainty retains committed proof and its quota record. There are no automatic retries.
Failure to admit or deliver a notice does not change a committed reset's HTTP success.

## Ownership, shutdown and limits

AuthModule owns one singleton dispatcher. MailerModule exports delivery and presentation services.
The dispatcher stops admission and drains during onModuleDestroy for up to thirty seconds.
After the deadline it drops waiting jobs; already-running promises retain rejection handlers and are not forcibly cancelled.
MailerService closes its transport during onApplicationShutdown, after the module-destruction phase.
The existing main bootstrap enables shutdown hooks. Nest's [lifecycle contract](https://docs.nestjs.com/fundamentals/lifecycle-events)
defines these phases; provider array order should not be used to coordinate resource cleanup.

The queue is memory-only. Crash, forced termination or shutdown deadline can lose admitted work.
HTTP 202 means admission, not durable publication, SMTP success or inbox arrival. A user may request again.
waitForIdle is an internal synchronization aid; fixture cleanup drains work before resetting doubles or truncating tables.
Test HTTP apps borrowing the fixture dispatcher expose admission through a wrapper so their closure cannot destroy the owner's queue.

## Replacing the handoff later

RabbitMQ or Kafka can replace the handoff when durable or separate workers are needed. Neither is installed by this feature.
RabbitMQ's [work queues](https://www.rabbitmq.com/tutorials/tutorial-two-javascript) distribute jobs among workers with acknowledgements.
Kafka's [event-streaming model](https://kafka.apache.org/41/getting-started/introduction/) retains partitioned events for consumers,
which also supports replay and independent consumers. RabbitMQ is a direct candidate for this job-distribution requirement;
Kafka becomes relevant when retained events and additional consumers are part of the requirement.

The current callback closures cannot be sent to a broker. A future adapter must publish versioned, serializable job data
and execute handlers in worker processes while retaining domain rules in PasswordResetService.

Before changing delivery guarantees, define:

- Broker acknowledgement before public acceptance, with the same outcome policy for every valid email.
- Stable job IDs and durable deduplication so redelivery cannot unintentionally mint another token or repeat effects.
- Database/publication consistency, using an outbox where a database commit and subsequent publication must stay coordinated.
- Explicit retry, expiry and dead-letter rules, including uncertain SMTP outcomes; a broker does not make email exactly-once.
- Protected message contents and retention. Never publish passwords; reset proof and email addresses need deliberate access/logging rules.
- Shared admission/rate controls and worker shutdown ownership when multiple API/worker processes operate together.

These are future design requirements, not implemented production guarantees. The present feature remains a small local workflow.
