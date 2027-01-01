# Workflow: Investigation & Debugging
Authorization: read-only (`--readonly`) unless the user asked to fix. Then switch to development for the fix.
1. **Evidence**: exact symptoms, error text, logs, timestamps, frequency, environment, recent changes (`git log -p` on suspects).
2. **Hypotheses**: list 2–4 ranked candidates with what evidence would confirm/refute each.
3. **Competing investigations** (when uncertainty is high and hypotheses are independent): one `investigator` per hypothesis, in parallel, each told to try to *refute* its hypothesis.
4. **Reproduce** where feasible (focused test, script, local run). Concurrency issues: look for shared mutable state, transaction boundaries, isolation levels, missing locks/idempotency, retries.
5. **Root cause**: the causal chain with file:line evidence + reproduction result. Distinguish root cause from trigger.
6. **Remediation options** with trade-offs. Implement only if authorized, then add a regression test that failed before the fix.
