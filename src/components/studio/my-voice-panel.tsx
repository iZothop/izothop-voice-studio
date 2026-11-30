"use client";

import { useState } from "react";
import { AudioLines } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { formatLufs, formatTruePeak } from "@/lib/audio/lufs";
import { fitMyVoice, type VoiceFitReport } from "@/lib/audio/voice-fit";
import { getEngine } from "@/lib/audio/engine";
import { defaultEq } from "@/lib/audio/types";
import { mergeEq } from "@/lib/audio/profiles";
import { useStudioStore } from "@/store/studio-store";

export function MyVoicePanel() {
  const [report, setReport] = useState<VoiceFitReport | null>(null);
  const saveProfile = useStudioStore((s) => s.saveProfile);
  const replaceEq = useStudioStore((s) => s.replaceEq);

  function analyze() {
    const buf = getEngine().buffer;
    if (!buf) {
      toast.error("Нужна запись 10–15 секунд вашего голоса");
      return;
    }
    if (buf.duration < 8) {
      toast.error("Запишите ещё чуть-чуть: нужно 10–15 секунд речи");
      return;
    }
    const next = fitMyVoice(buf);
    setReport(next);
    toast.success("Спектр и уровень сняты");
  }

  function apply() {
    if (!report) return;
    const next = mergeEq(defaultEq(), report.patch);
    replaceEq(next);
    const saved = saveProfile("all", "Мой голос");
    if (!saved.ok) {
      toast.error(saved.error);
      return;
    }
    toast.success("Пресет «Мой голос» сохранён");
  }

  return (
    <section className="rounded-2xl bg-card p-4 shadow-border">
      <p className="font-display text-base text-foreground">Мой голос</p>
      <p className="mt-1 text-sm text-muted-foreground">
        Запишите 10–15 секунд речи, затем подберём эквалайзер и компрессию под ваш тембр и уровень.
      </p>
      <Button className="mt-3 w-full" variant="secondary" onClick={analyze}>
        <AudioLines />
        Проанализировать клип
      </Button>
      {report ? (
        <div className="mt-3 grid gap-1 font-mono text-2xs text-muted-foreground">
          <p>
            {formatLufs(report.lufs)} · {formatTruePeak(report.truePeakDb)} · пик/RMS {report.crestDb.toFixed(1)} дБ ·{" "}
            {report.duration.toFixed(1)} с
          </p>
          <p>
            EQ: {report.bands.map((v) => (v >= 0 ? `+${v}` : `${v}`)).join("  ")} дБ
          </p>
          <p>
            Компрессор: {report.patch.compressor?.enabled ? "вкл" : "выкл"}
            {report.patch.compressor?.enabled
              ? ` · ${report.patch.compressor.ratio}:1 · makeup ${report.patch.compressor.makeup} дБ`
              : ""}
          </p>
          <Button className="mt-2" onClick={apply}>
            Сохранить пресет «Мой голос»
          </Button>
        </div>
      ) : null}
    </section>
  );
}
