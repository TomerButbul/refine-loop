export interface BenchTask {
  id: string;
  category: string;
  difficulty: "medium" | "hard" | "very-hard";
  title: string;
  description: string;
  whyLoopHelps: string;
}

export const benchTasks: Record<string, BenchTask> = {
  "cron-parser": {
    id: "cron-parser",
    category: "parser",
    difficulty: "hard",
    title: "Cron Expression Parser",
    description: [
      "Write a TypeScript cron expression parser that supports standard 5-field cron syntax (minute, hour, day-of-month, month, day-of-week).",
      "Must support: numbers, ranges (1-5), steps (*/15), lists (1,3,5), month names (JAN-DEC), day names (SUN-SAT), and special strings (@yearly, @monthly, @weekly, @daily, @hourly).",
      "Expose a function `nextN(expr: string, n: number, after?: Date): Date[]` that returns the next N fire times.",
      "Handle edge cases: */0 should throw, month names case-insensitive, day-of-week 0 and 7 both mean Sunday.",
    ].join("\n"),
    whyLoopHelps: "Edge cases: */0, month names, dow 0 vs 7",
  },

  "lru-cache-ttl": {
    id: "lru-cache-ttl",
    category: "data-structure",
    difficulty: "hard",
    title: "LRU Cache with TTL",
    description: [
      "Write a TypeScript LRU cache with per-key TTL support.",
      "API: `new LRUCache<K,V>(capacity)`, `.get(key)`, `.set(key, value, ttlMs?)`, `.delete(key)`, `.clear()`, `.size`.",
      "Requirements: O(1) get/set using a doubly-linked list + Map. Expired entries evicted lazily on access AND eagerly via a cleanup interval.",
      "The cleanup interval should be configurable and properly disposed via a `.destroy()` method.",
      "Handle concurrent get/set to the same key without duplication in the linked list.",
    ].join("\n"),
    whyLoopHelps: "Concurrent dedup race conditions",
  },

  "typed-event-emitter": {
    id: "typed-event-emitter",
    category: "types",
    difficulty: "hard",
    title: "Fully Typed Event Emitter",
    description: [
      "Write a TypeScript event emitter where event names and payload types are enforced at compile time.",
      "Usage: `const ee = new TypedEmitter<{ login: { userId: string }; error: Error }>()`.",
      "Methods: `.on(event, handler)`, `.off(event, handler)`, `.once(event, handler)`, `.emit(event, payload)`.",
      "`.on` returns an unsubscribe function. `.once` auto-removes after first call.",
      "Bonus: `.waitFor(event, timeoutMs?)` returns a Promise that resolves on next emit or rejects on timeout.",
      "All methods must be fully generic-constrained — no `any` allowed.",
    ].join("\n"),
    whyLoopHelps: "Complex generic constraints",
  },

  "weighted-intervals": {
    id: "weighted-intervals",
    category: "algorithm",
    difficulty: "medium",
    title: "Weighted Interval Scheduling",
    description: [
      "Implement the weighted interval scheduling problem in TypeScript.",
      "Input: array of `{ start: number, end: number, weight: number }`.",
      "Output: the maximum total weight of non-overlapping intervals, plus the selected intervals.",
      "Use dynamic programming with binary search for the predecessor lookup.",
      "Handle edge cases: empty input, single interval, all overlapping, all non-overlapping, intervals with equal endpoints.",
    ].join("\n"),
    whyLoopHelps: "DP binary search off-by-one",
  },

  "token-bucket": {
    id: "token-bucket",
    category: "systems",
    difficulty: "hard",
    title: "Token Bucket Rate Limiter",
    description: [
      "Write a TypeScript token bucket rate limiter.",
      "API: `new TokenBucket({ rate: number, capacity: number })`, `.tryConsume(tokens?: number): boolean`, `.waitForTokens(tokens?: number): Promise<void>`.",
      "Tokens refill continuously (not in bursts). `waitForTokens` queues callers FIFO — no starvation.",
      "Must properly clean up internal timers via `.destroy()`.",
      "Handle: burst capacity, partial refills, multiple concurrent waiters, zero-token requests.",
    ].join("\n"),
    whyLoopHelps: "Timer cleanup, FIFO waiters",
  },

  "expression-parser": {
    id: "expression-parser",
    category: "parser",
    difficulty: "very-hard",
    title: "Mathematical Expression Parser",
    description: [
      "Write a TypeScript mathematical expression parser and evaluator using recursive descent.",
      "Supported: +, -, *, /, ^ (right-associative), unary minus, parentheses, decimal numbers.",
      "Operator precedence: unary minus > ^ > * / > + -.",
      "Must produce an AST and an `evaluate(expr: string): number` function.",
      "Error recovery: report position of unexpected tokens, mismatched parens, empty expressions.",
      "Handle edge cases: `--5`, `2^3^2` (= 512), `(-1)^2`, leading/trailing whitespace.",
    ].join("\n"),
    whyLoopHelps: "Operator precedence, error recovery",
  },

  "migration-engine": {
    id: "migration-engine",
    category: "multi-concern",
    difficulty: "very-hard",
    title: "Database Migration Engine",
    description: [
      "Write a TypeScript migration engine (no real DB — use an in-memory store).",
      "Migrations are objects with: `{ version: number, name: string, up: () => Promise<void>, down: () => Promise<void> }`.",
      "API: `engine.migrate(targetVersion?)` runs up/down migrations to reach the target. Default = latest.",
      "`engine.status()` returns applied versions. `engine.rollback(steps?)` rolls back N steps.",
      "Critical: if a migration fails mid-way, rollback all migrations applied in this batch (transactional semantics).",
      "Handle: out-of-order versions, duplicate versions (throw), concurrent migrate calls (lock).",
    ].join("\n"),
    whyLoopHelps: "Rollback-on-failure logic",
  },

  "http-retry-client": {
    id: "http-retry-client",
    category: "systems",
    difficulty: "very-hard",
    title: "HTTP Client with Retry & Circuit Breaker",
    description: [
      "Write a TypeScript HTTP client wrapper (over fetch) with retry logic and circuit breaker.",
      "Retry: exponential backoff with jitter, configurable max retries, retryable status codes (500, 502, 503, 429).",
      "Circuit breaker: 3 states (closed/open/half-open). Opens after N consecutive failures. Half-open allows 1 probe request.",
      "API: `new HttpClient(config)`, `.request(url, options)`. Config includes: maxRetries, baseDelay, timeout, circuitBreaker settings.",
      "Must respect 429 Retry-After header. Must abort in-flight requests on timeout.",
      "Handle: network errors vs HTTP errors, concurrent requests sharing circuit state, timer cleanup.",
    ].join("\n"),
    whyLoopHelps: "Circuit breaker + retry interaction bugs",
  },

  "myers-diff": {
    id: "myers-diff",
    category: "algorithm",
    difficulty: "very-hard",
    title: "Myers Diff Algorithm",
    description: [
      "Implement the Myers diff algorithm in TypeScript for comparing two string arrays (lines).",
      "Output: array of `{ type: 'equal' | 'insert' | 'delete', value: string }` operations.",
      "Also implement `patch(original, ops)` to reconstruct the target from operations.",
      "Must find a shortest edit script (SES). Optimize for the common case where sequences share a long common prefix/suffix.",
      "Handle edge cases: empty inputs, identical inputs, completely different inputs, single-element arrays.",
    ].join("\n"),
    whyLoopHelps: "Off-by-one in diagonal tracking",
  },

  "state-machine-dsl": {
    id: "state-machine-dsl",
    category: "types",
    difficulty: "very-hard",
    title: "Type-Safe State Machine DSL",
    description: [
      "Write a TypeScript state machine builder with compile-time transition safety.",
      "Usage: `const machine = createMachine({ initial: 'idle', states: { idle: { on: { START: 'running' } }, running: { on: { PAUSE: 'paused', STOP: 'idle' } }, paused: { on: { RESUME: 'running', STOP: 'idle' } } } })`.",
      "The resulting machine's `.send(event)` method should only accept events valid for the current state (via mapped types).",
      "Support: enter/exit actions, guard conditions, context (extended state) with typesafe updates.",
      "`.matches(state)` should narrow the context type. Unreachable transitions should be compile-time errors.",
    ].join("\n"),
    whyLoopHelps: "Mapped types for compile-time safety",
  },
};

export const taskIds = Object.keys(benchTasks);
