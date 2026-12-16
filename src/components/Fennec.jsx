// Sada's runner: a fennec drawn for the app (side view, facing right). Each limb is jointed (thigh + lower leg),
// and a gallop cycle moves them with the body, tail, ears and head; dust puffs and a ground shadow follow the stride.
// mode: 'run' | 'idle' (breathing, tail sway, blinking) | 'frozen' (still) | 'cheer' (a small hop at the finish).
// Animations use transform and opacity only (cheap on phones); "reduce motion" stops them.
import React, { useId } from 'react';

const FUR = '#F2B062', FUR_DARK = '#D98A3F', FUR_FAR = '#C97A35', CREAM = '#FCEAD0', INK = '#2A1A12', PINK = '#F2AFA6', LINE = 'rgba(110,55,20,.35)';

function Leg({ cls, hip, knee, thigh, shin, thighFill, shinFill }) {
  return (
    <g className={`fn-leg ${cls}`} style={{ transformOrigin: `${hip[0]}px ${hip[1]}px` }}>
      <g className="fn-shin" style={{ transformOrigin: `${knee[0]}px ${knee[1]}px` }}>
        <path d={shin} fill={shinFill} stroke={LINE} strokeWidth=".7" />
      </g>
      <path d={thigh} fill={thighFill} />
    </g>
  );
}

// tapered limbs: wide where they meet the body, slim lower legs, small paws
const HIND_THIGH = 'M31 51 C30 59 33 67 38.5 72.5 C41 73.5 43 72 43.6 69 C45.2 63 46.2 57 45.2 51 Z';
const HIND_SHIN = 'M37.2 70.5 C36.7 76.5 36.2 82 36.4 86.5 C36.5 88.6 38.2 89.6 40.7 89.6 L44.7 89.6 C46 89.3 45.6 88 44 87.3 L41.8 86.6 C42 81.5 42.4 76.5 42.7 71 Z';
const FORE_THIGH = 'M67.8 51 C67.3 59 68.8 66.5 70.8 71.8 C72.8 72.8 74.8 72.3 75.3 70.3 C76.8 64 77.8 58 77.3 51 Z';
const FORE_SHIN = 'M70 70.2 C69.7 76.3 69.5 82 69.7 86.6 C69.8 88.7 71.4 89.6 74 89.6 L78 89.6 C79.3 89.3 78.9 88 77.3 87.3 L75.2 86.6 C75.2 81.5 75.3 76 75.5 70.8 Z';
const shift = (d, dx) => d.replace(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g, (_, x, y) => `${(+x + dx).toFixed(1)} ${y}`);

export default function Fennec({ mode = 'run', size = 84, className = '' }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const g = (n) => `${n}-${id}`;
  return (
    <svg className={`fennec fn-${mode} ${className}`} width={size} height={size * 0.8} viewBox="0 0 120 96" aria-hidden="true">
      <defs>
        <linearGradient id={g('fur')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#F8C680" /><stop offset=".55" stopColor={FUR} /><stop offset="1" stopColor="#E5974B" />
        </linearGradient>
        <linearGradient id={g('tail')} x1="1" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor={FUR} /><stop offset=".7" stopColor="#F6C27A" /><stop offset="1" stopColor="#FBE0B8" />
        </linearGradient>
        <radialGradient id={g('cheek')} cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#F5A08F" stopOpacity=".55" /><stop offset="1" stopColor="#F5A08F" stopOpacity="0" /></radialGradient>
      </defs>

      <ellipse className="fn-shadow" cx="58" cy="91.5" rx="30" ry="3.6" fill="rgba(40,20,10,.22)" />
      <g className="fn-dust" fill="rgba(255,240,215,.75)">
        <circle className="d1" cx="30" cy="87" r="3.2" /><circle className="d2" cx="22" cy="88" r="2.4" /><circle className="d3" cx="36" cy="88.5" r="2" />
      </g>

      <g className="fn-all">
        {/* far legs (behind the body) */}
        <Leg cls="hind far" hip={[41, 55]} knee={[43, 71]} thigh={shift(HIND_THIGH, 3)} shin={shift(HIND_SHIN, 3)} thighFill={FUR_FAR} shinFill={FUR_FAR} />
        <Leg cls="fore far" hip={[69.5, 55]} knee={[69.5, 71]} thigh={shift(FORE_THIGH, -3)} shin={shift(FORE_SHIN, -3)} thighFill={FUR_FAR} shinFill={FUR_FAR} />

        {/* near legs: drawn under the body so it covers where they join */}
        <Leg cls="hind near" hip={[38, 55]} knee={[40, 71]} thigh={HIND_THIGH} shin={HIND_SHIN} thighFill={`url(#${g('fur')})`} shinFill={FUR} />
        <Leg cls="fore near" hip={[72.5, 55]} knee={[72.5, 71]} thigh={FORE_THIGH} shin={FORE_SHIN} thighFill={`url(#${g('fur')})`} shinFill={FUR} />

        <g className="fn-body">
          {/* tail */}
          <g className="fn-tail" style={{ transformOrigin: '33px 55px' }}>
            <path d="M35 53 C23 50 12 44 5 31 C1 41 5 53 15 59.5 C22 63.5 29 62 36 58.5 Z" fill={`url(#${g('tail')})`} stroke={LINE} strokeWidth=".8" />
            <path d="M5 31 C3 37 4.5 43 8.5 48.5 C11 43.5 9 36.5 5 31 Z" fill="#3B2418" opacity=".85" />
          </g>
          {/* torso */}
          <path d="M31 53 C31 46 38 43 48 43.5 C58 44 66 41.5 74 42 C81 42.5 85 48 84.5 55 C84 62 80 66.5 74 67 C66 67.5 60 64.5 52 64.8 C44 65 36 66 33 62 C31.5 59.5 31 56 31 53 Z" fill={`url(#${g('fur')})`} stroke={LINE} strokeWidth=".8" />
          <path d="M60 64.6 C65 66.4 71 67 77.5 65.4 C73 67.6 66.5 68.2 60 64.6 Z" fill={CREAM} />
          <path d="M42 46.5 C50 45 58 45.6 66 44.2" fill="none" stroke="rgba(255,255,255,.35)" strokeWidth="2" strokeLinecap="round" />

          {/* head */}
          <g className="fn-head" style={{ transformOrigin: '78px 48px' }}>
            <g className="fn-ears" style={{ transformOrigin: '89px 34px' }}>
              <path d="M81.5 35 C78 25 77 14 78.5 5 C85 10.5 90 21 90.5 33 Z" fill={FUR_DARK} stroke={LINE} strokeWidth=".8" />
              <path d="M87 34 C88 23 90 12 93.5 3 C100 11 102 23 97.5 35 Z" fill={FUR} stroke={LINE} strokeWidth=".8" />
              <path d="M89.6 32 C90.4 23 92 14.5 93.8 9 C97.4 15 98.5 23.5 95.4 32 Z" fill={PINK} />
              <path d="M91.3 29.5 C92 23 93 18 94 14.5" fill="none" stroke="rgba(255,255,255,.6)" strokeWidth="1" strokeLinecap="round" />
            </g>
            <path d="M77 46 C76 37 82 31.5 89 31.5 C96 31.5 100.5 36 101 41 C107 41.5 111 43.5 112.5 46.5 C110 50.5 103 52 96 51.5 C91 54 82 53.5 78.5 50 Z" fill={`url(#${g('fur')})`} stroke={LINE} strokeWidth=".8" />
            <path d="M93 47.5 C99 50.5 106 50 111.5 47 C108 51 101 52.5 95.5 51.5 C91.5 53.5 85 53 82 50.5 C86 50.5 90 49.5 93 47.5 Z" fill={CREAM} />
            <ellipse cx="88.5" cy="46.5" rx="5" ry="3.5" fill={`url(#${g('cheek')})`} />
            <ellipse cx="111.2" cy="45.6" rx="2.3" ry="1.9" fill={INK} />
            <circle cx="110.6" cy="44.9" r=".6" fill="#FFFFFF" opacity=".7" />
            <g className="fn-eye" style={{ transformOrigin: '94px 40px' }}>
              <ellipse cx="94" cy="40" rx="2.4" ry="2.9" fill={INK} />
              <circle cx="94.8" cy="38.9" r=".9" fill="#FFFFFF" />
            </g>
            <path d="M90.5 36.2 C92.5 35 95.5 35.2 97 36.6" fill="none" stroke="rgba(90,45,15,.5)" strokeWidth=".9" strokeLinecap="round" />
            <g stroke="rgba(255,255,255,.75)" strokeWidth=".6" strokeLinecap="round">
              <path d="M105 47.5 L115 46.5" /><path d="M105 48.6 L114.5 49.6" />
            </g>
          </g>
        </g>

      </g>
    </svg>
  );
}
