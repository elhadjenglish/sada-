// A person runner for سباق الكلام (side view, facing right), dressed from the learner's choices (lib/avatar.js).
// Jointed arms and legs (upper + lower), the same modes as the fennec: run | idle | frozen | cheer.
import React from 'react';
import Fennec from './Fennec.jsx';
import { DEFAULT_AVATAR } from '../lib/avatar.js';

const INK = '#231A16', LINE = 'rgba(30,20,15,.28)';
const shade = (hex, f) => {
  const n = parseInt(hex.slice(1), 16);
  const c = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => c(v).toString(16).padStart(2, '0')).join('')}`;
};

function Leg({ cls, a, far }) {
  const k = far ? 0.82 : 1;
  const pants = shade(a.pantsColor, k), skin = shade(a.skin, k * 0.96), shoe = shade(a.shoes, k);
  const shorts = a.pants === 'shorts';
  return (
    <g className={`rn-leg ${cls}`} style={{ transformOrigin: '38px 60px' }}>
      <g className="rn-shin" style={{ transformOrigin: '38px 81px' }}>
        <path d="M34.8 80 L41.5 80 C41.4 87 41 94 40.6 100 L35.6 100 C35.4 94 35 87 34.8 80 Z" fill={shorts ? skin : pants} stroke={LINE} strokeWidth=".6" />
        <path d="M34.5 99 L41.5 99 C45 99.5 48 101 48.5 104 C48.6 105.4 47.6 106 46 106 L35 106 C34 106 33.8 105 34 104 Z" fill={shoe} stroke={LINE} strokeWidth=".6" />
        <path d="M34.2 104.2 L48.4 104.2" stroke="rgba(255,255,255,.55)" strokeWidth="1.1" />
      </g>
      <path d="M33.5 58 L42.5 58 C43 66 42 74 41.5 82 L34.8 82 C34.5 74 33.5 66 33.5 58 Z" fill={shorts ? skin : pants} />
      {shorts && <path d="M33 57 L43 57 L42.7 71.5 L34.1 71.5 Z" fill={pants} />}
    </g>
  );
}

function Arm({ cls, a, far }) {
  const k = far ? 0.82 : 1;
  const shirt = shade(a.shirtColor, k), skin = shade(a.skin, k * 0.96);
  const longSleeve = a.shirt === 'hoodie';
  return (
    <g className={`rn-arm ${cls}`} style={{ transformOrigin: '41px 33px' }}>
      <path d="M38 32 L44 32 C44 39 43.6 44 43.4 49 L38.6 49 C38.4 44 38 39 38 32 Z" fill={longSleeve ? shirt : skin} stroke={LINE} strokeWidth=".5" />
      {!longSleeve && <path d="M37.6 30.5 L44.4 30.5 L44.1 40.5 L37.9 40.5 Z" fill={shirt} />}
      <g className="rn-fore" style={{ transformOrigin: '41px 48px' }}>
        <path d="M38.6 47 L43.4 47 C43.2 52 43 56 42.8 60 L39 60 C38.9 56 38.8 52 38.6 47 Z" fill={longSleeve ? shirt : skin} stroke={LINE} strokeWidth=".5" />
        <circle cx="40.9" cy="61.3" r="2.9" fill={skin} stroke={LINE} strokeWidth=".5" />
      </g>
    </g>
  );
}

function Hair({ a }) {
  const c = a.hairColor;
  if (a.head === 'hijab' || a.hair === 'bald') return null;
  if (a.hair === 'curly') {
    return (
      <g fill={c}>
        {[[37, 11, 4], [41, 8.3, 4.3], [46, 7.8, 4.3], [50.6, 9.8, 3.6], [36, 15.8, 3.5], [38.4, 19.6, 2.9], [53, 12.6, 2.4]].map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} />)}
      </g>
    );
  }
  if (a.hair === 'buzz') return <path d="M35.6 15 C35.6 10 40 8 45 8.2 C50 8.4 53 11 53 13.6 C49 12.5 45 12.8 42 14.5 C40 16 38 18 37 20 C36 18.5 35.6 17 35.6 15 Z" fill={c} opacity=".82" />;
  const short = <path d="M35.2 16 C35 9.5 39.5 7.2 45 7.5 C50.5 7.8 53.6 10.8 53.3 14 C50.4 12.3 47.5 12 45 12.6 C43.5 15 42.5 17.5 42.2 20 C40.5 20 39 19.5 38 21.5 C36.2 20.5 35.3 18.5 35.2 16 Z" fill={c} />;
  if (a.hair === 'ponytail') {
    return (
      <>
        <g className="rn-tail" style={{ transformOrigin: '36px 13px' }}>
          <path d="M37 12 C31 12 27.6 16 28.2 22 C28.7 26 31.3 28.4 30.8 31.6 C34 28.4 34.6 23 36.2 19 Z" fill={c} />
        </g>
        {short}
        <circle cx="35.8" cy="13" r="1.6" fill={a.headColor} />
      </>
    );
  }
  return short;
}

function Headwear({ a }) {
  if (a.head === 'cap') {
    return (
      <g>
        <path d="M35.4 14.5 C35.2 8.8 40 6.6 45 6.8 C50 7 53.4 9.6 53.6 13.6 C47 13 41 13.6 35.4 14.5 Z" fill={a.headColor} stroke={LINE} strokeWidth=".5" />
        <path d="M51 12.6 C55 12.4 59 13 60.5 14.4 C58 15.6 54 15.6 50.6 15 Z" fill={shade(a.headColor, 0.78)} />
        <circle cx="44.5" cy="7" r="1.1" fill={shade(a.headColor, 0.7)} />
      </g>
    );
  }
  if (a.head === 'band') return <path d="M35.3 13.6 C40 11 47 10.6 53.4 12.4 L53.2 14.8 C47 13.1 40.5 13.6 35.4 16.2 Z" fill={a.headColor} />;
  if (a.head === 'hijab') {
    return (
      <g className="rn-hijab">
        <path d="M35 12.5 C37.5 7 45 6 50.5 8.8 C53.4 10.3 54.6 13 54.2 15.6 C51.8 13.4 48.6 12.6 45.8 13 C45.2 16.8 45.4 21.5 47.8 25.6 C49.4 28.2 51 29.4 50.6 31.4 C46 32.8 38.5 32.6 34.2 30.4 C32.4 25.8 32.4 17.6 35 12.5 Z" fill={a.headColor} stroke={LINE} strokeWidth=".5" />
        <path d="M45.8 13 C45.2 16.8 45.4 21.5 47.8 25.6" fill="none" stroke={shade(a.headColor, 0.75)} strokeWidth="1" />
      </g>
    );
  }
  return null;
}

export default function Person({ look = DEFAULT_AVATAR, mode = 'run', size = 112, className = '' }) {
  const a = look;
  const shirt = a.shirtColor;
  return (
    <svg className={`person rn-${mode} ${className}`} width={(size * 80) / 110} height={size} viewBox="0 0 80 110" aria-hidden="true">
      <ellipse className="rn-shadow" cx="40" cy="106.5" rx="15" ry="2.4" fill="rgba(40,20,10,.22)" />
      <g className="rn-dust" fill="rgba(255,240,215,.75)"><circle className="d1" cx="30" cy="104" r="2.6" /><circle className="d2" cx="24" cy="105" r="1.9" /></g>
      <g className="rn-all">
        <Arm cls="far" a={a} far />
        <Leg cls="far" a={a} far />
        <Leg cls="near" a={a} />
        <g className="rn-body">
          {a.shirt === 'hoodie' && <path d="M33 28 C30.5 23.5 32.5 19.6 37 20.6 L39.6 27.6 Z" fill={shade(shirt, 0.8)} />}
          <path d="M32.5 31 C32.5 27 36.5 25.5 41 25.5 C46 25.5 49.5 27.5 49.5 32 L49 56 C49 61 45 63 40.5 63 C36 63 32 61 32 56 Z" fill={shirt} stroke={LINE} strokeWidth=".6" />
          {a.shirt === 'jersey' && <path d="M45.4 29 L47.4 29.4 L47 60.5 L45 61 Z" fill={shirt === '#F4F1EA' ? '#5B3FC4' : '#FFFFFF'} opacity=".9" />}
          {a.shirt === 'hoodie' && <path d="M37 50 C40 51.5 44 51.5 47 50" fill="none" stroke={shade(shirt, 0.75)} strokeWidth="1" />}
          <path d="M34 34 C35 33 36.5 32.6 38 33" fill="none" stroke="rgba(255,255,255,.3)" strokeWidth="1.4" strokeLinecap="round" />
          <g className="rn-head" style={{ transformOrigin: '43px 25px' }}>
            <path d="M41 21 L46.2 21 L46.2 28.4 L41 28.4 Z" fill={shade(a.skin, 0.92)} />
            <circle cx="44.4" cy="16.6" r="9" fill={a.skin} stroke={LINE} strokeWidth=".6" />
            <ellipse cx="41.4" cy="17.8" rx="1.9" ry="2.7" fill={shade(a.skin, 0.88)} />
            <Hair a={a} />
            <g className="rn-eye" style={{ transformOrigin: '49px 16px' }}><circle cx="49" cy="16.2" r="1.15" fill={INK} /></g>
            <path d="M47.4 13.4 C48.6 12.8 50 12.9 51 13.6" fill="none" stroke={a.head === 'hijab' ? INK : a.hairColor} strokeWidth=".9" strokeLinecap="round" />
            <path d="M52.6 16.6 C54.2 18.2 54.2 19.8 52.7 20.5" fill="none" stroke={shade(a.skin, 0.75)} strokeWidth=".9" strokeLinecap="round" />
            <path d="M49.4 22.4 C50.4 23.2 51.8 23.2 52.7 22.5" fill="none" stroke={INK} strokeWidth=".8" strokeLinecap="round" />
            <ellipse cx="49.5" cy="19.6" rx="1.8" ry="1.1" fill="#F2928A" opacity=".35" />
            <Headwear a={a} />
          </g>
        </g>
        <Arm cls="near" a={a} />
      </g>
    </svg>
  );
}

/** The chosen runner: the fennec, or the person dressed as chosen. */
export function Avatar({ look, mode, size = 112, className }) {
  if (!look || look.kind !== 'human') return <Fennec mode={mode} size={size} className={className} />;
  return <Person look={look} mode={mode} size={size} className={className} />;
}
