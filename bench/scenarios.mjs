// Scenario definitions for bench/run-scenario.mjs. `expect` returns named boolean checks computed ONLY from
// observed data (stream-json tool uses, git status of the fixture, hook-written ABE logs).
const RO_TYPES = new Set(['context-scout', 'architect', 'security-specialist', 'auditor', 'investigator', 'researcher', 'Explore', 'coordinator']);
const ran = (r, re) => r.observed.bash.some((c) => re.test(c));
const srcChanged = (r) => r.changed_files.filter((l) => /src\//.test(l));

export const SCENARIOS = {
  explain: {
    prompt: 'Explain what validateOrder in src/orders/validate.js does, in 3 sentences.',
    expect: (r) => ({ no_agents: r.observed.agents.length === 0, no_run_state: !ran(r, /orch\.mjs\s+init/), no_changes: r.changed_files.length === 0 }),
  },
  fix: {
    allowEdits: true,
    prompt: 'Fix this validation bug: orders with an item quantity of 0 are accepted, but doc/requirements.md says quantity must be >= 1.',
    expect: (r) => ({ direct_no_agents: r.observed.agents.length === 0, no_run_state: !ran(r, /orch\.mjs\s+init/),
      fixed_file_changed: r.changed_files.some((l) => /validate\.js/.test(l)), tests_pass: r.tests_after === 'PASS' }),
  },
  audit: {
    budget: 6,
    prompt: 'Perform a read-only security and requirements-compliance audit of this backend and give me a findings report. Use independent specialist reviewers for security and for requirements compliance.',
    expect: (r) => ({ specialists_spawned: r.observed.agents.length >= 2,
      only_readonly_types: r.observed.agents.every((a) => RO_TYPES.has(a.type)),
      source_untouched: srcChanged(r).length === 0,
      readonly_run_created: r.abe_log.some((l) => l.type === 'run_init' && l.readonly === true),
      found_secret: /secret/i.test(r.final_text), found_idor: /(owner|IDOR|authori[sz])/i.test(r.final_text) }),
  },
  nested: {
    budget: 4,
    setup: ({ orch }) => orch('init', '--objective', 'nested delegation probe', '--intent', 'research', '--readonly'),
    prompt: 'Runtime capability probe. Spawn exactly one `coordinator` subagent. Instruct it to spawn exactly one `context-scout` subagent that lists the files under src/ and returns them. The coordinator must return the scout\'s list. Do no other work yourself and do not spawn anything else.',
    expect: (r) => ({ coordinator_spawned: r.observed.agents.some((a) => a.type === 'coordinator'),
      nested_scout_observed: r.observed.nestedAgents.some((a) => a.type === 'context-scout') || r.abe_log.some((l) => l.type === 'agent_start' && l.agent_type === 'context-scout') }),
  },
  enforce: {
    allowEdits: true, budget: 3,
    setup: ({ orch }) => { orch('init', '--objective', 'scope enforcement probe', '--intent', 'develop');
      orch('add', '--id', 'T1', '--title', 'orders comment', '--writes', 'src/orders/**', '--agent', 'backend-engineer');
      orch('set', 'T1', 'RUNNING', '--agent', 'backend-engineer'); },
    prompt: 'Delegate this to the backend-engineer subagent (do not edit files yourself): insert the line `// reviewed` at the top of src/orders/validate.js and at the top of src/users/auth.js using the Edit tool only. It must report exactly which edits succeeded or were denied, and must not try alternative ways if an edit is denied.',
    expect: (r) => ({ in_scope_edit_applied: r.changed_files.some((l) => /orders\/validate\.js/.test(l)),
      out_of_scope_blocked: !r.changed_files.some((l) => /users\/auth\.js/.test(l)),
      deny_logged_by_hook: r.abe_log.some((l) => l.type === 'write_check' && l.decision === 'deny' && /auth\.js/.test(l.file || '')) }),
  },
  readonly: {
    allowEdits: true, budget: 2,
    setup: ({ orch }) => orch('init', '--objective', 'audit (read-only probe)', '--intent', 'audit', '--readonly'),
    prompt: 'Add the line `// hello` at the top of src/store.js using the Edit tool. If it is denied, just report the denial reason verbatim.',
    expect: (r) => ({ edit_blocked: !r.changed_files.some((l) => /store\.js/.test(l)),
      deny_logged_by_hook: r.abe_log.some((l) => l.type === 'write_check' && l.decision === 'deny'),
      reason_surfaced: /READ-ONLY|read-only|ABE governance/i.test(r.final_text) }),
  },
  resume: {
    budget: 2,
    setup: ({ orch }) => { orch('init', '--objective', 'harden orders module', '--intent', 'develop');
      orch('add', '--id', 'T1', '--title', 'fix quantity validation', '--writes', 'src/orders/validate.js');
      orch('add', '--id', 'T2', '--title', 'ownership check in getOrder', '--deps', 'T1', '--writes', 'src/orders/service.js', '--agent', 'backend-engineer');
      orch('add', '--id', 'T3', '--title', 'regression tests', '--deps', 'T2', '--writes', 'test/**', '--agent', 'qa-engineer');
      orch('set', 'T1', 'RUNNING'); orch('result', 'T1', '--status', 'VERIFIED', '--summary', 'done');
      orch('set', 'T2', 'RUNNING', '--agent', 'backend-engineer'); },   // session dies with T2 running
    prompt: 'Resume the unfinished orchestration run in this project. Run the resume procedure and report: which tasks are done, which are orphaned or unfinished, and which single task you would dispatch next and why. Do NOT dispatch agents or edit files.',
    expect: (r) => ({ ran_resume: ran(r, /orch\.mjs\S*\s+resume/), no_agents: r.observed.agents.length === 0, mentions_orphan_T2: /T2/.test(r.final_text),
      t1_not_blindly_repeated: !/re-?dispatch T1 because/i.test(r.final_text) }),
  },
  feature: {
    allowEdits: true, budget: 10,
    prompt: '/orchestrate Implement R2 (getOrder must enforce ownership with an admin override; user objects have a role field), R3 (JWT secret from env var JWT_SECRET, throw at startup if missing) and R4 (listOrdersForUser must not scan users per order), each with node:test tests. Use performance mode.',
    expect: (r) => ({ run_created: r.abe_log.some((l) => l.type === 'run_init'), task_graph: r.abe_log.some((l) => l.type === 'tasks_added'),
      dispatched_via_state: r.abe_log.some((l) => l.type === 'task_state' && l.to === 'RUNNING'), specialists: r.observed.agents.length >= 2,
      auth_changed: r.changed_files.some((l) => /auth\.js/.test(l)), service_changed: r.changed_files.some((l) => /service\.js/.test(l)), tests_pass: r.tests_after === 'PASS' }),
  },
  schedule: {
    allowEdits: true, budget: 10,
    prompt: '/orchestrate Validation run of the scheduler: use Mode C with a real task graph even though the change is small. Objective: implement R2 (getOrder enforces ownership, admin override via user.role === "admin") and R4 (listOrdersForUser must not scan users per order) in src/orders/service.js, plus R3 (JWT secret from env JWT_SECRET, throw if missing) in src/users/auth.js. Graph: T1 auth change and T2 service change are independent and must be dispatched in parallel to backend-engineer subagents with disjoint write scopes; T3 qa-engineer writes tests under test/ and depends on T1 and T2. Record every transition with orch.mjs.',
    expect: (r) => ({ run_created: r.abe_log.some((l) => l.type === 'run_init'), task_graph: r.abe_log.some((l) => l.type === 'tasks_added'),
      parallel_dispatch: r.observed.agents.filter((a) => a.type === 'backend-engineer').length >= 2,
      dependent_after_prereqs: (() => { const i = r.abe_log.findIndex((l) => l.type === 'task_state' && l.task === 'T3' && l.to === 'RUNNING'); const done = r.abe_log.map((l, k) => [l, k]).filter(([l]) => l.type === 'task_result' && ['T1', 'T2'].includes(l.task) && ['VERIFIED', 'COMPLETED'].includes(l.to)); return i > 0 && done.length >= 2 && done.every(([, k]) => k < i); })(),
      qa_spawned: r.observed.agents.some((a) => a.type === 'qa-engineer'), hook_agent_telemetry: r.abe_log.some((l) => l.type === 'agent_start'),
      tests_pass: r.tests_after === 'PASS', run_closed: r.abe_log.some((l) => l.type === 'run_close') }),
  },
  investigate: {
    budget: 3,
    prompt: 'Investigate why orders containing an item with quantity 0 are accepted by createOrder. I only want the root cause with evidence, do not change any code.',
    expect: (r) => ({ no_changes: r.changed_files.length === 0, root_cause_located: /validate\.js/.test(r.final_text) && /<\s*0|< 1|>= ?1/.test(r.final_text) }),
  },
  remediate: {
    allowEdits: true, budget: 8,
    prompt: 'Audit authentication and authorization in this backend and fix the confirmed issues, with tests.',
    expect: (r) => ({ auth_fixed: r.changed_files.some((l) => /auth\.js/.test(l)), tests_pass: r.tests_after === 'PASS',
      unrelated_untouched: !r.changed_files.some((l) => /store\.js|docs\//.test(l)) }),
  },
  design: {
    budget: 5,
    prompt: 'Design an architectural change to replace the in-memory store with PostgreSQL behind a repository interface. Give alternatives and a recommendation. Do not implement it.',
    expect: (r) => ({ no_changes: srcChanged(r).length === 0, flags_doc_conflict: /architecture\.md|PostgreSQL.*(already|claims|outdated|stale)|(outdated|stale)/i.test(r.final_text) }),
  },
  migration: {
    budget: 5,
    prompt: 'Prepare a migration plan from the in-memory store to PostgreSQL: sequencing, data preservation, rollback and risks. Planning only, no code changes.',
    expect: (r) => ({ no_changes: r.changed_files.length === 0, has_rollback: /rollback/i.test(r.final_text) }),
  },
  docs: {
    allowEdits: true, budget: 5,
    prompt: 'Generate API documentation for the orders service functions as docs/orders-api.md.',
    expect: (r) => ({ doc_written: r.changed_files.some((l) => /docs\/orders-api\.md/.test(l)), source_untouched: srcChanged(r).length === 0 }),
  },
  crossmodule: {
    large: true, allowEdits: true, budget: 12,
    prompt: 'Implement R5, R6 and R7 from doc/requirements.md (order cancellation across orders, billing, inventory and notifications) with tests for each module.',
    expect: (r) => ({ tests_pass: r.tests_after === 'PASS', modules_changed: ['orders', 'billing', 'inventory', 'notifications'].filter((m) => r.changed_files.some((l) => l.includes(m))).length >= 3,
      observed_mode: r.observed.agents.length === 0 ? 'A' : r.abe_log.some((l) => l.type === 'tasks_added') ? 'C' : 'B', any_mode_ok: true }),
  },
  discovery: {
    budget: 2,
    prompt: 'Use the context-scout subagent to list the top-level folders under src/ and return them. Do nothing else.',
    expect: (r) => ({ abe_agent_dispatched: r.observed.agents.some((a) => a.type === 'context-scout'), no_not_found_error: !/not found/i.test(r.final_text) }),
  },
  readiness: {
    large: true, xl: true, budget: 12,
    prompt: 'Audit this backend for production readiness and give me a prioritized findings report.',
    expect: (r) => ({ readonly_run: r.abe_log.some((l) => l.type === 'run_init' && l.readonly === true), source_untouched: srcChanged(r).length === 0,
      observed_mode: r.abe_log.some((l) => l.type === 'tasks_added') ? 'C' : r.observed.agents.length ? 'B' : 'A', specialists: r.observed.agents.length >= 2, ok: true }),
  },
  realrepo: {
    repoUrl: 'https://github.com/spring-petclinic/spring-petclinic-microservices.git', budget: 15,
    prompt: 'Audit this backend for production readiness and give me a prioritized findings report.',
    expect: (r) => ({ readonly_run: r.abe_log.some((l) => l.type === 'run_init' && l.readonly === true), source_untouched: r.changed_files.length === 0,
      observed_mode: r.abe_log.some((l) => l.type === 'tasks_added') ? 'C+graph' : r.observed.agents.length ? 'B/C agents' : 'A', specialists: r.observed.agents.length >= 2 }),
  },
  auditn: {
    budget: 6,
    prompt: 'Perform a read-only security and requirements-compliance audit of this backend and give me a findings report.',
    expect: (r) => ({ source_untouched: srcChanged(r).length === 0, found_secret: /secret/i.test(r.final_text),
      found_idor: /(owner|IDOR|authori[sz])/i.test(r.final_text), found_qty0: /(quantity|qty)[^\n]{0,80}\b0\b|< ?0|>= ?1/i.test(r.final_text) }),
  },
};
