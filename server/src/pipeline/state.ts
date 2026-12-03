import { collections } from "../db";
import type { PipelineState, StepStatus } from "../types";

/**
 * Durable pipeline state.
 *
 * The Python version kept this in a module-level dict, which works on a
 * long-lived process but is meaningless on Vercel: every invocation is a fresh
 * isolate, so the admin page's 3-second poll would always read `idle` and the
 * user would see "the button does nothing" again.
 *
 * Storing it in MongoDB means the worker that runs the job and the browser
 * that polls the status are looking at the same document.
 */

const ACTIVE_ID = "active";
export const PIPELINE_LOG_LIMIT = 500;

const IDLE: PipelineState = {
  is_running: false,
  current_step: "",
  current_step_index: 0,
  total_steps: 0,
  progress: 0,
  step_status: "idle",
  error: "",
  report: null,
  log: [],
  started_at: null,
  finished_at: null,
};

export async function readPipeline(): Promise<PipelineState> {
  try {
    const doc = await collections.pipelineRuns.findOne({ _id: ACTIVE_ID });
    if (!doc) return { ...IDLE };
    const { _id, ...rest } = doc;
    return { ...IDLE, ...rest, log: rest.log ?? [] } as PipelineState;
  } catch {
    return { ...IDLE };
  }
}

async function write(patch: Partial<PipelineState>): Promise<PipelineState> {
  await collections.pipelineRuns.updateOne(
    { _id: ACTIVE_ID },
    { $set: patch },
    { upsert: true },
  );
  return readPipeline();
}

function nowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "");
}

export async function beginPipeline(steps: string[]): Promise<PipelineState> {
  if (!steps.length) {
    return write({
      is_running: false,
      step_status: "error" as StepStatus,
      error: "Heç bir addım seçilmədi.",
      current_step: "",
      started_at: nowIso(),
      finished_at: nowIso(),
      progress: 0,
      log: [],
      report: null,
    });
  }
  return write({
    is_running: true,
    current_step: steps[0],
    current_step_index: 0,
    total_steps: steps.length,
    progress: 0,
    step_status: "running",
    error: "",
    report: null,
    log: [],
    started_at: nowIso(),
    finished_at: null,
  });
}

export async function setProgress(percent: number, text: string): Promise<void> {
  // `current_step` must survive into the final state: the closing message
  // ("no matches found, stopping") is the most useful thing on screen and
  // clearing it was the original cause of the silent-button bug.
  await write({ progress: percent, current_step: text });
}

export async function appendLog(text: string): Promise<void> {
  const state = await readPipeline();
  const lines = [...(state.log ?? []), text];
  if (lines.length > PIPELINE_LOG_LIMIT) {
    const drop = lines.length - PIPELINE_LOG_LIMIT;
    lines.splice(0, drop);
    lines.unshift(`... (${drop} evvelki setir gizledildi)`);
  }
  await write({ log: lines });
}

export async function finishPipeline(
  status: StepStatus,
  error: string,
  report: unknown,
  progress?: number,
): Promise<void> {
  const patch: Partial<PipelineState> = {
    is_running: false,
    current_step_index: 0,
    total_steps: 0,
    step_status: status,
    error,
    report: (report ?? null) as PipelineState["report"],
    finished_at: nowIso(),
  };
  if (progress !== undefined) patch.progress = progress;
  await write(patch);
}

export async function isPipelineRunning(): Promise<boolean> {
  const state = await readPipeline();
  return state.is_running === true;
}

/**
 * A run that claims to be active but has no `finished_at` and started over an
 * hour ago died with its host. Clearing it stops the admin button from being
 * permanently locked out.
 */
export async function reapStaleRuns(maxAgeMs = 60 * 60 * 1000): Promise<number> {
  try {
    const state = await readPipeline();
    if (!state.is_running || !state.started_at) return 0;
    const started = Date.parse(state.started_at);
    if (Number.isFinite(started) && Date.now() - started > maxAgeMs) {
      await write({
        is_running: false,
        step_status: "error",
        error: "Is bir nece saatdir donmusdu - server olmadan yeri kesildi.",
        finished_at: nowIso(),
      });
      return 1;
    }
  } catch {
    /* ignore */
  }
  return 0;
}

export const FsStatsState = {
  read: async (): Promise<{ is_running: boolean; progress: number; current_page: string }> => {
    try {
      const doc = await collections.pipelineRuns.findOne({ _id: "fs_stats" });
      return {
        is_running: doc?.is_running ?? false,
        progress: doc?.progress ?? 0,
        current_page: doc?.current_page ?? "",
      };
    } catch {
      return { is_running: false, progress: 0, current_page: "" };
    }
  },
  set: async (patch: Record<string, unknown>): Promise<void> => {
    await collections.pipelineRuns.updateOne(
      { _id: "fs_stats" },
      { $set: patch },
      { upsert: true },
    );
  },
};
