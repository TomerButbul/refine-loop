export type Phase = "building" | "reviewing" | "fixing" | "complete" | "cancelled";

export interface Review {
  score: number;
  issues: string[];
  summary: string;
}

export interface HistoryEntry {
  iteration: number;
  code: string;
  files?: Record<string, string>;
  review: Review | null;
}

export interface Session {
  id: string;
  task: string;
  context: string;
  phase: Phase;
  iteration: number;
  maxIterations: number;
  threshold: number;
  currentCode: string;
  files?: Record<string, string>;
  multiFile?: boolean;
  reviewFocuses?: ReviewFocus[];
  pendingReviews?: Review[];
  remainingFocuses?: ReviewFocus[];
  history: HistoryEntry[];
}

export interface EvalCheck {
  name: string;
  passed: boolean;
  weight: number;
  detail?: string;
}

export interface EvaluationResult {
  score: number;
  totalWeight: number;
  passedWeight: number;
  checks: EvalCheck[];
}

export interface ReviewFocus {
  name: string;
  description: string;
  weight: number; // 1-3
}

export interface TransitionResult {
  message: string;
  isComplete: boolean;
  review?: Review;
  error?: string;
}
