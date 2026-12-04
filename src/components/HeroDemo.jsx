import { useEffect, useRef, useState } from "react";
import { nativeAvailable, nativeSpeak } from "../lib/native.js";

/**
 * HeroDemo — a looping, self-playing explanation of how Sada works.
 * Drop it where the static rings + "helpful" chip are on the welcome screen.
 *
 * Pure React + SVG + CSS (no libraries). Tap the dots to jump between steps.
 * Sound is off by default; the speaker button turns it on (Web Audio + the device's speech voice).
 * Plays 2 loops then stops on the last frame with a Replay button; pauses when off screen
 * or when the app is in the background (saves battery). Respects prefers-reduced-motion. Forced to LTR so it never flips on Arabic phones.
 *
 * Steps: 1 close-up: the phone in his pocket plays a podcast
 *        2 pull back: earbuds in, Volume Up pressed twice through the pocket, he asks
 *        3 zoom into the pocket, the phone answers, pull back to the earbuds
 *        4 he says "continue", the podcast resumes, camera returns to the pocket (loops to 1)
 */

const STEPS = [
  { label: "Listen to real English", ms: 4200 },
  { label: "Press Volume ↑ twice, then ask", ms: 6400 },
  { label: "Sada answers from your pocket", ms: 6000 },
  { label: "Say “continue” to keep listening", ms: 4400 },
];

const SKIN = "#F2C6A2";
const SKIN_SH = "#DCA27C";
const HAIR = "#2B2340";
const SHIRT_SH = "#4631A3";
const JEANS = "#3F3B70";
const JEANS_SH = "#33305D";
const SEAM = "#6F69A6";
const PURPLE = "#5A3FBF";
const INK = "#1F1A3D";

const Wave = ({ n = 18, small = false }) => (
  <div className={"hd-wave" + (small ? " small" : "")}>
    {Array.from({ length: n }, (_, i) => (
      <b key={i} style={{ "--i": i }} />
    ))}
  </div>
);

/* ---------- optional sound (off until the person taps the speaker) ---------- */
let actx = null;
function audio() {
  if (!actx && typeof window !== "undefined") {
    const C = window.AudioContext || window.webkitAudioContext;
    if (C) actx = new C();
  }
  return actx;
}
function tone(freq, dur = 0.14, type = "sine", vol = 0.15) {
  const c = audio();
  if (!c) return;
  const t = c.currentTime;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}
const click = () => { tone(1400, 0.03, "square", 0.05); tone(600, 0.06, "sine", 0.12); };
function speak(text, { voice = 0, rate = 0.95, pitch = 1 } = {}) {
  if (nativeAvailable) { nativeSpeak(text); return; }
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-US";
  u.rate = rate;
  u.pitch = pitch;
  const en = window.speechSynthesis.getVoices().filter((v) => v.lang && v.lang.startsWith("en"));
  if (en.length) u.voice = en[Math.min(voice, en.length - 1)];
  window.speechSynthesis.speak(u);
}
function playStep(step, timers, live) {
  const at = (s, fn) => timers.push(setTimeout(() => { if (!live || live.current) fn(); }, s * 1000));
  if (step === 0) {
    at(0.35, () => speak("That was really helpful, thank you.", { voice: 0, rate: 0.9 }));
    at(2.3, () => tone(880, 0.15));
  } else if (step === 1) {
    at(1.16, click);
    at(1.48, click);
    at(2.5, () => { tone(660, 0.12); setTimeout(() => tone(990, 0.2), 110); });
    at(3.0, () => speak("What does helpful mean?", { voice: 0, rate: 1, pitch: 1.1 }));
  } else if (step === 2) {
    at(1.1, () => speak("Helpful means giving help, or being useful.", { voice: 1, rate: 0.95 }));
  } else {
    at(0.45, () => speak("Continue.", { voice: 0, rate: 1, pitch: 1.1 }));
    at(1.6, () => { tone(990, 0.1); setTimeout(() => tone(660, 0.14), 100); });
  }
}

const SpeakerIcon = ({ on }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M11 5L6 9H3v6h3l5 4z" fill="currentColor" />
    {on ? (
      <>
        <path d="M15.5 8.5a5 5 0 0 1 0 7" />
        <path d="M18.5 5.5a9 9 0 0 1 0 13" />
      </>
    ) : (
      <path d="M16 9l5 6M21 9l-5 6" />
    )}
  </svg>
);

/* One person, one phone, all four steps.
   "listen": extreme close-up of the phone in his pocket, podcast playing on its screen.
   "press":  pull back to the whole person; Volume Up pressed twice through the pocket; he asks.
   "answer": zoom into the pocket, the phone answers; pull back to the earbuds.
   "resume": he says "continue", the podcast comes back, camera returns to the pocket. */
function Person({ mode }) {
  const listen = mode === "listen";
  const press = mode === "press";
  const answer = mode === "answer";
  const resume = mode === "resume";
  const r = resume ? " c" : "";
  const fm = press ? " p" : answer ? " a" : resume ? " c" : ""; // which face timeline to play
  const fx = press ? " flash" : answer ? " glow" : "";
  return (
    <svg className="hd-hand" viewBox="-20 -11 340 272" aria-hidden="true">
      {/* quiet street behind him: learning on the go */}
      <g className="hd-bg" aria-hidden="true">
        <g className="hd-cloud">
          <ellipse cx="18" cy="22" rx="20" ry="7" fill="#E9E5F6" />
          <ellipse cx="30" cy="17" rx="12" ry="8" fill="#E9E5F6" />
        </g>
        <g className="hd-cloud c2">
          <ellipse cx="262" cy="74" rx="22" ry="7" fill="#E9E5F6" />
          <ellipse cx="250" cy="68" rx="12" ry="8" fill="#E9E5F6" />
        </g>
        <rect x="-20" y="150" width="46" height="120" rx="3" fill="#E6E2F3" />
        <rect x="58" y="128" width="40" height="140" rx="3" fill="#E6E2F3" />
        <rect x="196" y="140" width="44" height="130" rx="3" fill="#E6E2F3" />
        <rect x="272" y="118" width="50" height="150" rx="3" fill="#E6E2F3" />
        <rect x="14" y="108" width="54" height="160" rx="4" fill="#DEDAF0" />
        <rect x="232" y="96" width="52" height="172" rx="4" fill="#DEDAF0" />
        {[0, 1, 2, 3].map((row) =>
          [0, 1, 2].map((col) => (
            <g key={row + "-" + col}>
              <rect x={22 + col * 15} y={118 + row * 22} width="8" height="11" rx="1.5" fill="#EEEBF8" />
              <rect x={240 + col * 15} y={106 + row * 22} width="8" height="11" rx="1.5" fill="#EEEBF8" />
            </g>
          ))
        )}
        {/* bus stop */}
        <rect x="44" y="70" width="3.5" height="200" rx="1.5" fill="#CFC8E8" />
        <circle cx="45.75" cy="68" r="12" fill="#CFC8E8" />
        <rect x="38.5" y="62" width="14.5" height="10" rx="2.5" fill="#F4F2F9" />
        <circle cx="41.5" cy="73.5" r="1.6" fill="#F4F2F9" />
        <circle cx="50" cy="73.5" r="1.6" fill="#F4F2F9" />
        <path d="M-20 232H320" stroke="#DEDAF0" strokeWidth="2" />
      </g>

      {/* jeans: two legs, fly, side seams */}
      <path d="M107 156H193L197 205L191 280H157L151 214H149L143 280H109L103 205Z" fill={JEANS} />
      <path d="M151 214L157 280H163L155 214Z" fill={JEANS_SH} />
      <path d="M150 168V204Q150 212 156 214" fill="none" stroke={JEANS_SH} strokeWidth="1.6" strokeLinecap="round" />
      <path d="M106 212L111 280M194 212L189 280" stroke={SEAM} strokeWidth="1" strokeDasharray="2.5 2.5" />

      <g className="hd-breath">
      {/* left arm, behind the shirt so the shoulder stays attached */}
      <path d="M90 123Q86 150 90 172L92 182H104L103 172Q104 150 105 125Z" fill={SKIN} />
      <path d="M89 124Q97 131 105 127L105 133Q97 136 89 131Z" fill={SKIN_SH} />
      {/* hand: fingers, palm, thumb */}
      <rect x="90.4" y="189" width="3.5" height="8" rx="1.75" fill={SKIN} stroke={SKIN_SH} strokeWidth=".6" />
      <rect x="94.0" y="189" width="3.5" height="10" rx="1.75" fill={SKIN} stroke={SKIN_SH} strokeWidth=".6" />
      <rect x="97.6" y="189" width="3.5" height="11" rx="1.75" fill={SKIN} stroke={SKIN_SH} strokeWidth=".6" />
      <rect x="101.2" y="189" width="3.5" height="10" rx="1.75" fill={SKIN} stroke={SKIN_SH} strokeWidth=".6" />
      <path d="M91.5 178L103.5 178Q105 186 104.6 191L90.4 191Q90 186 91.5 178Z" fill={SKIN} />
      <path d="M104.3 184L105.6 191.5" stroke={SKIN_SH} strokeWidth="4.6" strokeLinecap="round" /><path d="M104.3 184L105.6 191.5" stroke={SKIN} strokeWidth="3.4" strokeLinecap="round" />
      <path d="M114 84Q91 89 88 112L86 125Q96 130 106 127L112 100Z" fill={PURPLE} />
      <path d="M86 125Q96 130 106 127" fill="none" stroke={SHIRT_SH} strokeWidth="2" strokeLinecap="round" />
      </g>

      {/* right arm, behind the shirt so the shoulder never detaches; pivots at the shoulder */}
      <g className="hd-breath">
        <g className={"hd-armpose " + (press ? "toward" : "away")}>
          <g className={press ? "hd-arm" : undefined}>
            <path d="M196 125Q196 150 197 172L198 186H210L210 172Q213 150 213 123Z" fill={SKIN} />
            <path d="M195 127Q203 131 211 124L212 130Q203 137 195 133Z" fill={SKIN_SH} />
            <path d="M186 84Q209 89 212 112L214 125Q204 130 194 127L188 100Z" fill={PURPLE} />
            <path d="M194 127Q204 130 214 125" fill="none" stroke={SHIRT_SH} strokeWidth="2" strokeLinecap="round" />
          </g>
        </g>
      </g>

      <g className="hd-breath">
        {/* t-shirt: sloped shoulders, curved hem, collar, folds, side shade */}
        <path d="M118 79Q150 71 182 79L198 92Q201 130 196 167Q150 174 104 167Q99 130 102 92Z" fill={PURPLE} />
        <path d="M182 79L198 92Q201 130 196 167Q188 169 181 169Q187 124 182 79Z" fill="#000" opacity=".1" />
        <path d="M126 116Q131 138 125 160M170 124Q167 146 173 164" fill="none" stroke={SHIRT_SH} strokeWidth="1.4" strokeLinecap="round" opacity=".7" />
        <path d="M104 166Q150 173 196 166" fill="none" stroke={SHIRT_SH} strokeWidth="1.6" opacity=".6" />
      </g>

      {/* the phone in the right pocket, screen on, podcast playing */}
      <rect x="172" y="150" width="22" height="52" rx="3.5" fill={INK} />
      <rect x="173.4" y="151.4" width="19.2" height="49" rx="2.4" fill="#FBFAFE" />
      <g className={"hd-scr " + (listen ? "play" : "done")}>
        <circle cx="183" cy="153" r=".5" fill={INK} />
        <rect x="175" y="154.6" width="5" height="5" rx="1.1" fill={PURPLE} />
        <rect x="176.2" y="156.1" width=".6" height="2" rx=".3" fill="#fff" />
        <rect x="177.2" y="156.4" width=".6" height="1.4" rx=".3" fill="#fff" />
        <rect x="178.2" y="156.1" width=".6" height="2" rx=".3" fill="#fff" />
        <text x="181.3" y="156.7" fontSize="1.5" fontWeight="700" fill={INK}>Everyday</text>
        <text x="181.3" y="158.6" fontSize="1.5" fontWeight="700" fill={INK}>English</text>
        <rect className="hd-hl" x="177.4" y="167.1" width="11.2" height="2.9" rx=".8" fill="#FFD166" />
        <text x="183" y="165.6" textAnchor="middle" fontSize="2.1" fontWeight="700">
          <tspan className="hd-sw" style={{ "--i": 0 }}>That </tspan>
          <tspan className="hd-sw" style={{ "--i": 1 }}>was </tspan>
          <tspan className="hd-sw" style={{ "--i": 2 }}>really</tspan>
        </text>
        <text x="183" y="169.2" textAnchor="middle" fontSize="2.1" fontWeight="700">
          <tspan className="hd-sw key" style={{ "--i": 3 }}>helpful,</tspan>
        </text>
        <text x="183" y="172.8" textAnchor="middle" fontSize="2.1" fontWeight="700">
          <tspan className="hd-sw" style={{ "--i": 4 }}>thank </tspan>
          <tspan className="hd-sw" style={{ "--i": 5 }}>you.</tspan>
        </text>
        <rect x="175.5" y="176.2" width="15" height=".7" rx=".35" fill="#E6E1F5" />
        <rect className="hd-pg" x="175.5" y="176.2" width="15" height=".7" rx=".35" fill={PURPLE} />
        <text x="178.2" y="182.9" textAnchor="middle" fontSize="1.3" fontWeight="700" fill="#6B6690">−15</text>
        <circle cx="183" cy="182.4" r="2.1" fill={PURPLE} />
        <rect x="182.1" y="181.4" width=".55" height="2" fill="#fff" />
        <rect x="183.35" y="181.4" width=".55" height="2" fill="#fff" />
        <text x="187.8" y="182.9" textAnchor="middle" fontSize="1.3" fontWeight="700" fill="#6B6690">+15</text>
      </g>
      <rect className={"hd-scrfx" + fx} x="173.4" y="151.4" width="19.2" height="49" rx="2.4" fill={PURPLE} />
      {/* pocket front covers the bottom of the phone */}
      <path d="M162 184Q178 194 197 192L196 205L193.5 232H162Z" fill={JEANS} />
      <path d="M162 184Q178 194 197 192" fill="none" stroke={SEAM} strokeWidth="2" strokeLinecap="round" />
      <path d="M165 188.5Q179 197.5 196.5 196" fill="none" stroke={SEAM} strokeWidth="1" strokeDasharray="2 2" />
      <path d="M138 184Q122 194 103.5 192" fill="none" stroke={SEAM} strokeWidth="2" strokeLinecap="round" />
      <path d="M135 188.5Q121 197.5 104 196" fill="none" stroke={SEAM} strokeWidth="1" strokeDasharray="2 2" />

      {/* right hand, in front of the pocket (same pose and motion as the arm) */}
      <g className="hd-breath">
        <g className={"hd-armpose " + (press ? "toward" : "away")}>
          <g className={press ? "hd-arm" : undefined}>
              {/* hand: fingers, palm, thumb */}
              <rect x="197.2" y="192" width="3.5" height="10" rx="1.75" fill={SKIN} stroke={SKIN_SH} strokeWidth=".6" />
              <rect x="200.8" y="192" width="3.5" height="11" rx="1.75" fill={SKIN} stroke={SKIN_SH} strokeWidth=".6" />
              <rect x="204.4" y="192" width="3.5" height="10" rx="1.75" fill={SKIN} stroke={SKIN_SH} strokeWidth=".6" />
              <rect x="208.0" y="192" width="3.5" height="8" rx="1.75" fill={SKIN} stroke={SKIN_SH} strokeWidth=".6" />
              <path d="M197.5 181L210.5 181Q212.5 188 212 194L196.6 194Q196 188 197.5 181Z" fill={SKIN} />
              <path d="M197.3 187L196 194.5" stroke={SKIN_SH} strokeWidth="4.6" strokeLinecap="round" /><path d="M197.3 187L196 194.5" stroke={SKIN} strokeWidth="3.4" strokeLinecap="round" />
          </g>
        </g>
      </g>

      <g className="hd-breath">
      {/* neck, collar */}
      <path d="M141 62V80Q150 87 159 80V62Z" fill={SKIN} />
      <path d="M141 64Q150 74 159 64V71Q150 79 141 71Z" fill={SKIN_SH} />
      <path d="M137 77Q150 90 163 77" fill="none" stroke={SHIRT_SH} strokeWidth="3.2" strokeLinecap="round" />

      <g className={press ? "hd-tilt" : resume ? "hd-tilt c" : undefined}>
      {/* head: ears, face, hair, features */}
      <ellipse cx="125" cy="50" rx="4.5" ry="6.5" fill={SKIN} />
      <ellipse cx="175" cy="50" rx="4.5" ry="6.5" fill={SKIN} />
      <path d="M127 42Q127 21 150 20Q173 21 173 42V52Q172 71 150 75Q128 71 127 52Z" fill={SKIN} />
      <path d="M125 45Q121 21 140 15Q157 9 171 17Q181 25 176 45Q173 34 165 30Q157 36 142 33Q131 33 128 41Z" fill={HAIR} />
      <path d="M141 19Q152 15 163 20" fill="none" stroke="#4A3F66" strokeWidth="2" strokeLinecap="round" />
      <path d="M127 41Q129 46 128 52M173 41Q171 46 172 52" stroke={HAIR} strokeWidth="2.2" strokeLinecap="round" />
      <path className={"hd-brow l" + fm} d="M136.5 40.5Q141 38.5 145.5 40.5" fill="none" stroke={HAIR} strokeWidth="1.7" strokeLinecap="round" />
      <path className={"hd-brow r" + fm} d="M154.5 40.5Q159 38.5 163.5 40.5" fill="none" stroke={HAIR} strokeWidth="1.7" strokeLinecap="round" />
      <g className={"hd-eyes" + fm}><g className="hd-eye"><ellipse cx="141" cy="47" rx="1.9" ry="2.3" fill={INK} /><circle cx="141.7" cy="46.1" r=".6" fill="#fff" /></g>
      <g className="hd-eye"><ellipse cx="159" cy="47" rx="1.9" ry="2.3" fill={INK} /><circle cx="159.7" cy="46.1" r=".6" fill="#fff" /></g></g>
      {/* happy, squinting eyes */}
      <path className={"hd-heyes" + fm} d="M138.8 47.8Q141 44.8 143.2 47.8M156.8 47.8Q159 44.8 161.2 47.8" fill="none" stroke={INK} strokeWidth="1.8" strokeLinecap="round" />
      <path d="M150.5 48Q148 55 151.5 56" fill="none" stroke={SKIN_SH} strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="135.5" cy="57" r="3.6" fill="#F08F86" opacity=".3" />
      <circle cx="164.5" cy="57" r="3.6" fill="#F08F86" opacity=".3" />
      <path className={"hd-smile" + fm} d="M144 61Q150 65.5 156 61" fill="none" stroke={INK} strokeWidth="2" strokeLinecap="round" />
      {/* puzzled mouth */}
      <path className={"hd-puz" + fm} d="M145 62.5Q147.5 60.8 150 62.5Q152.5 64.2 155 62.5" fill="none" stroke={INK} strokeWidth="1.8" strokeLinecap="round" />
      {/* big "got it" grin */}
      <g className={"hd-grin" + fm}>
        <path d="M142.5 60Q150 69 157.5 60Z" fill="#7A2E3A" stroke={INK} strokeWidth="1.4" strokeLinejoin="round" />
        <path d="M144 60.6H156Q155.5 62.4 150 62.6Q144.5 62.4 144 60.6Z" fill="#fff" />
      </g>
      {(press || resume) && (
        <ellipse className={"hd-talk" + r} cx="150" cy="62.5" rx="4.2" ry="3.4" fill="#7A2E3A" stroke={INK} strokeWidth="1.5" />
      )}

      {press && (
        <text className="hd-qm" x="106" y="26" fontSize="16" fontWeight="800" fill={PURPLE}>?</text>
      )}
      {/* earbuds and what they play */}
      <rect className={"hd-bud" + (answer ? " on" : listen ? " still" : resume ? " off" : "")} x="120.7" y="53" width="2.6" height="8" rx="1.3" />
      <circle className={"hd-bud" + (answer ? " on" : listen ? " still" : resume ? " off" : "")} cx="122" cy="51" r="5" />
      <rect className={"hd-bud" + (answer ? " on" : listen ? " still" : resume ? " off" : "")} x="176.7" y="53" width="2.6" height="8" rx="1.3" />
      <circle className={"hd-bud" + (answer ? " on" : listen ? " still" : resume ? " off" : "")} cx="178" cy="51" r="5" />
      <g className={answer ? "hd-ew" : "hd-sound" + (listen ? " still" : resume ? " back" : "")}>
        <path className="hd-arc" d="M110 43a10 10 0 0 0 0 16" />
        <path className="hd-arc a2" d="M103 38a17 17 0 0 0 0 26" />
        <path className="hd-arc" d="M190 43a10 10 0 0 1 0 16" />
        <path className="hd-arc a2" d="M197 38a17 17 0 0 1 0 26" />
      </g>
      {press && (
        <>
          <circle className="hd-mr" cx="178" cy="51" r="6" />
          <circle className="hd-mr d2" cx="178" cy="51" r="6" />
        </>
      )}
      </g>
      </g>

      {/* the answer coming out of the phone */}
      {answer && (
        <g>
          <path className="hd-pw" d="M175 147a8 8 0 0 1 16 0" />
          <path className="hd-pw w2" d="M169 145a14 14 0 0 1 28 0" />
          <path className="hd-pw w3" d="M163 143a20 20 0 0 1 40 0" />
        </g>
      )}

      {press && (
        <>
          <circle className="hd-pr" cx="193" cy="196" r="6" />
          <circle className="hd-pr r2" cx="193" cy="196" r="6" />
          <g className="hd-callout">
            <g className="hd-b1">
              <circle cx="235" cy="196" r="14" fill={PURPLE} />
              <text x="235" y="201.5" textAnchor="middle" fontSize="15" fontWeight="800" fill="#fff">1</text>
            </g>
            <g className="hd-b2">
              <circle cx="235" cy="196" r="14" fill={PURPLE} />
              <text x="235" y="201.5" textAnchor="middle" fontSize="15" fontWeight="800" fill="#fff">2</text>
            </g>
            <text className="hd-vlabel" x="254" y="201" fontSize="12" fontWeight="700" fill={PURPLE}>Volume ▲</text>
          </g>
          <g className="hd-ask">
            <path d="M206 48L188 62L224 50Z" fill="#FFD166" />
            <rect x="184" y="6" width="124" height="46" rx="14" fill="#FFD166" />
            <text x="246" y="25" textAnchor="middle" fontSize="12" fontWeight="700" fill="#3A2A00">What does</text>
            <text x="246" y="43" textAnchor="middle" fontSize="12" fontWeight="700" fill="#3A2A00">“helpful” mean?</text>
          </g>
        </>
      )}

      {/* he says "continue" */}
      {resume && (
        <g className="hd-cont">
          <path d="M206 44L188 60L224 46Z" fill="#FFD166" />
          <rect x="196" y="10" width="100" height="38" rx="14" fill="#FFD166" />
          <text x="246" y="34" textAnchor="middle" fontSize="13" fontWeight="700" fill="#3A2A00">“Continue”</text>
        </g>
      )}
    </svg>
  );
}

/* Step 1: very close on the phone in the pocket, podcast playing. */
function Listen() {
  return (
    <div className="hd-scene seamless">
      <div className="hd-zoomwrap close">
        <Person mode="listen" />
      </div>
    </div>
  );
}

/* Step 2: same shot, pull back to the whole person, then the double press. */
function Press() {
  return (
    <div className="hd-scene seamless">
      <div className="hd-zoomwrap out">
        <Person mode="press" />
      </div>
    </div>
  );
}

/* Step 3: zoom into the pocket, the phone answers; then pull back to the earbuds. */
function Explain() {
  return (
    <div className="hd-scene">
      <div className="hd-zoomwrap inout">
        <Person mode="answer" />
      </div>
      <div className="hd-acard">
        <div className="hd-sada">
          <span className="hd-av">S</span>
          <b className="hd-aname">Sada</b>
          <Wave n={10} small />
        </div>
        <p className="hd-def">Helpful means giving help, or being useful.</p>
        <p className="hd-ex">“Thanks, that was really helpful.”</p>
      </div>
    </div>
  );
}

/* Step 4: he says "continue", the podcast resumes, and the camera goes back
   into the pocket, landing on the exact shot step 1 starts with (seamless loop). */
function Resume() {
  return (
    <div className="hd-scene seamless">
      <div className="hd-zoomwrap back">
        <Person mode="resume" />
      </div>
    </div>
  );
}

const SCENES = [Listen, Press, Explain, Resume];



// How many full loops to play before stopping on the last frame (a Replay button appears).
const MAX_LOOPS = 2;

export default function HeroDemo({ loops = MAX_LOOPS }) {
  const rootRef = useRef(null);
  const [step, setStep] = useState(0);
  const [run, setRun] = useState(0);
  const [epoch, setEpoch] = useState(0);
  const [sound, setSound] = useState(false);
  const [onScreen, setOnScreen] = useState(true);
  const [pageVisible, setPageVisible] = useState(true);
  const [ended, setEnded] = useState(false);

  const epochRef = useRef(0);
  const leftRef = useRef(STEPS[0].ms);
  const loopRef = useRef(0);
  const activeRef = useRef(true);

  // Plays only while on screen, while the app is in front, and until the loops are done.
  const active = onScreen && pageVisible && !ended;
  activeRef.current = active;

  const go = (i, restart = false) => {
    epochRef.current += 1;
    leftRef.current = STEPS[i].ms;
    setStep(i);
    setEpoch(epochRef.current);
    if (restart) setRun((r) => r + 1);
  };

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const onVis = () => setPageVisible(!document.hidden);
    onVis();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  // Step timer that pauses and resumes where it left off.
  useEffect(() => {
    if (!active) return;
    const mine = epoch;
    const start = Date.now();
    const t = setTimeout(() => {
      if (step === SCENES.length - 1) {
        loopRef.current += 1;
        if (loopRef.current >= loops) {
          setEnded(true);
          return;
        }
      }
      go((step + 1) % SCENES.length);
    }, leftRef.current);
    return () => {
      clearTimeout(t);
      if (epochRef.current === mine) leftRef.current = Math.max(0, leftRef.current - (Date.now() - start));
    };
  }, [epoch, active]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!sound) return;
    const timers = [];
    playStep(step, timers, activeRef);
    return () => {
      timers.forEach(clearTimeout);
      if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, [epoch, sound]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!active && typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  }, [active]);

  const restartLoops = () => {
    loopRef.current = 0;
    setEnded(false);
  };

  const toggleSound = () => {
    if (!sound) {
      const c = audio();
      if (c && c.state === "suspended") c.resume();
      if (ended) restartLoops();
      go(step, true); // replay the current step from the start, with sound
    }
    setSound((on) => !on);
  };

  const replay = () => {
    restartLoops();
    go(0, true);
  };

  const Scene = SCENES[step];

  return (
    <div
      ref={rootRef}
      className={"hd" + (active ? "" : " paused")}
      dir="ltr"
      style={{ "--dur": STEPS[step].ms + "ms" }}
      role="group"
      aria-label="How Sada works: listen to a podcast, with the phone in a pocket press Volume Up twice and ask about a word, Sada answers, and saying continue resumes the podcast."
    >
      <style>{CSS}</style>

      <div className="hd-stage">
        <Scene key={step + "-" + run} />
      </div>
      <button
        className="hd-snd"
        type="button"
        onClick={toggleSound}
        aria-pressed={sound}
        aria-label={sound ? "Turn sound off" : "Turn sound on"}
      >
        <SpeakerIcon on={sound} />
      </button>
      {ended && (
        <button className="hd-replay" type="button" onClick={replay}>
          ↻ Replay
        </button>
      )}

      <div className="hd-foot">
        <div className="hd-caption" key={"c" + step + "-" + run}>
          <b>{step + 1}</b>
          {STEPS[step].label}
        </div>
        <div className="hd-dots" key={"d" + run}>
          {STEPS.map((st, i) => (
            <button
              key={st.label}
              type="button"
              className={i === step ? "on" : ""}
              onClick={() => {
                if (ended) restartLoops();
                go(i, i === step);
              }}
              aria-label={`Step ${i + 1}: ${st.label}`}
            >
              <i />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const CSS = `
.hd{--ink:#1F1A3D;--muted:#6B6690;--purple:#5A3FBF;--yellow:#FFD166;--ybrown:#3A2A00;
  --ring1:#C9C0E8;--ring2:#9D8FD8;--dim:#B3AED0;
  width:100%;font-family:inherit;color:var(--ink);user-select:none;-webkit-tap-highlight-color:transparent}
.hd *{box-sizing:border-box}
.hd p{margin:0}

.hd{position:relative}
.hd-stage{position:relative;height:272px;display:grid;place-items:center;overflow:hidden;
  -webkit-mask-image:linear-gradient(to bottom,#000 84%,transparent);mask-image:linear-gradient(to bottom,#000 84%,transparent)}

.hd-scene{position:relative;width:100%;display:flex;flex-direction:column;align-items:center;gap:12px;
  animation:hd-in .45s ease both}
@keyframes hd-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes hd-fade{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@keyframes hd-pop{0%{transform:scale(.8);opacity:0}60%{transform:scale(1.08);opacity:1}100%{transform:scale(1)}}
@keyframes hd-fadein{from{opacity:0}to{opacity:1}}
@keyframes hd-fadeout{from{opacity:1}to{opacity:0}}

.hd-card{width:min(300px,90%);background:#fff;border:1px solid #ECE8F7;border-radius:20px;
  padding:14px 16px;box-shadow:0 10px 28px rgba(90,63,191,.14);display:flex;flex-direction:column;gap:10px}


.hd-wave{flex:1;display:flex;align-items:center;justify-content:space-between;height:26px}
.hd-wave b{width:4px;height:100%;border-radius:3px;background:var(--ring2);
  animation:hd-bar 1s ease-in-out infinite;animation-delay:calc(var(--i) * -.12s)}
.hd-wave.small{height:20px}
.hd-wave.small b{background:var(--purple)}
@keyframes hd-bar{0%,100%{transform:scaleY(.25)}50%{transform:scaleY(1)}}


/* paused off screen, in the background, or after the last loop */
.hd.paused *,.hd.paused *::before,.hd.paused *::after{animation-play-state:paused!important}
.hd-replay{all:unset;position:absolute;top:226px;left:50%;transform:translateX(-50%);z-index:3;background:#fff;
  color:var(--purple);border:1px solid #DDD6F2;border-radius:999px;padding:8px 18px;font-size:14px;font-weight:700;
  cursor:pointer;box-shadow:0 4px 12px rgba(90,63,191,.14)}
.hd-replay:focus-visible{outline:2px solid var(--purple);outline-offset:2px}

/* sound toggle */
.hd-snd{all:unset;position:absolute;top:224px;right:6px;z-index:2;width:36px;height:36px;border-radius:50%;
  background:#fff;border:1px solid #DDD6F2;color:var(--purple);display:grid;place-items:center;cursor:pointer;
  box-shadow:0 4px 12px rgba(90,63,191,.12)}
.hd-snd[aria-pressed="true"]{background:var(--purple);color:#fff;border-color:var(--purple)}
.hd-snd:focus-visible{outline:2px solid var(--purple);outline-offset:2px}

/* pocket + earbuds scene */
.hd-hand{width:100%;max-width:340px;height:272px;overflow:hidden;display:block}
.hd-hand *{transform-box:fill-box}
.hd-bud{fill:#fff;stroke:var(--ink);stroke-width:1.5;animation:hd-budon .3s ease 2.5s both}
@keyframes hd-budon{to{fill:var(--purple);stroke:var(--purple)}}
.hd-arc{fill:none;stroke:var(--ring2);stroke-width:2.5;stroke-linecap:round;animation:hd-arc 1.2s ease-in-out infinite}
.hd-arc.a2{animation-delay:.3s}
@keyframes hd-arc{0%,100%{opacity:.25}50%{opacity:1}}
.hd-sound{animation:hd-fadeout .3s ease 2.4s both}
.hd-arm{animation:hd-press .8s ease 1s both}
@keyframes hd-press{0%{transform:translateX(0)}20%{transform:translateX(-5px)}40%{transform:translateX(0)}
  60%{transform:translateX(-5px)}80%,100%{transform:translateX(0)}}
.hd-pr{fill:none;stroke:var(--purple);stroke-width:2;opacity:0;transform-origin:center;
  animation:hd-pr .5s ease-out 1.1s forwards}
.hd-pr.r2{animation-delay:1.42s}
@keyframes hd-pr{0%{opacity:.9;transform:scale(.5)}100%{opacity:0;transform:scale(4)}}
.hd-mr{fill:none;stroke:var(--purple);stroke-width:2;opacity:0;transform-origin:center;
  animation:hd-mr 1.4s ease-out 3s infinite}
.hd-mr.d2{animation-delay:3.7s}
@keyframes hd-mr{0%{opacity:.7;transform:scale(1)}100%{opacity:0;transform:scale(2.2)}}
.hd-callout{animation:hd-fadeout .3s ease 2.4s both}
.hd-b1,.hd-b2{transform-origin:center;animation:hd-bpop .35s cubic-bezier(.3,1.5,.5,1) 1.15s both}
.hd-b2{animation-delay:1.45s}
@keyframes hd-bpop{0%{opacity:0;transform:scale(.5)}100%{opacity:1;transform:scale(1)}}
.hd-vlabel{animation:hd-fadein .3s ease 1.1s both}
.hd-talk{opacity:0;transform-origin:center;
  animation:hd-talkvis 1.9s linear 3s forwards,hd-jaw .2s ease-in-out 3s 9 alternate}
@keyframes hd-talkvis{0%,99%{opacity:1}100%{opacity:0}}
@keyframes hd-jaw{from{transform:scaleY(.2)}to{transform:scaleY(1)}}
.hd-ask{transform-origin:left bottom;animation:hd-pop .5s cubic-bezier(.3,1.5,.5,1) 3s both}

/* the phone screen inside the pocket */
.hd-sw{fill:var(--ink)}
.hd-sw.key{fill:var(--ybrown)}
.hd-scr.play .hd-sw{fill:var(--dim);animation:hd-swsay .35s ease both;animation-delay:calc(var(--i) * .4s + .35s)}
.hd-scr.play .hd-sw.key{animation-name:hd-swkey}
@keyframes hd-swsay{to{fill:#1F1A3D}}
@keyframes hd-swkey{to{fill:#3A2A00}}
.hd-scr.play .hd-hl{animation:hd-fadein .5s ease 2.3s both}
.hd-pg{transform-origin:left center;transform:scaleX(.52)}
.hd-scr.play .hd-pg{animation:hd-pg 4.2s linear both}
@keyframes hd-pg{from{transform:scaleX(.3)}to{transform:scaleX(.52)}}
.hd-scrfx{opacity:0;pointer-events:none}
.hd-scrfx.flash{animation:hd-fx1 .7s ease 1.6s both}
@keyframes hd-fx1{0%,100%{opacity:0}40%{opacity:.75}}
.hd-scrfx.glow{animation:hd-fx2 .7s ease-in-out .9s infinite alternate}
@keyframes hd-fx2{from{opacity:0}to{opacity:.7}}
.hd-bud.still,.hd-sound.still{animation:none}

/* camera: one continuous shot */
.hd-scene.seamless{animation:none}
.hd-zoomwrap{width:100%;max-width:340px;height:272px}
.hd-zoomwrap.close,.hd-zoomwrap.out,.hd-zoomwrap.back{transform-origin:61.86% 70.48%}
.hd-zoomwrap.close{transform:scale(5.5)}
.hd-zoomwrap.out{animation:hd-zoomout1 1s cubic-bezier(.5,0,.2,1) both}
@keyframes hd-zoomout1{from{transform:scale(5.5)}to{transform:scale(1)}}
.hd-zoomwrap.inout{transform-origin:66.6% 62.1%;
  animation:hd-zoom .9s cubic-bezier(.4,0,.2,1) .15s both,hd-zoomout .8s cubic-bezier(.4,0,.2,1) 4.3s forwards}
@keyframes hd-zoom{from{transform:scale(1)}to{transform:scale(2.4)}}
@keyframes hd-zoomout{from{transform:scale(2.4)}to{transform:scale(1)}}

/* right arm: away from the phone except while pressing */
.hd-hand .hd-armpose{transform-box:view-box;transform-origin:199px 95px}
/* facial expressions: puzzled -> asking -> "got it" -> continue */
.hd-puz,.hd-grin,.hd-heyes{opacity:0}
.hd-smile.p{animation:hd-smileP 6.4s linear both}
.hd-puz.p{animation:hd-puzP 6.4s linear both}
.hd-brow.l.p{animation:hd-blP 6.4s ease-in-out both}
.hd-brow.r.p{animation:hd-brP 6.4s ease-in-out both}
.hd-qm{transform-origin:center;animation:hd-qP 6.4s ease both}
@keyframes hd-smileP{0%,9%{opacity:1}10%,76%{opacity:0}77%,100%{opacity:1}}
@keyframes hd-puzP{0%,9%{opacity:0}10%,46.5%{opacity:1}47%,100%{opacity:0}}
@keyframes hd-blP{0%,9%{transform:none}14%,42%{transform:translateY(.8px) rotate(14deg)}47%,73%{transform:translateY(-2px)}80%,100%{transform:none}}
@keyframes hd-brP{0%,9%{transform:none}14%,42%{transform:translateY(.8px) rotate(-14deg)}47%,73%{transform:translateY(-2px)}80%,100%{transform:none}}
@keyframes hd-qP{0%,12%{opacity:0;transform:translateY(4px) scale(.7)}17%,41%{opacity:1;transform:none}45%,100%{opacity:0;transform:translateY(-3px)}}
.hd-smile.a{animation:hd-offA 6s linear both}
.hd-eyes.a{animation:hd-offA 6s linear both}
.hd-grin.a,.hd-heyes.a{animation:hd-onA 6s linear both}
.hd-brow.a{animation:hd-browA 6s ease-in-out both}
@keyframes hd-offA{0%,76%{opacity:1}78%,100%{opacity:0}}
@keyframes hd-onA{0%,76%{opacity:0}78%,100%{opacity:1}}
@keyframes hd-browA{0%,76%{transform:none}82%,100%{transform:translateY(-2px)}}
.hd-smile.c{animation:hd-smileC 4.4s linear both}
.hd-grin.c,.hd-heyes.c{animation:hd-onC 4.4s linear both}
.hd-eyes.c{animation:hd-offC 4.4s linear both}
.hd-brow.c{animation:hd-browC 4.4s ease-in-out both}
@keyframes hd-smileC{0%,31%{opacity:0}32%,100%{opacity:1}}
@keyframes hd-onC{0%,8%{opacity:1}9%,100%{opacity:0}}
@keyframes hd-offC{0%,8%{opacity:0}9%,100%{opacity:1}}
@keyframes hd-browC{0%,6%{transform:translateY(-2px)}16%,100%{transform:none}}

/* head tilts a little while he speaks */
.hd-hand .hd-tilt{transform-box:view-box;transform-origin:150px 78px;animation:hd-tilt 1.9s ease-in-out 2.8s both}
.hd-hand .hd-tilt.c{animation-delay:.3s;animation-duration:1.3s}
@keyframes hd-tilt{0%,100%{transform:rotate(0)}22%,78%{transform:rotate(-4deg)}}
/* background clouds drift slowly */
.hd-cloud{animation:hd-drift 14s ease-in-out infinite alternate}
.hd-cloud.c2{animation-duration:18s;animation-direction:alternate-reverse}
@keyframes hd-drift{from{transform:translateX(-6px)}to{transform:translateX(8px)}}
/* alive: breathing + blinking */
.hd-breath{animation:hd-breath 3.2s ease-in-out infinite}
@keyframes hd-breath{0%,100%{transform:translateY(0)}50%{transform:translateY(-.9px)}}
.hd-eye{transform-origin:center;animation:hd-blink 3.8s ease-in-out infinite}
@keyframes hd-blink{0%,92%,100%{transform:scaleY(1)}95%{transform:scaleY(.1)}}
.hd-armpose.away{transform:rotate(-20deg)}
.hd-armpose.toward{animation:hd-armin .6s ease .3s both}
@keyframes hd-armin{from{transform:rotate(-20deg)}to{transform:rotate(0)}}

/* step 4: "continue" */
.hd-zoomwrap.back{animation:hd-zoomin1 1.2s cubic-bezier(.5,0,.2,1) 2.6s both}
@keyframes hd-zoomin1{from{transform:scale(1)}to{transform:scale(5.5)}}
.hd-bud.off{animation:hd-budoff .3s ease 1.6s both}
@keyframes hd-budoff{from{fill:#5A3FBF;stroke:#5A3FBF}to{fill:#fff;stroke:#1F1A3D}}
.hd-sound.back{animation:hd-fadein .4s ease 1.6s both}
.hd-talk.c{animation:hd-talkvis 1s linear .4s forwards,hd-jaw .2s ease-in-out .4s 5 alternate}
.hd-cont{transform-origin:left bottom;animation:hd-pop .5s cubic-bezier(.3,1.5,.5,1) .4s both,hd-fadeout .3s ease 2.2s forwards}

/* step 3: zoom into the pocket, the phone answers */
.hd-bud.on{fill:var(--purple);stroke:var(--purple);animation:none}
.hd-pw{fill:none;stroke:var(--yellow);stroke-width:1.8;stroke-linecap:round;opacity:0;
  animation:hd-pw 1.2s ease-out 1s infinite}
.hd-pw.w2{animation-delay:1.2s}
.hd-pw.w3{animation-delay:1.4s}
@keyframes hd-pw{0%{opacity:0}30%{opacity:1}100%{opacity:0}}
.hd-acard{position:absolute;top:4px;left:calc(50% - 20px);width:min(262px,78%);background:#fff;border:1px solid #ECE8F7;
  border-radius:18px;padding:11px 14px;box-shadow:0 10px 24px rgba(31,26,61,.2);display:flex;flex-direction:column;gap:6px;
  animation:hd-cardin .45s ease 1s both,hd-cardout .3s ease 4.1s forwards}
@keyframes hd-cardout{to{opacity:0;transform:translate(-50%,-6px)}}
.hd-acard::after{content:"";position:absolute;bottom:-7px;left:calc(50% + 20px);margin-left:-7px;width:14px;height:14px;background:#fff;
  border-right:1px solid #ECE8F7;border-bottom:1px solid #ECE8F7;transform:rotate(45deg)}
@keyframes hd-cardin{from{opacity:0;transform:translate(-50%,-8px)}to{opacity:1;transform:translate(-50%,0)}}
.hd-aname{font-size:13px;font-weight:700}
.hd-acard .hd-def{font-size:15px;animation-delay:1.3s}
.hd-acard .hd-ex{font-size:13px;animation-delay:1.8s}

.hd-sada{display:flex;align-items:center;gap:10px}
.hd-av{width:26px;height:26px;border-radius:50%;background:var(--purple);color:#fff;font-weight:700;font-size:13px;
  display:grid;place-items:center;flex:none}
.hd-def{font-size:16px;font-weight:600;line-height:1.35;animation:hd-fade .5s ease .5s both}
.hd-ex{font-size:14px;color:var(--muted);line-height:1.35;animation:hd-fade .5s ease 1.2s both}

@keyframes hd-fill{from{transform:scaleX(0)}to{transform:scaleX(1)}}

.hd-foot{display:flex;flex-direction:column;align-items:center;gap:2px;padding-top:2px}
.hd-caption{display:flex;align-items:center;gap:9px;font-size:15px;font-weight:650;animation:hd-fade .4s ease both}
.hd-caption b{width:22px;height:22px;border-radius:50%;background:var(--purple);color:#fff;font-size:12px;
  display:grid;place-items:center;flex:none}
.hd-dots{display:flex}
.hd-dots button{all:unset;cursor:pointer;padding:12px 3px}
.hd-dots button:focus-visible i{outline:2px solid var(--purple);outline-offset:2px}
.hd-dots i{display:block;width:8px;height:8px;border-radius:99px;background:var(--ring1);position:relative;
  overflow:hidden;transition:width .3s}
.hd-dots .on i{width:28px}
.hd-dots .on i::after{content:"";position:absolute;inset:0;background:var(--purple);transform-origin:left;
  animation:hd-fill var(--dur) linear both}

@media (prefers-reduced-motion:reduce){
  .hd *,.hd *::before,.hd *::after{animation-duration:.001ms!important;animation-delay:0s!important;animation-iteration-count:1!important}
}
`;
