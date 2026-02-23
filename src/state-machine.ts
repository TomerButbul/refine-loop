import type { Session, TransitionResult, EvaluationResult, ReviewFocus, Review } from "./types.js";
import { parseReview } from "./parse-review.js";
import {
  builderPrompt,
  reviewerPrompt as defaultReviewerPrompt,
  fixerPrompt as defaultFixerPrompt,
  focusedReviewerPrompt,
  completionMessage,
} from "./prompts.js";
import { stripCodeFences } from "./strip-code-fences.js";
import { isMultiFile, parseFilesBlock } from "./file-utils.js";
import { randomUUID } from "node:crypto";

export interface PromptOverrides {
  reviewerPrompt?: (code: string) => string;
  fixerPrompt?: (code: string, score: number, issues: string[], evalResult?: EvaluationResult) => string;
}

export interface TransitionOptions {
  evaluationResults?: EvaluationResult;
}

export interface CreateSessionParams {
  task: string;
  context?: string;
  maxIterations?: number;
  threshold?: number;
  multiFile?: boolean;
  reviewFocuses?: ReviewFocus[];
}

export interface CreateSessionResult {
  session: Session;
  prompt: string;
}

export function createSession(params: CreateSessionParams): CreateSessionResult {
  const { task, context = "", maxIterations = 3, threshold = 8, multiFile, reviewFocuses } = params;

  const id = randomUUID().slice(0, 8);
  const session: Session = {
    id,
    task,
    context,
    phase: "building",
    iteration: 1,
    maxIterations,
    threshold,
    currentCode: "",
    history: [],
  };

  if (multiFile) {
    session.multiFile = true;
    session.files = {};
  }

  if (reviewFocuses && reviewFocuses.length > 0) {
    session.reviewFocuses = reviewFocuses;
  }

  const prompt = builderPrompt(task, context);

  return { session, prompt };
}

export function transition(
  session: Session,
  content: string,
  overrides?: PromptOverrides,
  options?: TransitionOptions
): TransitionResult {
  const reviewerPrompt = overrides?.reviewerPrompt ?? defaultReviewerPrompt;
  const fixerPrompt = overrides?.fixerPrompt ?? defaultFixerPrompt;

  // ── CANCELLED ──
  if (session.phase === "cancelled") {
    return {
      message: `❌ Session "${session.id}" has been cancelled. Start a new session with refine_start.`,
      isComplete: true,
      error: "session_cancelled",
    };
  }

  // ── BUILDING → REVIEWING ──
  if (session.phase === "building") {
    const code = stripCodeFences(content);
    session.currentCode = code;

    // Multi-file detection
    if (session.multiFile || isMultiFile(code)) {
      const parsed = parseFilesBlock(code);
      if (parsed) {
        session.files = parsed;
        session.multiFile = true;
      }
    }

    session.phase = "reviewing";

    // If multi-focus reviews are configured, start focused review sequence
    if (session.reviewFocuses && session.reviewFocuses.length > 0) {
      session.remainingFocuses = [...session.reviewFocuses];
      session.pendingReviews = [];
      const focus = session.remainingFocuses.shift()!;
      const prompt = focusedReviewerPrompt(code, focus);
      return {
        message: [
          `📝 Code received (iteration ${session.iteration}). Now entering REVIEW phase.`,
          `   Review focus: ${focus.name} (${session.reviewFocuses.length - (session.remainingFocuses?.length ?? 0)}/${session.reviewFocuses.length})`,
          ``,
          `── Instructions ──`,
          prompt,
          ``,
          `Submit your review JSON with refine_submit, session_id="${session.id}".`,
        ].join("\n"),
        isComplete: false,
      };
    }

    const prompt = reviewerPrompt(code);
    return {
      message: [
        `📝 Code received (iteration ${session.iteration}). Now entering REVIEW phase.`,
        ``,
        `── Instructions ──`,
        prompt,
        ``,
        `Submit your review JSON with refine_submit, session_id="${session.id}".`,
      ].join("\n"),
      isComplete: false,
    };
  }

  // ── REVIEWING → COMPLETE or FIXING ──
  if (session.phase === "reviewing") {
    const review = parseReview(content);

    if (!review) {
      return {
        message: [
          `⚠️ Could not parse review JSON. Please resubmit in this exact format (no markdown, no code fence):`,
          `{"score": N, "issues": ["issue1", "issue2"], "summary": "brief assessment"}`,
          ``,
          `Submit again with refine_submit, session_id="${session.id}".`,
        ].join("\n"),
        isComplete: false,
        error: "parse_failed",
      };
    }

    // Multi-focus: collect reviews from all focuses before proceeding
    if (session.remainingFocuses && session.remainingFocuses.length > 0) {
      session.pendingReviews = session.pendingReviews ?? [];
      session.pendingReviews.push(review);

      const focus = session.remainingFocuses.shift()!;
      const focusIndex = (session.reviewFocuses?.length ?? 0) - (session.remainingFocuses.length) ;
      const prompt = focusedReviewerPrompt(session.currentCode, focus);
      return {
        message: [
          `📝 Review received for focus ${focusIndex}/${session.reviewFocuses?.length ?? 0}. Next focus: ${focus.name}`,
          ``,
          `── Instructions ──`,
          prompt,
          ``,
          `Submit your review JSON with refine_submit, session_id="${session.id}".`,
        ].join("\n"),
        isComplete: false,
      };
    }

    // Multi-focus: merge all pending reviews into a single review
    let mergedReview: Review;
    if (session.pendingReviews && session.pendingReviews.length > 0) {
      session.pendingReviews.push(review);
      mergedReview = mergeReviews(session.pendingReviews, session.reviewFocuses ?? []);
      session.pendingReviews = [];
    } else {
      mergedReview = review;
    }

    // Record history
    const historyEntry: import("./types.js").HistoryEntry = {
      iteration: session.iteration,
      code: session.currentCode,
      review: mergedReview,
    };
    if (session.files && Object.keys(session.files).length > 0) {
      historyEntry.files = { ...session.files };
    }
    session.history.push(historyEntry);

    // Check if score meets threshold
    if (mergedReview.score >= session.threshold) {
      session.phase = "complete";
      return {
        message: completionMessage(session, mergedReview),
        isComplete: true,
        review: mergedReview,
      };
    }

    // Check if max iterations reached
    if (session.iteration >= session.maxIterations) {
      session.phase = "complete";
      return {
        message: [
          `⏱️ Max iterations reached (${session.maxIterations}).`,
          ``,
          completionMessage(session, mergedReview),
        ].join("\n"),
        isComplete: true,
        review: mergedReview,
      };
    }

    // Needs fixing — pass evaluationResults if available
    session.phase = "fixing";
    const prompt = fixerPrompt(session.currentCode, mergedReview.score, mergedReview.issues, options?.evaluationResults);

    return {
      message: [
        `🔧 Score: ${mergedReview.score}/10 (threshold: ${session.threshold}). Entering FIX phase.`,
        `   Issues found: ${mergedReview.issues.length}`,
        ``,
        `── Instructions ──`,
        prompt,
        ``,
        `Submit the fixed code with refine_submit, session_id="${session.id}".`,
      ].join("\n"),
      isComplete: false,
      review: mergedReview,
    };
  }

  // ── FIXING → REVIEWING ──
  if (session.phase === "fixing") {
    const code = stripCodeFences(content);
    session.currentCode = code;

    // Multi-file detection
    if (session.multiFile || isMultiFile(code)) {
      const parsed = parseFilesBlock(code);
      if (parsed) {
        session.files = parsed;
        session.multiFile = true;
      }
    }

    session.iteration += 1;
    session.phase = "reviewing";

    // If multi-focus reviews, start focused review sequence
    if (session.reviewFocuses && session.reviewFocuses.length > 0) {
      session.remainingFocuses = [...session.reviewFocuses];
      session.pendingReviews = [];
      const focus = session.remainingFocuses.shift()!;
      const prompt = focusedReviewerPrompt(code, focus);
      return {
        message: [
          `📝 Fixed code received (iteration ${session.iteration}). Back to REVIEW phase.`,
          `   Review focus: ${focus.name} (1/${session.reviewFocuses.length})`,
          ``,
          `── Instructions ──`,
          prompt,
          ``,
          `Submit your review JSON with refine_submit, session_id="${session.id}".`,
        ].join("\n"),
        isComplete: false,
      };
    }

    const prompt = reviewerPrompt(code);
    return {
      message: [
        `📝 Fixed code received (iteration ${session.iteration}). Back to REVIEW phase.`,
        ``,
        `── Instructions ──`,
        prompt,
        ``,
        `Submit your review JSON with refine_submit, session_id="${session.id}".`,
      ].join("\n"),
      isComplete: false,
    };
  }

  // ── COMPLETE ──
  if (session.phase === "complete") {
    const lastReview = session.history[session.history.length - 1]?.review;
    return {
      message: [
        `ℹ️ Session "${session.id}" is already complete.`,
        ``,
        lastReview ? completionMessage(session, lastReview) : `Final code:\n${session.currentCode}`,
      ].join("\n"),
      isComplete: true,
      review: lastReview ?? undefined,
    };
  }

  return {
    message: `❌ Unexpected phase: ${session.phase}`,
    isComplete: false,
    error: "unexpected_phase",
  };
}

/**
 * Merge multiple focused reviews into a single weighted-average review.
 */
function mergeReviews(reviews: Review[], focuses: ReviewFocus[]): Review {
  let totalWeight = 0;
  let weightedScore = 0;
  const allIssues: string[] = [];
  const summaryParts: string[] = [];

  for (let i = 0; i < reviews.length; i++) {
    const r = reviews[i];
    const weight = focuses[i]?.weight ?? 1;
    totalWeight += weight;
    weightedScore += r.score * weight;
    allIssues.push(...r.issues);
    if (r.summary) {
      const label = focuses[i]?.name ?? `focus-${i + 1}`;
      summaryParts.push(`[${label}] ${r.summary}`);
    }
  }

  const score = totalWeight > 0 ? Math.round(weightedScore / totalWeight) : reviews[0]?.score ?? 0;

  return {
    score,
    issues: allIssues,
    summary: summaryParts.join("; "),
  };
}
