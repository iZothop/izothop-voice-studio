import { buildZip } from "../audio/zip.ts";
import {
  groupSpeakerTurns,
  speakerLabel,
  toPlainText,
  toSrt,
  type Transcript,
  type TranscriptWord,
} from "./transcript.ts";

function pad(n: number, w = 2): string {
  return String(n).padStart(w, "0");
}

function vttStamp(t: number): string {
  const ms = Math.max(0, t);
  const h = Math.floor(ms / 3600);
  const m = Math.floor((ms % 3600) / 60);
  const s = Math.floor(ms % 60);
  const milli = Math.round((ms - Math.floor(ms)) * 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(milli, 3)}`;
}

function cueText(words: TranscriptWord[], speakers?: Record<string, string>): string {
  if (!words.length) return "";
  const speaker = words[0]!.speaker;
  const body = words.map((w) => w.text).join(" ");
  if (speaker === undefined) return body;
  return `${speakerLabel(speaker, speakers)}: ${body}`;
}

export function toTxt(transcript: Transcript): string {
  return toPlainText(transcript);
}

export function toVtt(transcript: Transcript, maxChars = 42): string {
  const words = transcript.words.filter((w) => w.text.trim());
  const lines = ["WEBVTT", ""];
  if (!words.length) {
    if (transcript.text.trim()) {
      lines.push("00:00:00.000 --> " + vttStamp(transcript.duration || 1), transcript.text.trim(), "");
    }
    return lines.join("\n");
  }
  let i = 0;
  let cue = 1;
  while (i < words.length) {
    const startSpeaker = words[i]!.speaker;
    const chunk: TranscriptWord[] = [];
    let chars = 0;
    while (i < words.length) {
      const w = words[i]!;
      if (chunk.length && w.speaker !== startSpeaker) break;
      const add = w.text.length + (chunk.length ? 1 : 0);
      if (chunk.length && chars + add > maxChars) break;
      chunk.push(w);
      chars += add;
      i += 1;
    }
    const start = chunk[0]!.start;
    const end = Math.max(chunk[chunk.length - 1]!.end, start + 0.4);
    lines.push(String(cue), `${vttStamp(start)} --> ${vttStamp(end)}`);
    const speaker = chunk[0]!.speaker;
    if (speaker !== undefined) {
      lines.push(`<v ${escapeVtt(speakerLabel(speaker, transcript.speakers))}>${escapeVtt(chunk.map((w) => w.text).join(" "))}`);
    } else {
      lines.push(escapeVtt(chunk.map((w) => w.text).join(" ")));
    }
    lines.push("");
    cue += 1;
  }
  return lines.join("\n");
}

function escapeVtt(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function wp(text: string, bold = false): string {
  const t = xmlEscape(text);
  const rpr = bold ? "<w:rPr><w:b/></w:rPr>" : "";
  return `<w:p><w:r>${rpr}<w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
}

export function toDocx(transcript: Transcript, title = "Расшифровка iZothop Voice Studio"): Uint8Array {
  const turns = groupSpeakerTurns(transcript.words);
  const body: string[] = [wp(title, true)];
  if (turns.some((t) => t.speaker !== undefined)) {
    for (const turn of turns) {
      const label = turn.speaker !== undefined ? speakerLabel(turn.speaker, transcript.speakers) : "";
      const head = label ? `${label} (${formatRange(turn.words)})` : formatRange(turn.words);
      body.push(wp(head, true));
      body.push(wp(turn.words.map((w) => w.text).join(" ")));
    }
  } else if (transcript.words.length) {
    body.push(wp(toPlainText(transcript)));
  } else {
    body.push(wp(transcript.text || "Речь не распознана"));
  }

  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${body.join("\n    ")}
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>
  </w:body>
</w:document>`;

  const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;

  const enc = new TextEncoder();
  return buildZip([
    { name: "[Content_Types].xml", data: enc.encode(types) },
    { name: "_rels/.rels", data: enc.encode(rels) },
    { name: "word/_rels/document.xml.rels", data: enc.encode(docRels) },
    { name: "word/document.xml", data: enc.encode(document) },
  ]);
}

export function toDocxBlob(transcript: Transcript, title?: string): Blob {
  return new Blob([toDocx(transcript, title) as BlobPart], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
}

function formatRange(words: TranscriptWord[]): string {
  if (!words.length) return "";
  const a = words[0]!.start;
  const b = words[words.length - 1]!.end;
  return `${fmt(a)}–${fmt(b)}`;
}

function fmt(t: number): string {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${pad(sec)}`;
}

export { toSrt, toPlainText };
