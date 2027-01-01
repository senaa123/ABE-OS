# Workflow: Performance Optimization
Authorization: code changes for agreed optimizations. **No improvement claims without measurement.**
1. **Baseline**: define metric (latency p50/p95, throughput, memory, query time) and a repeatable measurement (benchmark, profiler, EXPLAIN ANALYZE, load script). Record numbers.
2. **Bottlenecks**: profile or analyze (N+1 queries, missing indexes, sync I/O, lock contention, allocation hot spots, chatty APIs).
3. **Options** with expected effect and risk. Choose the smallest change for the largest gain.
4. **Implement**: backend → `performance-engineer`; browser/rendering/bundle → `frontend-performance-engineer` (Web Vitals, re-renders, code splitting, assets). If the side is unknown, measure end-to-end timing first (server timing vs. client timing) before assigning. Keep behaviour identical, tests green. Profiling and load tests run through `orch exec --auto`.
5. **Measure again** under identical conditions. Report before/after with method. If not measurable here, say so and give the measurement procedure.
