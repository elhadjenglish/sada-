// Shown after Sada was closed by a crash: the app recorded what happened (stack trace / Android's crash report and
// the last steps before it). The learner copies it into the chat so the cause can be fixed from real evidence.
import React, { useState } from 'react';

const N = typeof window !== 'undefined' ? window.SadaNative : null;

export function readCrashReport() {
  if (!N || typeof N.crashReport !== 'function') return null;
  try {
    const r = JSON.parse(N.crashReport() || '{}');
    return r && (r.javaCrash || r.rendererGone || (Array.isArray(r.exits) && r.exits.length)) ? r : null;
  } catch { return null; }
}

/** Step marker from the page, stored with the crash evidence (no-op in a browser or an older app). */
export function crashStep(text) { try { N?.crashStep?.(String(text)); } catch {} }

export default function CrashReportCard() {
  const [report, setReport] = useState(readCrashReport);
  const [copied, setCopied] = useState(false);
  if (!report) return null;
  const text = JSON.stringify({ app: 'Sada crash report', ...report }, null, 1);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); }
    catch {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); setCopied(true); } catch {} ta.remove();
    }
  };
  const dismiss = () => { try { N.crashReportClear(); } catch {} setReport(null); };
  const first = report.exits?.[0];
  return (
    <section className="spack crashcard" role="alert">
      <b>Sada closed unexpectedly last time</b>
      <p>{first ? `Android recorded: ${first.reason}${first.description ? ` (${first.description})` : ''}.` : report.rendererGone ? 'The page renderer stopped.' : 'A crash report was saved.'} Copy the report and paste it into the chat with Claude so the cause can be fixed.</p>
      <div className="spack-row">
        <button className="btn primary" onClick={copy}>{copied ? 'Copied' : 'Copy crash report'}</button>
        <button className="btn ghost" onClick={dismiss}>Dismiss</button>
      </div>
    </section>
  );
}
