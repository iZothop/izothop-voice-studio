import { Capacitor, registerPlugin } from "@capacitor/core";
import { withTimeout } from "./with-timeout.ts";

type SonaraWorkPlugin = {
  start(options: { title: string; text: string }): Promise<{ started?: boolean; error?: string } | void>;
  update(options: { title?: string; text?: string }): Promise<void>;
  finish(options: { title: string; text: string }): Promise<void>;
  cancel(): Promise<void>;
  isHolding(): Promise<{ holding: boolean }>;
};

const SonaraWork = registerPlugin<SonaraWorkPlugin>("SonaraWork");

export type BackgroundWorkKind = "stt" | "tts";

const TITLES: Record<BackgroundWorkKind, { run: string; done: string; fail: string }> = {
  stt: {
    run: "Расшифровка iZothop Voice Studio",
    done: "Расшифровка готова",
    fail: "Не удалось расшифровать запись",
  },
  tts: {
    run: "Синтез iZothop Voice Studio",
    done: "Синтез готов",
    fail: "Не удалось синтезировать речь",
  },
};

/** Native FGS start must never stall the job. Huawei / Android 14 may throw or hang. */
export const WORK_START_TIMEOUT_MS = 2_000;
const WORK_CALL_TIMEOUT_MS = 1_500;

async function nativePlugin(): Promise<SonaraWorkPlugin | null> {
  try {
    if (!Capacitor.isNativePlatform()) return null;
    return SonaraWork;
  } catch {
    return null;
  }
}

async function softCall(run: () => Promise<unknown>, ms = WORK_CALL_TIMEOUT_MS): Promise<boolean> {
  try {
    await withTimeout(Promise.resolve().then(run), ms, "sonara-work-call");
    return true;
  } catch {
    return false;
  }
}

/**
 * Keep a long STT/TTS job alive with a foreground service when possible.
 * The service is best-effort: a timeout, SecurityException or a hanging
 * plugin call must not block or swallow the actual work.
 */
export async function withBackgroundWork<T>(
  kind: BackgroundWorkKind,
  run: (report: (text: string) => void) => Promise<T>,
): Promise<T> {
  const labels = TITLES[kind];
  let plugin: SonaraWorkPlugin | null = null;
  try {
    plugin = await withTimeout(nativePlugin(), WORK_CALL_TIMEOUT_MS, "sonara-work-plugin");
  } catch {
    plugin = null;
  }
  if (!plugin) return run(() => undefined);

  let active = false;
  try {
    const started = await withTimeout(
      plugin.start({ title: labels.run, text: "Готовлю…" }),
      WORK_START_TIMEOUT_MS,
      "sonara-work-start",
    );
    active = !started || started.started !== false;
  } catch {
    active = false;
    void softCall(() => plugin!.cancel());
  }

  const report = (text: string) => {
    if (!active || !plugin) return;
    void softCall(() => plugin!.update({ text }));
  };

  try {
    const result = await run(report);
    if (active && plugin) {
      await softCall(() => plugin!.finish({ title: "iZothop Voice Studio", text: labels.done }), WORK_START_TIMEOUT_MS);
    }
    return result;
  } catch (error) {
    if (active && plugin) {
      await softCall(() => plugin!.finish({ title: "iZothop Voice Studio", text: labels.fail }), WORK_START_TIMEOUT_MS);
    }
    throw error;
  }
}

export { SonaraWork };
