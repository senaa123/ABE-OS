# Workflow: Audit + Remediation
Authorization: fix **confirmed** findings in the audited scope only.
1. Run the **audit** workflow as a read-only run (`--readonly`) → validated findings list.
2. Close the audit run (`close`), then `init` a writable remediation run that references the audit run id in `--objective`.
3. For each CONFIRMED actionable finding: remediation task with requirement, write scope, regression test requirement. SUSPECTED findings: confirm first (investigate task) or list as not remediated.
4. Ask the user only if a fix changes behaviour/contracts materially or is destructive (data migrations, auth flows breaking clients).
5. Implement fixes (parallel by disjoint scope) → focused tests → **fresh** reviewer (security-specialist for security fixes) verifies each fix closes the finding.
6. Re-audit affected behaviour (targeted, not full re-audit). Report: finding → fix → evidence → residual risk.
