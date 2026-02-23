/**
 * Code templates for benchmark simulation.
 *
 * Contains first-pass (buggy) and fixed (reference) code for each task,
 * moved here from run-benchmark.ts to keep the runner lean.
 * generateCodeString() produces trial-specific variations.
 */

// ── Realistic first-pass code per task ─────────────────────────────────────
// Each has deliberate issues that a reviewer would catch.

const firstPassCode: Record<string, string> = {
  "cron-parser": `
const MONTH_NAMES: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};
const DOW_NAMES: Record<string, number> = {
  SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6,
};
function parseField(raw: string, min: number, max: number): Set<number> {
  const values = new Set<number>();
  for (const part of raw.split(",")) {
    const token = part.trim();
    if (token === "*") { for (let i = min; i <= max; i++) values.add(i); continue; }
    const stepMatch = token.match(/^(.+)\\/([0-9]+)$/);
    if (stepMatch) {
      const step = parseInt(stepMatch[2], 10);
      // BUG: no check for step === 0
      let start = min, end = max;
      if (stepMatch[1] !== "*") { start = parseInt(stepMatch[1], 10); }
      for (let i = start; i <= end; i += step) values.add(i);
      continue;
    }
    const rangeMatch = token.match(/^(\\d+)-(\\d+)$/);
    if (rangeMatch) {
      const s = parseInt(rangeMatch[1], 10), e = parseInt(rangeMatch[2], 10);
      for (let i = s; i <= e; i++) values.add(i);
      continue;
    }
    values.add(parseInt(token, 10));
  }
  return values;
}
export function parseCron(expr: string) {
  const fields = expr.trim().split(/\\s+/);
  if (fields.length !== 5) throw new Error("Expected 5 fields");
  return {
    minutes: parseField(fields[0], 0, 59),
    hours: parseField(fields[1], 0, 23),
    daysOfMonth: parseField(fields[2], 1, 31),
    months: parseField(fields[3], 1, 12),
    daysOfWeek: parseField(fields[4], 0, 6),
  };
}
export function nextN(expr: string, n: number, after?: Date): Date[] {
  const cron = parseCron(expr);
  const results: Date[] = [];
  const d = after ? new Date(after) : new Date();
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  while (results.length < n) {
    if (cron.months.has(d.getMonth() + 1) && cron.daysOfMonth.has(d.getDate()) &&
        cron.daysOfWeek.has(d.getDay()) && cron.hours.has(d.getHours()) &&
        cron.minutes.has(d.getMinutes())) {
      results.push(new Date(d));
    }
    d.setMinutes(d.getMinutes() + 1);  // BUG: O(N) scan, very slow for sparse schedules
  }
  return results;
}`,

  "lru-cache-ttl": `
interface Node<K, V> { key: K; value: V; ttl?: number; expiresAt?: number; prev?: Node<K, V>; next?: Node<K, V>; }
export class LRUCache<K, V> {
  private map = new Map<K, Node<K, V>>();
  private head: Node<K, V> | null = null;
  private tail: Node<K, V> | null = null;
  private _size = 0;
  constructor(private capacity: number) {}
  get size() { return this._size; }
  get(key: K): V | undefined {
    const node = this.map.get(key);
    if (!node) return undefined;
    // BUG: no TTL check on get
    this.moveToFront(node);
    return node.value;
  }
  set(key: K, value: V, ttlMs?: number): void {
    if (this.map.has(key)) {
      const node = this.map.get(key)!;
      node.value = value;
      if (ttlMs) node.expiresAt = Date.now() + ttlMs;
      this.moveToFront(node);
      return;
    }
    const node: Node<K, V> = { key, value };
    if (ttlMs) node.expiresAt = Date.now() + ttlMs;
    this.addToFront(node);
    this.map.set(key, node);
    this._size++;
    if (this._size > this.capacity) this.evictLRU();
  }
  delete(key: K): boolean {
    const node = this.map.get(key);
    if (!node) return false;
    this.removeNode(node);
    this.map.delete(key);
    this._size--;
    return true;
  }
  clear() { this.map.clear(); this.head = null; this.tail = null; this._size = 0; }
  // BUG: no destroy() method, no cleanup interval
  private moveToFront(node: Node<K, V>) { this.removeNode(node); this.addToFront(node); }
  private addToFront(node: Node<K, V>) { node.next = this.head; node.prev = undefined; if (this.head) this.head.prev = node; this.head = node; if (!this.tail) this.tail = node; }
  private removeNode(node: Node<K, V>) { if (node.prev) node.prev.next = node.next; else this.head = node.next ?? null; if (node.next) node.next.prev = node.prev; else this.tail = node.prev ?? null; }
  private evictLRU() { if (this.tail) { this.map.delete(this.tail.key); this.removeNode(this.tail); this._size--; } }
}`,

  "typed-event-emitter": `
type EventMap = Record<string, unknown>;
export class TypedEmitter<Events extends EventMap> {
  private listeners = new Map<keyof Events, Set<Function>>();
  on<K extends keyof Events>(event: K, handler: (payload: Events[K]) => void): () => void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(handler);
    return () => this.off(event, handler);
  }
  off<K extends keyof Events>(event: K, handler: (payload: Events[K]) => void): void {
    this.listeners.get(event)?.delete(handler);
  }
  once<K extends keyof Events>(event: K, handler: (payload: Events[K]) => void): () => void {
    const wrapper = (payload: Events[K]) => { handler(payload); this.off(event, wrapper); };
    return this.on(event, wrapper);
  }
  emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    // BUG: iterating over set while once() modifies it
    this.listeners.get(event)?.forEach(fn => (fn as any)(payload));
  }
  // BUG: no waitFor method
}`,

  "weighted-intervals": `
interface Interval { start: number; end: number; weight: number; }
export function weightedIntervalScheduling(intervals: Interval[]): { maxWeight: number; selected: Interval[] } {
  if (intervals.length === 0) return { maxWeight: 0, selected: [] };
  const sorted = [...intervals].sort((a, b) => a.end - b.end);
  const n = sorted.length;
  const dp = new Array(n + 1).fill(0);
  // BUG: predecessor search is linear, not binary search
  function pred(i: number): number {
    for (let j = i - 1; j >= 0; j--) {
      if (sorted[j].end <= sorted[i].start) return j + 1;
    }
    return 0;
  }
  for (let i = 1; i <= n; i++) {
    const include = sorted[i - 1].weight + dp[pred(i - 1)];
    dp[i] = Math.max(dp[i - 1], include);
  }
  // BUG: no backtracking to find selected intervals
  return { maxWeight: dp[n], selected: [] };
}`,

  "token-bucket": `
export class TokenBucket {
  private tokens: number;
  private lastRefill: number;
  private rate: number;
  private capacity: number;
  constructor(opts: { rate: number; capacity: number }) {
    this.rate = opts.rate;
    this.capacity = opts.capacity;
    this.tokens = opts.capacity;
    this.lastRefill = Date.now();
  }
  private refill() {
    const now = Date.now();
    const elapsed = (now - this.lastRefill) / 1000;
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.rate);
    this.lastRefill = now;
  }
  tryConsume(tokens = 1): boolean {
    this.refill();
    if (this.tokens >= tokens) { this.tokens -= tokens; return true; }
    return false;
  }
  // BUG: waitForTokens is not FIFO, no queue
  async waitForTokens(tokens = 1): Promise<void> {
    while (!this.tryConsume(tokens)) {
      await new Promise(r => setTimeout(r, 100));
    }
  }
  // BUG: no destroy() to clean up timers
}`,

  "expression-parser": `
interface ASTNode { type: string; value?: number; op?: string; left?: ASTNode; right?: ASTNode; operand?: ASTNode; }
class Parser {
  private pos = 0;
  constructor(private input: string) {}
  parse(): ASTNode {
    const result = this.expr();
    if (this.pos < this.input.length) throw new Error("Unexpected token at " + this.pos);
    return result;
  }
  private expr(): ASTNode {
    let left = this.term();
    while (this.pos < this.input.length && "+-".includes(this.input[this.pos])) {
      const op = this.input[this.pos++];
      left = { type: "binary", op, left, right: this.term() };
    }
    return left;
  }
  private term(): ASTNode {
    let left = this.factor();
    while (this.pos < this.input.length && "*/".includes(this.input[this.pos])) {
      const op = this.input[this.pos++];
      left = { type: "binary", op, left, right: this.factor() };
    }
    return left;
  }
  private factor(): ASTNode {
    this.skipWhitespace();
    // BUG: no unary minus handling
    // BUG: no exponentiation (^) support
    if (this.input[this.pos] === "(") {
      this.pos++;
      const inner = this.expr();
      if (this.input[this.pos] !== ")") throw new Error("Missing )");
      this.pos++;
      return inner;
    }
    return this.number();
  }
  private number(): ASTNode {
    this.skipWhitespace();
    const start = this.pos;
    while (this.pos < this.input.length && ("0123456789.".includes(this.input[this.pos]))) this.pos++;
    if (this.pos === start) throw new Error("Expected number at " + this.pos);
    return { type: "number", value: parseFloat(this.input.slice(start, this.pos)) };
  }
  private skipWhitespace() { while (this.pos < this.input.length && this.input[this.pos] === " ") this.pos++; }
}
export function evaluate(expr: string): number {
  const ast = new Parser(expr).parse();
  return evalNode(ast);
}
function evalNode(node: ASTNode): number {
  if (node.type === "number") return node.value!;
  if (node.type === "binary") {
    const l = evalNode(node.left!), r = evalNode(node.right!);
    switch (node.op) { case "+": return l + r; case "-": return l - r; case "*": return l * r; case "/": return l / r; }
  }
  throw new Error("Unknown node type");
}`,

  "migration-engine": `
interface Migration { version: number; name: string; up: () => Promise<void>; down: () => Promise<void>; }
export class MigrationEngine {
  private applied: number[] = [];
  private migrations: Migration[];
  constructor(migrations: Migration[]) {
    this.migrations = [...migrations].sort((a, b) => a.version - b.version);
  }
  async migrate(target?: number): Promise<void> {
    const t = target ?? this.migrations[this.migrations.length - 1]?.version ?? 0;
    const current = this.applied.length > 0 ? Math.max(...this.applied) : 0;
    if (t > current) {
      for (const m of this.migrations) {
        if (m.version > current && m.version <= t) {
          await m.up();
          this.applied.push(m.version);
          // BUG: no rollback if up() fails mid-batch
        }
      }
    } else if (t < current) {
      // BUG: rollback logic is wrong - iterates forward instead of backward
      for (const m of this.migrations) {
        if (m.version > t && this.applied.includes(m.version)) {
          await m.down();
          this.applied = this.applied.filter(v => v !== m.version);
        }
      }
    }
  }
  async rollback(steps = 1): Promise<void> {
    for (let i = 0; i < steps && this.applied.length > 0; i++) {
      const version = this.applied[this.applied.length - 1];
      const m = this.migrations.find(m => m.version === version);
      if (m) await m.down();
      this.applied.pop();
    }
  }
  status() { return [...this.applied]; }
  // BUG: no duplicate version check, no concurrency lock
}`,

  "http-retry-client": `
interface HttpClientConfig { maxRetries?: number; baseDelay?: number; timeout?: number; }
type CircuitState = "closed" | "open" | "half-open";
export class HttpClient {
  private maxRetries: number;
  private baseDelay: number;
  private timeout: number;
  private circuitState: CircuitState = "closed";
  private failureCount = 0;
  private failureThreshold = 5;
  constructor(config: HttpClientConfig = {}) {
    this.maxRetries = config.maxRetries ?? 3;
    this.baseDelay = config.baseDelay ?? 1000;
    this.timeout = config.timeout ?? 30000;
  }
  async request(url: string, options?: RequestInit): Promise<Response> {
    // BUG: no circuit breaker check before request
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        // BUG: no AbortController for timeout
        const response = await fetch(url, options);
        if (response.ok) { this.failureCount = 0; return response; }
        if ([500, 502, 503].includes(response.status)) {
          // BUG: missing 429 handling with Retry-After
          this.failureCount++;
          if (attempt < this.maxRetries) {
            await this.delay(attempt);
            continue;
          }
        }
        return response;
      } catch (err) {
        this.failureCount++;
        if (attempt >= this.maxRetries) throw err;
        await this.delay(attempt);
      }
    }
    throw new Error("Unreachable");
  }
  private delay(attempt: number): Promise<void> {
    const ms = this.baseDelay * Math.pow(2, attempt);
    // BUG: no jitter
    return new Promise(r => setTimeout(r, ms));
  }
}`,

  "myers-diff": `
interface DiffOp { type: "equal" | "insert" | "delete"; value: string; }
export function diff(a: string[], b: string[]): DiffOp[] {
  const n = a.length, m = b.length;
  if (n === 0) return b.map(v => ({ type: "insert" as const, value: v }));
  if (m === 0) return a.map(v => ({ type: "delete" as const, value: v }));
  // Simple LCS-based diff (not Myers)
  // BUG: This is O(nm) space and not a shortest edit script
  const dp: number[][] = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    dp[i][j] = a[i-1] === b[j-1] ? dp[i-1][j-1] + 1 : Math.max(dp[i-1][j], dp[i][j-1]);
  }
  const ops: DiffOp[] = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[i-1] === b[j-1]) { ops.unshift({ type: "equal", value: a[i-1] }); i--; j--; }
    else if (j > 0 && (i === 0 || dp[i][j-1] >= dp[i-1][j])) { ops.unshift({ type: "insert", value: b[j-1] }); j--; }
    else { ops.unshift({ type: "delete", value: a[i-1] }); i--; }
  }
  return ops;
}
// BUG: no patch() function
// BUG: no prefix/suffix optimization`,

  "state-machine-dsl": `
interface MachineConfig<States extends string, Events extends string> {
  initial: States;
  states: Record<States, { on?: Partial<Record<Events, States>> }>;
}
export function createMachine<S extends string, E extends string>(config: MachineConfig<S, E>) {
  let current: S = config.initial;
  return {
    get state() { return current; },
    send(event: E) {
      const transitions = config.states[current]?.on;
      if (!transitions || !(event in transitions)) {
        throw new Error(\`No transition for \${String(event)} in state \${current}\`);
      }
      current = transitions[event] as S;
      // BUG: no enter/exit actions
      // BUG: no guard conditions
      // BUG: no context/extended state
      return current;
    },
    matches(state: S): boolean { return current === state; },
  };
}`,
};

// ── Fixed code per task (what a "fixer" would produce) ─────────────────────

const fixedCode: Record<string, string> = {
  "cron-parser": `
const MONTH_NAMES: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};
const DOW_NAMES: Record<string, number> = {
  SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6,
};
const SPECIAL: Record<string, string> = {
  "@yearly": "0 0 1 1 *", "@annually": "0 0 1 1 *",
  "@monthly": "0 0 1 * *", "@weekly": "0 0 * * 0",
  "@daily": "0 0 * * *", "@midnight": "0 0 * * *", "@hourly": "0 * * * *",
};
function replaceNames(token: string, names: Record<string, number>): string {
  return token.toUpperCase().replace(/[A-Z]{3}/g, m => names[m] !== undefined ? String(names[m]) : m);
}
function validateBound(v: number, min: number, max: number, raw: string): void {
  if (v < min || v > max) throw new Error(\`Value \${v} out of range [\${min}-\${max}] in "\${raw}"\`);
}
function parseField(raw: string, min: number, max: number, names?: Record<string, number>): Set<number> {
  const values = new Set<number>();
  for (const part of raw.split(",")) {
    let token = part.trim();
    if (names) token = replaceNames(token, names);
    if (token === "*") { for (let i = min; i <= max; i++) values.add(i); continue; }
    const stepMatch = token.match(/^(.+)\\/([0-9]+)$/);
    if (stepMatch) {
      const step = parseInt(stepMatch[2], 10);
      if (step === 0) throw new Error(\`Step cannot be zero in "\${raw}"\`);
      let start = min, end = max;
      if (stepMatch[1] !== "*") {
        const rp = stepMatch[1].split("-");
        start = parseInt(rp[0], 10); end = rp.length > 1 ? parseInt(rp[1], 10) : max;
        validateBound(start, min, max, raw); validateBound(end, min, max, raw);
      }
      for (let i = start; i <= end; i += step) values.add(i);
      continue;
    }
    const rangeMatch = token.match(/^(\\d+)-(\\d+)$/);
    if (rangeMatch) {
      const s = parseInt(rangeMatch[1], 10), e = parseInt(rangeMatch[2], 10);
      validateBound(s, min, max, raw); validateBound(e, min, max, raw);
      for (let i = s; i <= e; i++) values.add(i);
      continue;
    }
    const num = parseInt(token, 10);
    if (isNaN(num)) throw new Error(\`Invalid field value: "\${token}"\`);
    validateBound(num, min, max, raw);
    values.add(num);
  }
  return values;
}
export interface ParsedCron { minutes: Set<number>; hours: Set<number>; daysOfMonth: Set<number>; months: Set<number>; daysOfWeek: Set<number>; }
export function parseCron(expr: string): ParsedCron {
  let normalized = expr.trim();
  const special = SPECIAL[normalized.toLowerCase()];
  if (special) normalized = special;
  const fields = normalized.split(/\\s+/);
  if (fields.length !== 5) throw new Error(\`Expected 5 fields, got \${fields.length}\`);
  const daysOfWeek = parseField(fields[4], 0, 7, DOW_NAMES);
  if (daysOfWeek.has(7)) { daysOfWeek.delete(7); daysOfWeek.add(0); }
  return {
    minutes: parseField(fields[0], 0, 59), hours: parseField(fields[1], 0, 23),
    daysOfMonth: parseField(fields[2], 1, 31), months: parseField(fields[3], 1, 12, MONTH_NAMES), daysOfWeek,
  };
}
function nextInSet(set: Set<number>, cur: number, max: number): number | null {
  for (let i = cur; i <= max; i++) if (set.has(i)) return i;
  return null;
}
export function nextN(expr: string, n: number, after?: Date): Date[] {
  if (n <= 0) return [];
  const cron = parseCron(expr);
  const results: Date[] = [];
  const start = after ? new Date(after) : new Date();
  start.setSeconds(0, 0); start.setMinutes(start.getMinutes() + 1);
  let y = start.getFullYear(), mo = start.getMonth() + 1, d = start.getDate(), h = start.getHours(), mi = start.getMinutes();
  const maxY = y + 8;
  while (results.length < n && y <= maxY) {
    const nm = nextInSet(cron.months, mo, 12);
    if (!nm) { y++; mo = 1; d = 1; h = 0; mi = 0; continue; }
    if (nm > mo) { mo = nm; d = 1; h = 0; mi = 0; }
    const maxD = new Date(y, mo, 0).getDate();
    if (d > maxD) { mo++; d = 1; h = 0; mi = 0; if (mo > 12) { mo = 1; y++; } continue; }
    const nd = nextInSet(cron.daysOfMonth, d, maxD);
    if (!nd) { mo++; d = 1; h = 0; mi = 0; if (mo > 12) { mo = 1; y++; } continue; }
    if (nd > d) { d = nd; h = 0; mi = 0; }
    if (!cron.daysOfWeek.has(new Date(y, mo - 1, d).getDay())) { d++; h = 0; mi = 0; continue; }
    const nh = nextInSet(cron.hours, h, 23);
    if (!nh) { d++; h = 0; mi = 0; continue; }
    if (nh > h) { h = nh; mi = 0; }
    const nmi = nextInSet(cron.minutes, mi, 59);
    if (!nmi) { h++; if (h > 23) { d++; h = 0; } mi = 0; continue; }
    mi = nmi;
    results.push(new Date(y, mo - 1, d, h, mi, 0, 0));
    mi++; if (mi > 59) { h++; mi = 0; if (h > 23) { d++; h = 0; } }
  }
  return results;
}`,

  "lru-cache-ttl": `
interface Node<K, V> { key: K; value: V; expiresAt?: number; prev?: Node<K, V>; next?: Node<K, V>; }
export class LRUCache<K, V> {
  private map = new Map<K, Node<K, V>>();
  private head: Node<K, V> | null = null;
  private tail: Node<K, V> | null = null;
  private _size = 0;
  private cleanupTimer?: ReturnType<typeof setInterval>;
  constructor(private capacity: number, cleanupIntervalMs = 60000) {
    this.cleanupTimer = setInterval(() => this.evictExpired(), cleanupIntervalMs);
    if (typeof this.cleanupTimer === "object" && "unref" in this.cleanupTimer) (this.cleanupTimer as any).unref();
  }
  get size() { return this._size; }
  get(key: K): V | undefined {
    const node = this.map.get(key);
    if (!node) return undefined;
    if (node.expiresAt && Date.now() > node.expiresAt) { this.deleteNode(key, node); return undefined; }
    this.moveToFront(node);
    return node.value;
  }
  set(key: K, value: V, ttlMs?: number): void {
    if (this.map.has(key)) {
      const node = this.map.get(key)!;
      node.value = value;
      node.expiresAt = ttlMs ? Date.now() + ttlMs : undefined;
      this.moveToFront(node);
      return;
    }
    const node: Node<K, V> = { key, value, expiresAt: ttlMs ? Date.now() + ttlMs : undefined };
    this.addToFront(node);
    this.map.set(key, node);
    this._size++;
    if (this._size > this.capacity) this.evictLRU();
  }
  delete(key: K): boolean {
    const node = this.map.get(key);
    if (!node) return false;
    this.deleteNode(key, node);
    return true;
  }
  clear() { this.map.clear(); this.head = null; this.tail = null; this._size = 0; }
  destroy() { if (this.cleanupTimer) clearInterval(this.cleanupTimer); }
  private deleteNode(key: K, node: Node<K, V>) { this.removeNode(node); this.map.delete(key); this._size--; }
  private evictExpired() {
    const now = Date.now();
    for (const [key, node] of this.map) {
      if (node.expiresAt && now > node.expiresAt) this.deleteNode(key, node);
    }
  }
  private moveToFront(node: Node<K, V>) { this.removeNode(node); this.addToFront(node); }
  private addToFront(node: Node<K, V>) { node.next = this.head; node.prev = undefined; if (this.head) this.head.prev = node; this.head = node; if (!this.tail) this.tail = node; }
  private removeNode(node: Node<K, V>) { if (node.prev) node.prev.next = node.next; else this.head = node.next ?? null; if (node.next) node.next.prev = node.prev; else this.tail = node.prev ?? null; }
  private evictLRU() { if (this.tail) this.deleteNode(this.tail.key, this.tail); }
}`,

  "typed-event-emitter": `
type EventMap = Record<string, unknown>;
type Handler<T> = (payload: T) => void;
export class TypedEmitter<Events extends EventMap> {
  private listeners = new Map<keyof Events, Set<Handler<any>>>();
  on<K extends keyof Events>(event: K, handler: Handler<Events[K]>): () => void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(handler);
    return () => this.off(event, handler);
  }
  off<K extends keyof Events>(event: K, handler: Handler<Events[K]>): void {
    this.listeners.get(event)?.delete(handler);
  }
  once<K extends keyof Events>(event: K, handler: Handler<Events[K]>): () => void {
    const wrapper: Handler<Events[K]> = (payload) => { this.off(event, wrapper); handler(payload); };
    return this.on(event, wrapper);
  }
  emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    const handlers = this.listeners.get(event);
    if (!handlers) return;
    for (const fn of [...handlers]) fn(payload);
  }
  waitFor<K extends keyof Events>(event: K, timeoutMs?: number): Promise<Events[K]> {
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const unsub = this.once(event, (payload) => { if (timer) clearTimeout(timer); resolve(payload); });
      if (timeoutMs !== undefined) {
        timer = setTimeout(() => { unsub(); reject(new Error(\`Timeout waiting for \${String(event)}\`)); }, timeoutMs);
      }
    });
  }
}`,

  "weighted-intervals": `
interface Interval { start: number; end: number; weight: number; }
function binarySearch(sorted: Interval[], target: number): number {
  let lo = 0, hi = sorted.length - 1, result = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid].end <= target) { result = mid; lo = mid + 1; } else { hi = mid - 1; }
  }
  return result;
}
export function weightedIntervalScheduling(intervals: Interval[]): { maxWeight: number; selected: Interval[] } {
  if (intervals.length === 0) return { maxWeight: 0, selected: [] };
  const sorted = [...intervals].sort((a, b) => a.end - b.end);
  const n = sorted.length;
  const dp = new Array(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    const p = binarySearch(sorted, sorted[i-1].start);
    const include = sorted[i-1].weight + dp[p + 1];
    dp[i] = Math.max(dp[i-1], include);
  }
  const selected: Interval[] = [];
  let i = n;
  while (i > 0) {
    const p = binarySearch(sorted, sorted[i-1].start);
    const include = sorted[i-1].weight + dp[p + 1];
    if (include >= dp[i-1]) { selected.push(sorted[i-1]); i = p + 1; } else { i--; }
  }
  return { maxWeight: dp[n], selected: selected.reverse() };
}`,

  "token-bucket": `
interface WaiterEntry { tokens: number; resolve: () => void; reject: (err: Error) => void; }
export class TokenBucket {
  private tokens: number;
  private lastRefill: number;
  private rate: number;
  private capacity: number;
  private waiters: WaiterEntry[] = [];
  private drainTimer?: ReturnType<typeof setInterval>;
  private destroyed = false;
  constructor(opts: { rate: number; capacity: number }) {
    this.rate = opts.rate;
    this.capacity = opts.capacity;
    this.tokens = opts.capacity;
    this.lastRefill = Date.now();
    this.drainTimer = setInterval(() => this.drainQueue(), 50);
    if (typeof this.drainTimer === "object" && "unref" in this.drainTimer) (this.drainTimer as any).unref();
  }
  private refill() {
    const now = Date.now();
    const elapsed = (now - this.lastRefill) / 1000;
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.rate);
    this.lastRefill = now;
  }
  tryConsume(tokens = 1): boolean {
    if (tokens === 0) return true;
    this.refill();
    if (this.tokens >= tokens) { this.tokens -= tokens; return true; }
    return false;
  }
  waitForTokens(tokens = 1): Promise<void> {
    if (this.destroyed) return Promise.reject(new Error("Bucket destroyed"));
    if (tokens === 0) return Promise.resolve();
    if (this.tryConsume(tokens)) return Promise.resolve();
    return new Promise((resolve, reject) => { this.waiters.push({ tokens, resolve, reject }); });
  }
  private drainQueue() {
    this.refill();
    while (this.waiters.length > 0) {
      const front = this.waiters[0];
      if (this.tokens >= front.tokens) { this.tokens -= front.tokens; this.waiters.shift()!.resolve(); }
      else break;
    }
  }
  destroy() {
    this.destroyed = true;
    if (this.drainTimer) clearInterval(this.drainTimer);
    for (const w of this.waiters) w.reject(new Error("Bucket destroyed"));
    this.waiters = [];
  }
}`,

  "expression-parser": `
type ASTNode = { type: "number"; value: number } | { type: "unary"; op: string; operand: ASTNode } | { type: "binary"; op: string; left: ASTNode; right: ASTNode };
class Parser {
  private pos = 0;
  constructor(private input: string) {}
  parse(): ASTNode {
    this.skipWS();
    if (this.pos >= this.input.length) throw new Error("Empty expression");
    const result = this.addSub();
    this.skipWS();
    if (this.pos < this.input.length) throw new Error(\`Unexpected token at position \${this.pos}: '\${this.input[this.pos]}'\`);
    return result;
  }
  private addSub(): ASTNode {
    let left = this.mulDiv();
    while (this.pos < this.input.length) {
      this.skipWS();
      if (this.input[this.pos] === "+" || this.input[this.pos] === "-") {
        const op = this.input[this.pos++];
        left = { type: "binary", op, left, right: this.mulDiv() };
      } else break;
    }
    return left;
  }
  private mulDiv(): ASTNode {
    let left = this.power();
    while (this.pos < this.input.length) {
      this.skipWS();
      if (this.input[this.pos] === "*" || this.input[this.pos] === "/") {
        const op = this.input[this.pos++];
        left = { type: "binary", op, left, right: this.power() };
      } else break;
    }
    return left;
  }
  private power(): ASTNode {
    const base = this.unary();
    this.skipWS();
    if (this.pos < this.input.length && this.input[this.pos] === "^") {
      this.pos++;
      return { type: "binary", op: "^", left: base, right: this.power() };
    }
    return base;
  }
  private unary(): ASTNode {
    this.skipWS();
    if (this.input[this.pos] === "-") { this.pos++; return { type: "unary", op: "-", operand: this.unary() }; }
    if (this.input[this.pos] === "+") { this.pos++; return this.unary(); }
    return this.atom();
  }
  private atom(): ASTNode {
    this.skipWS();
    if (this.input[this.pos] === "(") {
      this.pos++;
      const inner = this.addSub();
      this.skipWS();
      if (this.input[this.pos] !== ")") throw new Error(\`Missing closing parenthesis at position \${this.pos}\`);
      this.pos++;
      return inner;
    }
    return this.number();
  }
  private number(): ASTNode {
    this.skipWS();
    const start = this.pos;
    while (this.pos < this.input.length && "0123456789.".includes(this.input[this.pos])) this.pos++;
    if (this.pos === start) throw new Error(\`Expected number at position \${this.pos}\`);
    return { type: "number", value: parseFloat(this.input.slice(start, this.pos)) };
  }
  private skipWS() { while (this.pos < this.input.length && this.input[this.pos] === " ") this.pos++; }
}
export function evaluate(expr: string): number {
  return evalNode(new Parser(expr).parse());
}
function evalNode(node: ASTNode): number {
  if (node.type === "number") return node.value;
  if (node.type === "unary") return node.op === "-" ? -evalNode(node.operand) : evalNode(node.operand);
  const l = evalNode(node.left), r = evalNode(node.right);
  switch (node.op) { case "+": return l + r; case "-": return l - r; case "*": return l * r; case "/": return l / r; case "^": return Math.pow(l, r); default: throw new Error("Unknown op"); }
}`,

  "migration-engine": `
interface Migration { version: number; name: string; up: () => Promise<void>; down: () => Promise<void>; }
export class MigrationEngine {
  private applied: number[] = [];
  private migrations: Migration[];
  private locked = false;
  constructor(migrations: Migration[]) {
    const versions = migrations.map(m => m.version);
    if (new Set(versions).size !== versions.length) throw new Error("Duplicate migration versions");
    this.migrations = [...migrations].sort((a, b) => a.version - b.version);
  }
  private async withLock<T>(fn: () => Promise<T>): Promise<T> {
    if (this.locked) throw new Error("Migration already in progress");
    this.locked = true;
    try { return await fn(); } finally { this.locked = false; }
  }
  async migrate(target?: number): Promise<void> {
    return this.withLock(async () => {
      const t = target ?? this.migrations[this.migrations.length - 1]?.version ?? 0;
      const current = this.applied.length > 0 ? Math.max(...this.applied) : 0;
      if (t > current) {
        const toApply = this.migrations.filter(m => m.version > current && m.version <= t);
        const appliedInBatch: number[] = [];
        try {
          for (const m of toApply) { await m.up(); appliedInBatch.push(m.version); this.applied.push(m.version); }
        } catch (err) {
          for (const v of appliedInBatch.reverse()) {
            const m = this.migrations.find(m => m.version === v)!;
            try { await m.down(); } catch {}
            this.applied = this.applied.filter(av => av !== v);
          }
          throw err;
        }
      } else if (t < current) {
        const toRollback = this.migrations.filter(m => m.version > t && this.applied.includes(m.version)).reverse();
        for (const m of toRollback) { await m.down(); this.applied = this.applied.filter(v => v !== m.version); }
      }
    });
  }
  async rollback(steps = 1): Promise<void> {
    return this.withLock(async () => {
      for (let i = 0; i < steps && this.applied.length > 0; i++) {
        const version = this.applied[this.applied.length - 1];
        const m = this.migrations.find(m => m.version === version);
        if (m) await m.down();
        this.applied.pop();
      }
    });
  }
  status() { return [...this.applied]; }
}`,

  "http-retry-client": `
type CircuitState = "closed" | "open" | "half-open";
interface CircuitBreakerConfig { failureThreshold: number; resetTimeoutMs: number; }
interface HttpClientConfig { maxRetries?: number; baseDelay?: number; timeout?: number; circuitBreaker?: CircuitBreakerConfig; }
export class HttpClient {
  private maxRetries: number;
  private baseDelay: number;
  private timeout: number;
  private circuitState: CircuitState = "closed";
  private failureCount = 0;
  private failureThreshold: number;
  private resetTimeoutMs: number;
  private nextAttemptAt = 0;
  constructor(config: HttpClientConfig = {}) {
    this.maxRetries = config.maxRetries ?? 3;
    this.baseDelay = config.baseDelay ?? 1000;
    this.timeout = config.timeout ?? 30000;
    this.failureThreshold = config.circuitBreaker?.failureThreshold ?? 5;
    this.resetTimeoutMs = config.circuitBreaker?.resetTimeoutMs ?? 30000;
  }
  async request(url: string, options?: RequestInit): Promise<Response> {
    this.checkCircuit();
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeout);
      try {
        const response = await fetch(url, { ...options, signal: controller.signal });
        clearTimeout(timer);
        if (response.ok) { this.onSuccess(); return response; }
        if ([500, 502, 503, 429].includes(response.status)) {
          this.onFailure();
          if (attempt < this.maxRetries) {
            const retryAfter = response.status === 429 ? this.parseRetryAfter(response) : null;
            await this.delay(attempt, retryAfter);
            continue;
          }
        }
        return response;
      } catch (err) {
        clearTimeout(timer);
        this.onFailure();
        if (attempt >= this.maxRetries) throw err;
        await this.delay(attempt);
      }
    }
    throw new Error("Unreachable");
  }
  private checkCircuit() {
    if (this.circuitState === "open") {
      if (Date.now() >= this.nextAttemptAt) { this.circuitState = "half-open"; }
      else throw new Error("Circuit breaker is open");
    }
  }
  private onSuccess() { this.failureCount = 0; this.circuitState = "closed"; }
  private onFailure() {
    this.failureCount++;
    if (this.failureCount >= this.failureThreshold) {
      this.circuitState = "open";
      this.nextAttemptAt = Date.now() + this.resetTimeoutMs;
    }
  }
  private parseRetryAfter(response: Response): number | null {
    const header = response.headers.get("Retry-After");
    if (!header) return null;
    const seconds = parseInt(header, 10);
    return isNaN(seconds) ? null : seconds * 1000;
  }
  private delay(attempt: number, retryAfterMs?: number | null): Promise<void> {
    const base = retryAfterMs ?? this.baseDelay * Math.pow(2, attempt);
    const jitter = base * 0.5 * Math.random();
    return new Promise(r => setTimeout(r, base + jitter));
  }
}`,

  "myers-diff": `
interface DiffOp { type: "equal" | "insert" | "delete"; value: string; }
export function diff(a: string[], b: string[]): DiffOp[] {
  let prefixLen = 0;
  while (prefixLen < a.length && prefixLen < b.length && a[prefixLen] === b[prefixLen]) prefixLen++;
  let suffixLen = 0;
  while (suffixLen < a.length - prefixLen && suffixLen < b.length - prefixLen && a[a.length - 1 - suffixLen] === b[b.length - 1 - suffixLen]) suffixLen++;
  const prefix: DiffOp[] = a.slice(0, prefixLen).map(v => ({ type: "equal" as const, value: v }));
  const suffix: DiffOp[] = a.slice(a.length - suffixLen).map(v => ({ type: "equal" as const, value: v }));
  const trimA = a.slice(prefixLen, a.length - suffixLen);
  const trimB = b.slice(prefixLen, b.length - suffixLen);
  const core = myersDiff(trimA, trimB);
  return [...prefix, ...core, ...suffix];
}
function myersDiff(a: string[], b: string[]): DiffOp[] {
  const n = a.length, m = b.length;
  if (n === 0 && m === 0) return [];
  if (n === 0) return b.map(v => ({ type: "insert" as const, value: v }));
  if (m === 0) return a.map(v => ({ type: "delete" as const, value: v }));
  const max = n + m;
  const vSize = 2 * max + 1;
  const v = new Int32Array(vSize).fill(-1);
  v[max + 1] = 0;
  const trace: Int32Array[] = [];
  outer: for (let d = 0; d <= max; d++) {
    const snapshot = new Int32Array(v);
    trace.push(snapshot);
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[max + k - 1] < v[max + k + 1])) { x = v[max + k + 1]; }
      else { x = v[max + k - 1] + 1; }
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; }
      v[max + k] = x;
      if (x >= n && y >= m) break outer;
    }
  }
  const ops: DiffOp[] = [];
  let cx = n, cy = m;
  for (let d = trace.length - 1; d > 0; d--) {
    const prev = trace[d - 1];
    const k = cx - cy;
    let prevK: number;
    if (k === -d || (k !== d && prev[max + k - 1] < prev[max + k + 1])) { prevK = k + 1; }
    else { prevK = k - 1; }
    const prevX = prev[max + prevK];
    const prevY = prevX - prevK;
    while (cx > prevX && cy > prevY) { cx--; cy--; ops.push({ type: "equal", value: a[cx] }); }
    if (k > prevK) { cx--; ops.push({ type: "delete", value: a[cx] }); }
    else if (k < prevK) { cy--; ops.push({ type: "insert", value: b[cy] }); }
  }
  while (cx > 0 && cy > 0 && a[cx-1] === b[cy-1]) { cx--; cy--; ops.push({ type: "equal", value: a[cx] }); }
  return ops.reverse();
}
export function patch(original: string[], ops: DiffOp[]): string[] {
  const result: string[] = [];
  let i = 0;
  for (const op of ops) {
    if (op.type === "equal") { result.push(original[i++]); }
    else if (op.type === "insert") { result.push(op.value); }
    else { i++; }
  }
  return result;
}`,

  "state-machine-dsl": `
type StateConfig<C> = { on?: Record<string, string>; enter?: (ctx: C) => C; exit?: (ctx: C) => C; };
interface MachineConfig<C> { initial: string; context: C; states: Record<string, StateConfig<C>>; }
interface MachineInstance<C> { state: string; context: C; send(event: string): void; matches(state: string): boolean; }
export function createMachine<C>(config: MachineConfig<C>): MachineInstance<C> {
  let current = config.initial;
  let ctx = config.context;
  if (!config.states[current]) throw new Error(\`Unknown initial state: \${current}\`);
  const enterAction = config.states[current]?.enter;
  if (enterAction) ctx = enterAction(ctx);
  return {
    get state() { return current; },
    get context() { return ctx; },
    send(event: string) {
      const stateConfig = config.states[current];
      if (!stateConfig?.on || !(event in stateConfig.on)) {
        throw new Error(\`No transition for event "\${event}" in state "\${current}"\`);
      }
      const target = stateConfig.on[event];
      if (!config.states[target]) throw new Error(\`Unknown target state: \${target}\`);
      const exitAction = config.states[current]?.exit;
      if (exitAction) ctx = exitAction(ctx);
      current = target;
      const enterAction = config.states[current]?.enter;
      if (enterAction) ctx = enterAction(ctx);
    },
    matches(state: string) { return current === state; },
  };
}`,
};

// ── Code generation ────────────────────────────────────────────────────────

/**
 * Generate a code string for the first pass, varied per trial by appending
 * a trial-specific comment and adjusting based on active bug count.
 */
export function generateFirstPassCode(
  taskId: string,
  trialSeed: number,
  activeBugCount: number
): string {
  const base = firstPassCode[taskId];
  if (!base) return `// no template for ${taskId}`;
  // Append trial-specific comment to make each trial's code unique
  const trialComment = `\n// Trial seed: ${trialSeed}, active bugs: ${activeBugCount}`;
  return base + trialComment;
}

/**
 * Generate a code string for the fix pass. The fixed code is a blend:
 * if many bugs remain unfixed, append a comment indicating partial fixes.
 */
export function generateFixedCode(
  taskId: string,
  fixedBugCount: number,
  totalBugCount: number
): string {
  const base = fixedCode[taskId];
  if (!base) return `// no template for ${taskId}`;
  const completeness =
    totalBugCount > 0 ? ((fixedBugCount / totalBugCount) * 100).toFixed(0) : "100";
  const fixComment = `\n// Fix completeness: ${completeness}% (${fixedBugCount}/${totalBugCount} bugs addressed)`;
  return base + fixComment;
}

/**
 * Get the raw first-pass code length for a task (for one-shot baselines).
 */
export function getFirstPassCode(taskId: string): string {
  return firstPassCode[taskId] ?? "";
}
