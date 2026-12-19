// Aurora Runway — a complete flight game in one canvas.
//
// You fly a little night-mail courier along a valley course: bank and pitch
// through glowing mail rings, grab floating parcels, watch fuel, wind and
// terrain, then land on the lit runway at the far end. Three routes
// (fjord aurora, desert dawn, alpine storm), three difficulties, three
// cameras, synthesized engine/wind/chimes, and a graded touchdown.
//
// The world is a simple, honest simulation: position (x lateral, y altitude,
// z down-course, all metres), airspeed, pitch and roll, projected with a
// pinhole camera over a heightfield terrain. No libraries, no assets, no
// network — open index.html from any static server and fly.

import { FlightAudio } from "./audio.js";

const W = 1280;
const H = 720;
const canvas = document.getElementById("sky");
const ctx = canvas.getContext("2d");
const audio = new FlightAudio();
const params = new URLSearchParams(location.search);

// ---------------------------------------------------------------- routes
const ROUTES = [
  {
    name: "Fjord Night Mail",
    theme: "fjord",
    length: 5600,
    rings: 8,
    ringRadius: 34,
    wind: 2.2,
    par: 105,
    bearing: 24,
    sky: ["#04102e", "#0a2a52", "#14506b"],
    groundLow: "#0d3b4a",
    groundHigh: "#274b63",
    snow: "#dfeaf5",
  },
  {
    name: "Desert Dawn Courier",
    theme: "desert",
    length: 6400,
    rings: 10,
    ringRadius: 32,
    wind: 3.4,
    par: 120,
    bearing: 118,
    sky: ["#2b1b4d", "#8a3b5e", "#e8845c"],
    groundLow: "#b96f3e",
    groundHigh: "#e0a05c",
    snow: "#f6d9a8",
  },
  {
    name: "Alpine Storm Post",
    theme: "alpine",
    length: 7200,
    rings: 12,
    ringRadius: 29,
    wind: 5.2,
    par: 135,
    bearing: 305,
    sky: ["#101826", "#24344d", "#4a5f7d"],
    groundLow: "#2c3e50",
    groundHigh: "#5a718c",
    snow: "#f2f6fb",
  },
];

const DIFFICULTY = {
  relaxed: { ringScale: 1.35, fuel: 130, windScale: 0.5, scoreScale: 0.8, label: "Relaxed" },
  classic: { ringScale: 1.0, fuel: 100, windScale: 1.0, scoreScale: 1.0, label: "Classic" },
  expert: { ringScale: 0.78, fuel: 82, windScale: 1.6, scoreScale: 1.5, label: "Expert" },
};

// Deterministic hash so scenery is identical on every load and every run.
function hash(n) {
  let x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
function mixColor(c1, c2, t) {
  const p = (c) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  const a = p(c1), b = p(c2);
  const m = a.map((v, i) => Math.round(lerp(v, b[i], clamp(t, 0, 1))));
  return `rgb(${m[0]},${m[1]},${m[2]})`;
}

// ---------------------------------------------------------------- terrain
// Heightfield per theme. The course runs down a valley (|x| small is low);
// the walls rise on both sides so straying sideways is its own warning.
function rawHeight(route, x, z) {
  const ax = Math.abs(x);
  if (route.theme === "fjord") {
    const wall = Math.pow(clamp((ax - 115) / 210, 0, 1.6), 2) * 230;
    const ridge = Math.sin(z * 0.004 + ax * 0.01) * 26 + Math.sin(z * 0.011 - x * 0.006) * 14;
    const island = Math.max(0, Math.sin(z * 0.0016 + 2.1)) ** 6 * Math.max(0, 1 - ax / 150) * 26;
    return Math.max(0, wall + (ax > 115 ? ridge : 0) + island - 4);
  }
  if (route.theme === "desert") {
    const dune = 14 + Math.sin(x * 0.012 + z * 0.006) * 9 + Math.sin(z * 0.017 - x * 0.004) * 6;
    const mesa = Math.pow(clamp((ax - 190) / 200, 0, 1.4), 2) * 170;
    return dune + mesa;
  }
  // alpine
  const wall = Math.pow(clamp((ax - 95) / 190, 0, 1.7), 2) * 300;
  const ridge = Math.sin(z * 0.005 + x * 0.008) * 42 + Math.sin(z * 0.013) * 20;
  const floor = 26 + Math.sin(z * 0.003) * 10;
  return floor + wall + (ax > 95 ? ridge : 0);
}

function terrainHeight(route, x, z) {
  let h = rawHeight(route, x, z);
  // Flatten the departure meadow and the destination airfield.
  const startFlat = 1 - smooth(0, 420, z);
  const runwayZ = route.length - 620;
  const endFlat = smooth(runwayZ - 980, runwayZ - 60, z);
  const flat = Math.max(startFlat, endFlat * (1 - smooth(70, 150, Math.abs(x))));
  const fieldH = route.theme === "alpine" ? 26 : route.theme === "desert" ? 14 : 2;
  return lerp(h, fieldH, clamp(flat, 0, 1));
}

function runwayInfo(route) {
  return { z0: route.length - 620, z1: route.length - 60, halfWidth: 26 };
}

// ---------------------------------------------------------------- state
const S = {
  mode: "menu", // menu | flying | paused | done
  routeIndex: clamp(parseInt(params.get("route") || "0", 10) || 0, 0, 2),
  difficulty: DIFFICULTY[params.get("difficulty")] ? params.get("difficulty") : "classic",
  camera: ["chase", "cockpit", "wing"].includes(params.get("camera")) ? params.get("camera") : "chase",
  auto: params.get("auto") === "1",
  time: 0,
  flightTime: 0,
  x: 0, y: 150, z: 0,
  vx: 0, vy: 0,
  speed: 56, // m/s
  pitch: 0, roll: 0,
  throttle: 0.62,
  gear: false,
  brake: false,
  fuel: 100,
  score: 0,
  combo: 0,
  rings: [],
  parcels: [],
  nextRing: 0,
  parcelsGot: 0,
  shake: 0,
  cloudFlash: 0,
  warning: "",
  warningAt: -9,
  result: null,
  particles: [],
  mouseSteer: false,
  mouseX: 0, mouseY: 0,
  keys: new Set(),
  best: JSON.parse(localStorage.getItem("aurora-runway-best") || "{}"),
};

function route() { return ROUTES[S.routeIndex]; }
function diff() { return DIFFICULTY[S.difficulty]; }

function buildCourse() {
  const r = route();
  const spacing = (r.length - 1500) / r.rings;
  S.rings = [];
  for (let i = 0; i < r.rings; i++) {
    const z = 780 + i * spacing;
    // A hand-shaped slalom: alternating offsets, climbing then descending
    // toward the approach, always reachable at cruise speed.
    const x = Math.sin(i * 1.35 + S.routeIndex * 2.0) * 118;
    const y = 128 + S.routeIndex * 16 + Math.sin(i * 0.9 + 0.6) * 52 - (i / r.rings) * 34;
    S.rings.push({ x, y, z, r: r.ringRadius * diff().ringScale, taken: false, missed: false });
  }
  S.parcels = [];
  for (let i = 0; i < r.rings; i += 2) {
    const ring = S.rings[i];
    S.parcels.push({
      x: clamp(ring.x + (hash(i * 7 + S.routeIndex) - 0.5) * 130, -190, 190),
      y: ring.y + 26 + hash(i * 13) * 30,
      z: ring.z + spacing * 0.45,
      taken: false,
    });
  }
}

function resetPlane(attract = false) {
  S.x = 0; S.y = 150; S.z = 0;
  S.vx = 0; S.vy = 0;
  S.speed = 56;
  S.pitch = 0; S.roll = 0;
  S.throttle = 0.62;
  S.gear = false; S.brake = false;
  S.fuel = diff().fuel;
  S.score = 0; S.combo = 0;
  S.nextRing = 0; S.parcelsGot = 0;
  S.flightTime = 0;
  S.particles = [];
  S.result = null;
  buildCourse();
  if (attract) { S.z = 500; S.y = 142; }
  const jump = parseFloat(params.get("z") || "0");
  if (!attract && jump > 0) {
    S.z = jump;
    S.y = 92;
    S.gear = true;
    S.speed = 44;
    S.throttle = 0.34;
    while (S.nextRing < S.rings.length && S.rings[S.nextRing].z < jump) {
      S.rings[S.nextRing].taken = true;
      S.nextRing++;
    }
  }
}

// ---------------------------------------------------------------- flow
const $ = (id) => document.getElementById(id);
let toastTimer = 0;
function toast(text, ms = 2600) {
  const el = $("toast");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), ms);
}

function refreshBestLabels() {
  document.querySelectorAll("[data-best]").forEach((el) => {
    const best = S.best[el.dataset.best];
    el.textContent = best ? `Best ${best.score.toLocaleString()} · grade ${best.grade}` : "Not flown yet";
  });
}

function startFlight() {
  S.difficulty = $("difficulty").value;
  S.mouseSteer = $("mouseSteer").checked;
  audio.setMuted(!$("soundOn").checked);
  audio.ensure();
  resetPlane(false);
  S.mode = "flying";
  $("menu").classList.add("hidden");
  $("result").classList.add("hidden");
  $("paused").classList.add("hidden");
  toast(`${route().name} — thread ${route().rings} rings, then land. Gear is G.`, 3400);
}

function endFlight(kind, title, detail) {
  if (S.mode === "done") return;
  S.mode = "done";
  const r = route();
  const ringsDone = S.rings.filter((ring) => ring.taken).length;
  let grade = "—";
  if (kind === "landed") {
    const frac = ringsDone / r.rings;
    grade = frac === 1 && S.score > 9000 ? "S" : frac >= 0.85 ? "A" : frac >= 0.6 ? "B" : "C";
    const key = String(S.routeIndex);
    if (!S.best[key] || S.score > S.best[key].score) {
      S.best[key] = { score: S.score, grade };
      localStorage.setItem("aurora-runway-best", JSON.stringify(S.best));
    }
    audio.touchdown(grade);
  } else {
    audio.crash();
    S.shake = 1;
  }
  S.result = { kind, title, detail, grade, score: S.score, ringsDone };
  $("resultKicker").textContent = kind === "landed" ? "DELIVERY COMPLETE" : "DELIVERY LOST";
  $("resultTitle").textContent = title;
  $("grade").textContent = grade;
  $("grade").style.color = kind === "landed" ? "var(--gold)" : "#ff7a6b";
  const mins = Math.floor(S.flightTime / 60);
  const secs = Math.floor(S.flightTime % 60).toString().padStart(2, "0");
  $("resultStats").innerHTML = [
    ["Score", S.score.toLocaleString()],
    ["Rings", `${ringsDone} / ${r.rings}`],
    ["Parcels", `${S.parcelsGot} / ${S.parcels.length}`],
    ["Flight time", `${mins}:${secs}`],
    ["Fuel left", `${Math.max(0, Math.round(S.fuel))}%`],
    ["Route", r.name],
  ].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("") +
    `<div style="grid-column:1/-1"><dt>Report</dt><dd style="font-size:15px;font-weight:500">${detail}</dd></div>`;
  refreshBestLabels();
  setTimeout(() => $("result").classList.remove("hidden"), kind === "landed" ? 650 : 900);
}

function toMenu() {
  S.mode = "menu";
  resetPlane(true);
  $("result").classList.add("hidden");
  $("paused").classList.add("hidden");
  $("menu").classList.remove("hidden");
  refreshBestLabels();
}

// ---------------------------------------------------------------- physics
function windAt() {
  const r = route();
  const gust = Math.sin(S.time * 0.7 + S.z * 0.002) + Math.sin(S.time * 1.9) * 0.55;
  return r.wind * diff().windScale * gust;
}

function targetPoint() {
  if (S.nextRing < S.rings.length) return S.rings[S.nextRing];
  const rw = runwayInfo(route());
  return {
    x: 0,
    y: terrainHeight(route(), 0, rw.z0 + 300) + 3,
    z: Math.max(rw.z0 + 300, S.z + 200),
    r: 30,
  };
}

function autopilot(dt) {
  // A gentle demo pilot: used for the menu attract flight and ?auto=1.
  // It aims at the next ring (or the runway), manages throttle for the
  // approach, and drops the gear on final — a real win path, not a cheat.
  const t = targetPoint();
  const dz = Math.max(60, t.z - S.z);
  const wantVx = clamp((t.x - S.x) / dz * S.speed * 1.6, -34, 34);
  const wantVy = clamp((t.y - S.y) / dz * S.speed, -13, 13);
  S.roll = lerp(S.roll, clamp(wantVx / 30, -1, 1), 1 - Math.exp(-dt * 3.0));
  S.pitch = lerp(S.pitch, clamp(wantVy / 15, -1, 1), 1 - Math.exp(-dt * 2.4));
  const onFinal = S.nextRing >= S.rings.length;
  const wantSpeed = onFinal ? 42 : 62;
  S.throttle = clamp(S.throttle + (wantSpeed - S.speed) * dt * 0.05, 0.05, 0.95);
  S.brake = onFinal && S.speed > 46;
  if (onFinal && !S.gear && S.z > runwayInfo(route()).z0 - 900) {
    S.gear = true;
    audio.gear();
  }
  if (onFinal) {
    // Fly a proper glide slope to the touchdown point, then flare: the
    // last few metres are traded for a gentle sink rate, not a dive.
    const rw = runwayInfo(route());
    const agl = S.y - terrainHeight(route(), S.x, S.z);
    const distToTouch = Math.max(120, rw.z0 + 300 - S.z);
    const wantSink = clamp(-Math.max(0, agl - 5) / (distToTouch / Math.max(30, S.speed)), -11, -0.4);
    const glidePitch = clamp(wantSink / 16, -0.8, 0.2);
    if (agl < 8) S.pitch = lerp(S.pitch, -0.3, dt * 2.6);
    else S.pitch = lerp(S.pitch, glidePitch, dt * 2.4);
  }
}

function stepFlight(dt) {
  const attract = S.mode === "menu";
  if (attract || S.auto) {
    autopilot(dt);
  } else {
    const k = S.keys;
    const rollIn = (k.has("arrowright") || k.has("d") ? 1 : 0) - (k.has("arrowleft") || k.has("a") ? 1 : 0);
    const pitchIn = (k.has("arrowup") || k.has("w") ? 1 : 0) - (k.has("arrowdown") || k.has("s") ? 1 : 0);
    if (S.mouseSteer) {
      S.roll = lerp(S.roll, clamp(S.mouseX * 1.5, -1, 1), 1 - Math.exp(-dt * 3.2));
      S.pitch = lerp(S.pitch, clamp(-S.mouseY * 1.4, -1, 1), 1 - Math.exp(-dt * 3.2));
    } else {
      S.roll = lerp(S.roll, rollIn, 1 - Math.exp(-dt * (rollIn ? 3.4 : 2.0)));
      S.pitch = lerp(S.pitch, pitchIn, 1 - Math.exp(-dt * (pitchIn ? 3.2 : 1.8)));
    }
    if (k.has("r") || k.has("shift")) S.throttle = clamp(S.throttle + dt * 0.55, 0, 1);
    if (k.has("f") || k.has("control")) S.throttle = clamp(S.throttle - dt * 0.55, 0, 1);
    S.brake = k.has("b");
  }
  const boost = !attract && !S.auto && S.keys.has(" ") && S.fuel > 1;

  // Energy: thrust fights drag, climbing bleeds speed, diving buys it back.
  const thrust = S.fuel > 0 ? S.throttle * 26 + (boost ? 13 : 0) : 0;
  const drag = 0.0042 * S.speed * S.speed + (S.gear ? 2.6 : 0) + (S.brake ? 9 : 0);
  S.speed = clamp(S.speed + (thrust - drag - S.pitch * 7.5) * dt, 16, 108);

  const stalled = S.speed < 33;
  const lift = clamp((S.speed - 23) / 27, 0.22, 1.05);
  let wantVy = S.pitch * 17 * lift - (stalled ? 15 : 0) + (S.speed - 56) * 0.045;
  // Desert thermals: warm columns over the dunes give free climb.
  if (route().theme === "desert" && Math.sin(S.z * 0.004 + S.x * 0.01) > 0.72) wantVy += 5.5;
  S.vy = lerp(S.vy, wantVy, 1 - Math.exp(-dt * 1.9));
  S.vx = lerp(S.vx, S.roll * 31 * lift + windAt(), 1 - Math.exp(-dt * 1.7));

  S.x = clamp(S.x + S.vx * dt, -330, 330);
  S.y += S.vy * dt;
  S.z += S.speed * dt;
  S.y = Math.min(S.y, 340);
  if (!attract) {
    S.flightTime += dt;
    S.fuel = Math.max(0, S.fuel - dt * (0.32 + S.throttle * 0.85 + (boost ? 0.9 : 0)));
  }
  S.shake = Math.max(0, S.shake - dt * 1.6);
  if (stalled && !attract) S.shake = Math.max(S.shake, 0.35);

  // Exhaust / contrail particles.
  if (Math.random() < 0.85) {
    S.particles.push({
      x: S.x + (Math.random() - 0.5) * 3, y: S.y - 1, z: S.z - 7,
      life: 1, size: 1.6 + Math.random() * 2.4,
    });
  }
  S.particles = S.particles.filter((p) => (p.life -= dt * 0.55) > 0);

  if (attract) {
    if (S.z > route().length - 900) resetPlane(true);
    return;
  }

  // Rings: crossing the ring plane inside its radius scores, dead-centre
  // scores more, and chained rings build the combo multiplier.
  const ring = S.rings[S.nextRing];
  if (ring && S.z >= ring.z) {
    const dist = Math.hypot(S.x - ring.x, S.y - ring.y);
    if (dist <= ring.r) {
      ring.taken = true;
      S.combo += 1;
      const centre = Math.round(500 * (1 - dist / ring.r));
      const gained = Math.round((1000 + centre) * (1 + (S.combo - 1) * 0.25) * diff().scoreScale);
      S.score += gained;
      audio.ring(S.combo - 1);
      toast(dist < ring.r * 0.32 ? `Dead centre! +${gained.toLocaleString()}` : `Ring ${S.nextRing + 1} threaded · +${gained.toLocaleString()}`, 1700);
    } else {
      ring.missed = true;
      S.combo = 0;
      toast(`Ring ${S.nextRing + 1} missed — the mail still flies on.`, 1900);
    }
    S.nextRing += 1;
    if (S.nextRing === S.rings.length) toast("All rings done — line up on the runway, gear down (G).", 3200);
  }
  for (const parcel of S.parcels) {
    if (!parcel.taken && Math.abs(S.z - parcel.z) < 14 &&
        Math.hypot(S.x - parcel.x, S.y - parcel.y) < 26) {
      parcel.taken = true;
      S.parcelsGot += 1;
      S.score += Math.round(350 * diff().scoreScale);
      S.fuel = Math.min(diff().fuel, S.fuel + 4);
      audio.parcel();
      toast("Parcel scooped · +350 · a splash of fuel", 1700);
    }
  }

  // Ground contact: runway landing, or terrain.
  const ground = terrainHeight(route(), S.x, S.z);
  const rw = runwayInfo(route());
  const onRunway = S.z >= rw.z0 && S.z <= rw.z1 && Math.abs(S.x) <= rw.halfWidth;
  if (S.y <= ground + 2.2) {
    if (onRunway) {
      if (!S.gear) {
        endFlight("crashed", "Belly landing", "You slid in gear-up and tore the mail sacks open. Press G on final — the gear lights are on the panel.");
      } else if (S.speed > 58) {
        endFlight("crashed", "Too hot to stop", `You touched down at ${Math.round(S.speed * 1.944)} knots and ran out of runway. Brake (B), throttle back (F), aim near 80 knots.`);
      } else if (S.vy < -11) {
        endFlight("crashed", "Heavy arrival", "The descent rate bent the undercarriage. Flare gently just above the lights.");
      } else if (Math.abs(S.roll) > 0.55) {
        endFlight("crashed", "Wingtip strike", "You arrived still banked hard. Level the wings over the threshold.");
      } else {
        const softness = Math.round(clamp(900 - Math.abs(S.vy) * 70 - Math.abs(S.x) * 9, 150, 900));
        const timeBonus = Math.max(0, Math.round((route().par - S.flightTime) * 14));
        const fuelBonus = Math.round(S.fuel * 9);
        S.score += Math.round((softness + timeBonus + fuelBonus) * diff().scoreScale);
        endFlight("landed", S.vy > -3.5 ? "Greased it on" : "Touchdown",
          `Landed at ${Math.round(S.speed * 1.944)} knots, sink ${Math.abs(S.vy).toFixed(1)} m/s. ` +
          `Softness +${softness}, time +${timeBonus}, fuel +${fuelBonus}.`);
      }
    } else if (S.z > rw.z0 - 40 && S.z < rw.z1 + 240 && Math.abs(S.x) < 90) {
      endFlight("crashed", "Beside the runway", "So close — the lit strip was right there. Use the guide marker and the minimap on final.");
    } else {
      endFlight("crashed", "Terrain wins", route().theme === "fjord"
        ? "The fjord is cold and the mail is wet. Watch the radio altimeter and the valley walls."
        : "You flew into the scenery. Climb early, and mind the walls of the valley.");
    }
    return;
  }
  if (S.z > rw.z1 + 260) {
    endFlight("crashed", "Overshot the field", "You sailed past the runway with the mail still aboard. Slow down and descend on final.");
    return;
  }

  // Warnings, in the order a pilot would want them.
  const agl = S.y - ground;
  let warning = "";
  if (stalled) warning = "STALL — nose down, add power";
  else if (agl < 34 && S.vy < -2 && !onRunway) warning = "TERRAIN — pull up";
  else if (S.nextRing >= S.rings.length && !S.gear && S.z > rw.z0 - 1100) warning = "GEAR — press G";
  else if (S.fuel <= 0) warning = "ENGINE OUT — glide to the runway";
  else if (S.fuel < 16) warning = "LOW FUEL";
  else if (Math.abs(windAt()) > 7.5) warning = "GUSTING CROSSWIND";
  if (warning && warning !== S.warning && S.time - S.warningAt > 2.5) {
    audio.warning();
    S.warningAt = S.time;
  }
  S.warning = warning;
}

// ---------------------------------------------------------------- camera
function camera() {
  if (S.camera === "cockpit") return { x: S.x, y: S.y + 2.2, z: S.z + 2 };
  if (S.camera === "wing") return { x: S.x - 17, y: S.y + 4.5, z: S.z - 15 };
  return { x: S.x * 0.84, y: S.y + 10.5, z: S.z - 36 };
}

// Pinhole projection; the whole world rolls a little against the bank so
// banking reads in the horizon, not just in the aeroplane sprite.
let cam = { x: 0, y: 160, z: -36 };
function project(x, y, z) {
  const dz = z - cam.z;
  if (dz < 3) return null;
  const focal = H * 1.08;
  const scale = focal / dz;
  let sx = W / 2 + (x - cam.x) * scale;
  let sy = H * 0.54 - (y - cam.y) * scale + S.pitch * 26;
  const roll = -S.roll * 0.38;
  const dx = sx - W / 2, dy = sy - H / 2;
  const cos = Math.cos(roll), sin = Math.sin(roll);
  sx = W / 2 + dx * cos - dy * sin;
  sy = H / 2 + dx * sin + dy * cos;
  if (S.shake > 0) {
    sx += (Math.random() - 0.5) * S.shake * 13;
    sy += (Math.random() - 0.5) * S.shake * 13;
  }
  return { x: sx, y: sy, scale, dz };
}

function poly(points, fill) {
  if (points.some((p) => !p)) return;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

// ---------------------------------------------------------------- scenery
function drawSky() {
  const r = route();
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, r.sky[0]);
  grad.addColorStop(0.55, r.sky[1]);
  grad.addColorStop(1, r.sky[2]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  if (r.theme === "fjord") {
    // Stars, then three aurora curtains breathing over the fjord.
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    for (let i = 0; i < 150; i++) {
      const sx = hash(i * 3.1) * W;
      const sy = hash(i * 7.7) * H * 0.5;
      const tw = 0.45 + 0.55 * Math.abs(Math.sin(S.time * 0.8 + i));
      ctx.globalAlpha = tw * (1 - sy / (H * 0.62));
      ctx.fillRect(sx, sy, hash(i) > 0.92 ? 2.4 : 1.4, 1.4);
    }
    ctx.globalAlpha = 1;
    for (let band = 0; band < 3; band++) {
      ctx.beginPath();
      for (let px = -40; px <= W + 40; px += 32) {
        const wave = Math.sin(px * 0.004 + S.time * 0.32 + band * 1.7) * 44 +
                     Math.sin(px * 0.011 - S.time * 0.21) * 18;
        const py = 74 + band * 52 + wave;
        if (px === -40) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      for (let px = W + 40; px >= -40; px -= 32) {
        const wave = Math.sin(px * 0.004 + S.time * 0.32 + band * 1.7) * 44 +
                     Math.sin(px * 0.011 - S.time * 0.21) * 18;
        ctx.lineTo(px, 150 + band * 52 + wave + Math.sin(px * 0.02 + S.time) * 9);
      }
      ctx.closePath();
      const aurora = ctx.createLinearGradient(0, 40, 0, 300);
      aurora.addColorStop(0, "rgba(80,255,190,0)");
      aurora.addColorStop(0.45, band === 1 ? "rgba(120,255,215,0.30)" : "rgba(70,240,170,0.20)");
      aurora.addColorStop(1, "rgba(150,110,255,0.05)");
      ctx.fillStyle = aurora;
      ctx.fill();
    }
    // Moon with a halo.
    const mx = W * 0.82 - S.x * 0.12, my = 96;
    const halo = ctx.createRadialGradient(mx, my, 8, mx, my, 90);
    halo.addColorStop(0, "rgba(240,248,255,0.5)");
    halo.addColorStop(1, "rgba(240,248,255,0)");
    ctx.fillStyle = halo;
    ctx.fillRect(mx - 90, my - 90, 180, 180);
    ctx.fillStyle = "#f4f8ff";
    ctx.beginPath(); ctx.arc(mx, my, 24, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "rgba(180,198,220,0.55)";
    ctx.beginPath(); ctx.arc(mx - 8, my - 5, 5, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(mx + 9, my + 8, 4, 0, Math.PI * 2); ctx.fill();
  } else if (r.theme === "desert") {
    const sx = W * 0.5 - S.x * 0.1, sy = H * 0.47;
    const glow = ctx.createRadialGradient(sx, sy, 10, sx, sy, 330);
    glow.addColorStop(0, "rgba(255,214,140,0.95)");
    glow.addColorStop(0.25, "rgba(255,150,90,0.45)");
    glow.addColorStop(1, "rgba(255,120,90,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#ffe9b8";
    ctx.beginPath(); ctx.arc(sx, sy, 42, 0, Math.PI * 2); ctx.fill();
  } else {
    // Alpine storm: bruised cloud deck and slanted rain veils far away.
    for (let i = 0; i < 26; i++) {
      const cx = (hash(i * 5.3) * (W + 300) - 150 - (S.z * 0.14 + S.time * 9) % (W + 300) + W + 300) % (W + 300) - 150;
      const cy = 30 + hash(i * 9.1) * 150;
      ctx.fillStyle = `rgba(16,24,40,${0.24 + hash(i) * 0.3})`;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 130 + hash(i * 2) * 150, 30 + hash(i * 4) * 26, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = "rgba(190,215,245,0.14)";
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 46; i++) {
      const rx = (hash(i * 11) * W + S.time * 260) % W;
      const ry = (hash(i * 17) * H + S.time * 620) % H;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - 7, ry + 24);
      ctx.stroke();
    }
  }

  // Distant silhouette ranges, two parallax layers.
  for (const [parallax, base, amp, alpha] of [[0.06, 0.545, 92, 0.5], [0.14, 0.565, 130, 0.75]]) {
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let px = 0; px <= W; px += 26) {
      const n = hash(Math.floor((px + S.x * parallax * 8 + S.z * parallax) / 26) * 3.7 + parallax * 100);
      const py = H * base - (0.35 + n) * amp + S.pitch * 20;
      ctx.lineTo(px, py);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fillStyle = r.theme === "desert"
      ? `rgba(122,58,66,${alpha})`
      : `rgba(10,24,46,${alpha})`;
    ctx.fill();
  }
}

function groundColor(r, h, x, z, checker) {
  if (r.theme === "fjord") {
    if (h < 3) return checker ? "#0c3d55" : "#0a354c"; // fjord water
    if (h > 150) return mixColor(r.groundHigh, r.snow, (h - 150) / 130);
    return mixColor("#173d33", r.groundHigh, h / 150);
  }
  if (r.theme === "desert") {
    if (h > 120) return mixColor("#9c5a34", "#7c452a", (h - 120) / 120);
    return mixColor(r.groundLow, r.groundHigh, clamp(h / 46, 0, 1) + (checker ? 0.05 : -0.05));
  }
  if (h > 175) return mixColor(r.groundHigh, r.snow, (h - 175) / 150);
  return mixColor("#22384a", r.groundHigh, clamp(h / 175, 0, 1) + (checker ? 0.04 : -0.04));
}

function drawTerrain() {
  const r = route();
  const stepZ = 42;
  const zStart = Math.floor((S.z - 60) / stepZ) * stepZ;
  const xs = [];
  for (let x = -460; x <= 460; x += 57.5) xs.push(x);
  // Far to near so nearer ridges paint over farther ones.
  for (let zi = 40; zi >= 0; zi--) {
    const z0 = zStart + zi * stepZ;
    const z1 = z0 + stepZ;
    for (let xi = 0; xi < xs.length - 1; xi++) {
      const x0 = xs[xi], x1 = xs[xi + 1];
      const h00 = terrainHeight(r, x0, z0), h10 = terrainHeight(r, x1, z0);
      const h11 = terrainHeight(r, x1, z1), h01 = terrainHeight(r, x0, z1);
      const hAvg = (h00 + h10 + h11 + h01) / 4;
      const checker = (xi + Math.floor(z0 / stepZ)) % 2 === 0;
      poly([
        project(x0, h00, z0), project(x1, h10, z0),
        project(x1, h11, z1), project(x0, h01, z1),
      ], groundColor(r, hAvg, x0, z0, checker));
    }
  }
  // Water sparkle / dune crest lines scrolling under the plane.
  if (r.theme !== "alpine") {
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 34; i++) {
      const z = S.z + ((hash(i * 23) * 1500 + i * 47) % 1500);
      const x = (hash(i * 31) - 0.5) * 340;
      const a = project(x, terrainHeight(r, x, z) + 0.6, z);
      const b = project(x + 16 + hash(i) * 22, terrainHeight(r, x, z) + 0.6, z);
      if (!a || !b) continue;
      ctx.strokeStyle = r.theme === "fjord" ? "rgba(150,255,220,0.28)" : "rgba(255,226,170,0.35)";
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
  }
}

function drawRunway() {
  const r = route();
  const rw = runwayInfo(r);
  if (rw.z1 < S.z - 80 || rw.z0 > S.z + 2400) return;
  const y = terrainHeight(r, 0, rw.z0 + 100);
  poly([
    project(-rw.halfWidth, y + 0.4, rw.z0), project(rw.halfWidth, y + 0.4, rw.z0),
    project(rw.halfWidth, y + 0.4, rw.z1), project(-rw.halfWidth, y + 0.4, rw.z1),
  ], "#232a33");
  // Threshold bars and centreline dashes.
  ctx.fillStyle = "#eef4ff";
  for (let i = -3; i <= 3; i++) {
    if (i === 0) continue;
    poly([
      project(i * 6 - 1.6, y + 0.6, rw.z0 + 8), project(i * 6 + 1.6, y + 0.6, rw.z0 + 8),
      project(i * 6 + 1.6, y + 0.6, rw.z0 + 42), project(i * 6 - 1.6, y + 0.6, rw.z0 + 42),
    ], "#eef4ff");
  }
  for (let z = rw.z0 + 70; z < rw.z1 - 30; z += 64) {
    poly([
      project(-1.1, y + 0.6, z), project(1.1, y + 0.6, z),
      project(1.1, y + 0.6, z + 30), project(-1.1, y + 0.6, z + 30),
    ], "rgba(238,244,255,0.9)");
  }
  // Edge lights, alternating amber and white, plus green threshold lights.
  for (let z = rw.z0; z <= rw.z1; z += 46) {
    for (const side of [-1, 1]) {
      const p = project(side * (rw.halfWidth + 3), y + 1.6, z);
      if (!p) continue;
      const rad = clamp(p.scale * 1.5, 1.2, 6);
      ctx.fillStyle = Math.floor(z / 46) % 2 ? "#ffc857" : "#fff6d8";
      ctx.shadowColor = ctx.fillStyle;
      ctx.shadowBlur = 12;
      ctx.beginPath(); ctx.arc(p.x, p.y, rad, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
    }
  }
  for (let i = -4; i <= 4; i++) {
    const p = project(i * 6, y + 1.4, rw.z0 - 3);
    if (!p) continue;
    ctx.fillStyle = "#4dff9d";
    ctx.shadowColor = "#4dff9d";
    ctx.shadowBlur = 12;
    ctx.beginPath(); ctx.arc(p.x, p.y, clamp(p.scale * 1.4, 1.2, 5.5), 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
  }
  // Approach beacon column so the field reads from far out.
  const beacon = project(0, y + 70, rw.z0);
  const base = project(0, y, rw.z0);
  if (beacon && base && S.nextRing >= S.rings.length) {
    const grad = ctx.createLinearGradient(base.x, base.y, beacon.x, beacon.y);
    grad.addColorStop(0, "rgba(110,255,180,0.4)");
    grad.addColorStop(1, "rgba(110,255,180,0)");
    ctx.strokeStyle = grad;
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(base.x, base.y); ctx.lineTo(beacon.x, beacon.y); ctx.stroke();
  }
}

function drawRingsAndParcels() {
  // Far rings first.
  const ordered = S.rings.map((ring, i) => ({ ring, i })).sort((a, b) => b.ring.z - a.ring.z);
  for (const { ring, i } of ordered) {
    if (ring.z < S.z - 30 || ring.z > S.z + 2300) continue;
    const isNext = i === S.nextRing;
    const pulse = isNext ? 1 + Math.sin(S.time * 4.2) * 0.045 : 1;
    const points = [];
    for (let a = 0; a <= 30; a++) {
      const t = (a / 30) * Math.PI * 2;
      points.push(project(
        ring.x + Math.cos(t) * ring.r * pulse,
        ring.y + Math.sin(t) * ring.r * pulse,
        ring.z,
      ));
    }
    if (points.some((p) => !p)) continue;
    const centre = project(ring.x, ring.y, ring.z);
    ctx.beginPath();
    points.forEach((p, j) => (j === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    if (ring.taken) {
      ctx.strokeStyle = "rgba(90,255,170,0.5)";
      ctx.lineWidth = clamp(centre.scale * 1.1, 1, 5);
    } else if (ring.missed) {
      ctx.strokeStyle = "rgba(255,110,95,0.4)";
      ctx.lineWidth = clamp(centre.scale * 1.1, 1, 5);
    } else if (isNext) {
      ctx.strokeStyle = "#ffc857";
      ctx.lineWidth = clamp(centre.scale * 2.6, 2, 11);
      ctx.shadowColor = "#ffc857";
      ctx.shadowBlur = 22;
    } else {
      ctx.strokeStyle = "rgba(160,220,255,0.55)";
      ctx.lineWidth = clamp(centre.scale * 1.5, 1, 6);
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
    if (isNext && centre) {
      // Light column + chevrons so the next ring is unmissable.
      const foot = project(ring.x, terrainHeight(route(), ring.x, ring.z), ring.z);
      if (foot) {
        const grad = ctx.createLinearGradient(foot.x, foot.y, centre.x, centre.y);
        grad.addColorStop(0, "rgba(255,200,87,0)");
        grad.addColorStop(1, "rgba(255,200,87,0.35)");
        ctx.strokeStyle = grad;
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(foot.x, foot.y); ctx.lineTo(centre.x, centre.y); ctx.stroke();
      }
      ctx.fillStyle = "#fff3d0";
      ctx.font = `700 ${clamp(centre.scale * 7, 12, 30)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText(`${Math.max(0, Math.round(ring.z - S.z))} m`, centre.x, centre.y - ring.r * centre.scale - 14);
    }
  }
  for (const parcel of S.parcels) {
    if (parcel.taken || parcel.z < S.z - 20 || parcel.z > S.z + 1600) continue;
    const bob = Math.sin(S.time * 2.4 + parcel.z) * 3;
    const p = project(parcel.x, parcel.y + bob, parcel.z);
    if (!p) continue;
    const s = clamp(p.scale * 7, 3, 30);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(Math.sin(S.time * 1.8 + parcel.z) * 0.16);
    ctx.shadowColor = "#6ff2c4";
    ctx.shadowBlur = 16;
    ctx.fillStyle = "#f7e8c3";
    ctx.fillRect(-s, -s * 0.62, s * 2, s * 1.24);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "#b3543e";
    ctx.lineWidth = Math.max(1, s * 0.12);
    ctx.beginPath();
    ctx.moveTo(-s, -s * 0.62); ctx.lineTo(0, s * 0.18); ctx.lineTo(s, -s * 0.62);
    ctx.stroke();
    ctx.fillStyle = "#c8433c";
    ctx.beginPath(); ctx.arc(s * 0.62, -s * 0.3, s * 0.22, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
}

function drawScenery() {
  const r = route();
  // Trees / cacti / pines scattered on the valley walls, hash-placed.
  const cell = 90;
  const zCell0 = Math.floor(S.z / cell);
  for (let zi = 16; zi >= 0; zi--) {
    for (let xi = -4; xi <= 4; xi++) {
      const seed = (zCell0 + zi) * 31 + xi * 7 + S.routeIndex * 101;
      if (hash(seed) < 0.42) continue;
      const x = xi * 95 + (hash(seed * 3) - 0.5) * 70;
      const z = (zCell0 + zi) * cell + hash(seed * 5) * cell;
      const h = terrainHeight(r, x, z);
      if (r.theme === "fjord" && h < 6) continue;
      const base = project(x, h, z);
      if (!base) continue;
      const size = clamp(base.scale * (r.theme === "desert" ? 9 : 15), 2, 64);
      if (r.theme === "desert") {
        ctx.strokeStyle = "#3e7d4e";
        ctx.lineWidth = Math.max(1.6, size * 0.16);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(base.x, base.y);
        ctx.lineTo(base.x, base.y - size);
        ctx.moveTo(base.x, base.y - size * 0.55);
        ctx.lineTo(base.x - size * 0.34, base.y - size * 0.55);
        ctx.lineTo(base.x - size * 0.34, base.y - size * 0.85);
        ctx.moveTo(base.x, base.y - size * 0.4);
        ctx.lineTo(base.x + size * 0.34, base.y - size * 0.4);
        ctx.lineTo(base.x + size * 0.34, base.y - size * 0.72);
        ctx.stroke();
      } else {
        ctx.fillStyle = r.theme === "fjord" ? "#123c2e" : "#1d3348";
        for (let tier = 0; tier < 3; tier++) {
          const wTier = size * (0.62 - tier * 0.16);
          const yTier = base.y - tier * size * 0.34;
          ctx.beginPath();
          ctx.moveTo(base.x - wTier / 2, yTier);
          ctx.lineTo(base.x + wTier / 2, yTier);
          ctx.lineTo(base.x, yTier - size * 0.52);
          ctx.closePath();
          ctx.fill();
        }
        if (r.theme === "alpine") {
          ctx.fillStyle = "rgba(242,246,251,0.85)";
          ctx.beginPath();
          ctx.moveTo(base.x - size * 0.13, base.y - size * 1.02);
          ctx.lineTo(base.x + size * 0.13, base.y - size * 1.02);
          ctx.lineTo(base.x, base.y - size * 1.2);
          ctx.closePath();
          ctx.fill();
        }
      }
    }
  }
  // Clouds drifting at flight level; flying through one whites out briefly.
  for (let i = 0; i < 22; i++) {
    const cz = S.z + ((hash(i * 41 + S.routeIndex) * 2400 + i * 173) % 2400) - 120;
    const cx = (hash(i * 43) - 0.5) * 620;
    const cy = 185 + hash(i * 47) * 105;
    const p = project(cx, cy, cz);
    if (!p) continue;
    const s = clamp(p.scale * 46, 8, 260);
    ctx.fillStyle = route().theme === "desert" ? "rgba(255,214,190,0.5)" : "rgba(230,240,255,0.42)";
    for (const [ox, oy, os] of [[0, 0, 1], [-0.55, 0.12, 0.7], [0.55, 0.1, 0.75], [0.1, -0.22, 0.62]]) {
      ctx.beginPath();
      ctx.ellipse(p.x + ox * s, p.y + oy * s * 0.4, s * os, s * os * 0.34, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (Math.abs(cz - S.z) < 26 && Math.hypot(cx - S.x, cy - S.y) < 62) S.cloudFlash = 0.55;
  }
  // Contrail particles behind the plane.
  for (const p of S.particles) {
    const s = project(p.x, p.y, p.z);
    if (!s) continue;
    ctx.fillStyle = `rgba(235,245,255,${p.life * 0.34})`;
    ctx.beginPath();
    ctx.arc(s.x, s.y, clamp(s.scale * p.size * (2 - p.life), 1, 15), 0, Math.PI * 2);
    ctx.fill();
  }
}

// ---------------------------------------------------------------- aeroplane
function drawPlaneChase() {
  const cx = W / 2 + S.roll * 26;
  const cy = H * 0.66 - S.pitch * 20 + Math.sin(S.time * 7) * 1.6;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(S.roll * 0.62);
  const wingSpan = 330;
  const dihedral = 26 + Math.abs(S.roll) * 12;
  // Tailplane and fin.
  ctx.fillStyle = "#274b73";
  ctx.beginPath();
  ctx.moveTo(-58, 26); ctx.lineTo(58, 26); ctx.lineTo(40, 44); ctx.lineTo(-40, 44);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#c8433c";
  ctx.beginPath();
  ctx.moveTo(-7, 30); ctx.lineTo(0, -34); ctx.lineTo(9, 30);
  ctx.closePath(); ctx.fill();
  // Main wing with red tips and lit navigation lights.
  const wingGrad = ctx.createLinearGradient(-wingSpan / 2, 0, wingSpan / 2, 0);
  wingGrad.addColorStop(0, "#8fb6d9");
  wingGrad.addColorStop(0.5, "#d9e9f7");
  wingGrad.addColorStop(1, "#8fb6d9");
  ctx.fillStyle = wingGrad;
  ctx.beginPath();
  ctx.moveTo(-wingSpan / 2, -dihedral);
  ctx.lineTo(-26, 8); ctx.lineTo(26, 8); ctx.lineTo(wingSpan / 2, -dihedral);
  ctx.lineTo(wingSpan / 2 - 14, -dihedral + 17); ctx.lineTo(24, 26); ctx.lineTo(-24, 26);
  ctx.lineTo(-wingSpan / 2 + 14, -dihedral + 17);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#c8433c";
  ctx.beginPath();
  ctx.moveTo(-wingSpan / 2, -dihedral); ctx.lineTo(-wingSpan / 2 + 42, -dihedral + 8);
  ctx.lineTo(-wingSpan / 2 + 42, -dihedral + 20); ctx.lineTo(-wingSpan / 2 + 14, -dihedral + 17);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(wingSpan / 2, -dihedral); ctx.lineTo(wingSpan / 2 - 42, -dihedral + 8);
  ctx.lineTo(wingSpan / 2 - 42, -dihedral + 20); ctx.lineTo(wingSpan / 2 - 14, -dihedral + 17);
  ctx.closePath(); ctx.fill();
  const blink = Math.sin(S.time * 6) > 0.55;
  ctx.fillStyle = "#ff5040";
  ctx.shadowColor = "#ff5040"; ctx.shadowBlur = blink ? 18 : 6;
  ctx.beginPath(); ctx.arc(-wingSpan / 2 + 4, -dihedral + 8, 4.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#4dff9d";
  ctx.shadowColor = "#4dff9d";
  ctx.beginPath(); ctx.arc(wingSpan / 2 - 4, -dihedral + 8, 4.5, 0, Math.PI * 2); ctx.fill();
  ctx.shadowBlur = 0;
  // Fuselage, cheatline, canopy.
  const bodyGrad = ctx.createLinearGradient(0, -46, 0, 52);
  bodyGrad.addColorStop(0, "#f4f9ff");
  bodyGrad.addColorStop(0.55, "#b9d2ea");
  bodyGrad.addColorStop(1, "#6f93b8");
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.ellipse(0, 4, 30, 52, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#c8433c";
  ctx.fillRect(-30, 12, 60, 8);
  ctx.fillStyle = "#12324f";
  ctx.beginPath();
  ctx.ellipse(0, -22, 17, 24, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(170,225,255,0.75)";
  ctx.beginPath();
  ctx.ellipse(-5, -30, 7, 13, -0.3, 0, Math.PI * 2);
  ctx.fill();
  // Mail satchel strapped behind the canopy.
  ctx.fillStyle = "#8a5a33";
  ctx.fillRect(-15, 24, 30, 17);
  ctx.fillStyle = "#f7e8c3";
  ctx.fillRect(-11, 27, 22, 9);
  // Propeller blur disc ahead of the nose.
  ctx.fillStyle = "rgba(220,235,250,0.16)";
  ctx.beginPath();
  ctx.ellipse(0, -52, 44, 13, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(240,248,255,0.4)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(0, -52, 44, 13, 0, 0, Math.PI * 2);
  ctx.stroke();
  // Landing gear when down.
  if (S.gear) {
    ctx.strokeStyle = "#2b3542";
    ctx.lineWidth = 6;
    ctx.lineCap = "round";
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * 18, 34);
      ctx.lineTo(side * 34, 66);
      ctx.stroke();
      ctx.fillStyle = "#161c24";
      ctx.beginPath();
      ctx.ellipse(side * 36, 72, 9, 13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#c8d6e6";
      ctx.beginPath();
      ctx.arc(side * 36, 72, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawCockpit() {
  // Panel, glareshield, yoke that moves with the controls, live gauges.
  const rollPx = S.roll * 30;
  ctx.fillStyle = "#101722";
  ctx.beginPath();
  ctx.moveTo(0, H);
  ctx.lineTo(0, H * 0.78);
  ctx.quadraticCurveTo(W / 2, H * 0.66 - S.pitch * 14, W, H * 0.78);
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#1b2637";
  ctx.fillRect(0, H * 0.9, W, H * 0.1);
  const gauge = (x, y, r, label, frac, color) => {
    ctx.fillStyle = "#0a101c";
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "rgba(170,205,255,0.5)";
    ctx.lineWidth = 2;
    ctx.stroke();
    const a = Math.PI * 0.75 + clamp(frac, 0, 1) * Math.PI * 1.5;
    ctx.strokeStyle = color;
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * r * 0.78, y + Math.sin(a) * r * 0.78);
    ctx.stroke();
    ctx.fillStyle = "#cfe2f7";
    ctx.font = "600 11px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(label, x, y + r * 0.58);
  };
  const gy = H * 0.865;
  gauge(W * 0.34, gy, 44, "KNOTS", S.speed * 1.944 / 220, "#ffc857");
  gauge(W * 0.425, gy, 44, "ALT FT", (S.y * 3.281) / 1200, "#6ff2c4");
  gauge(W * 0.575, gy, 44, "FUEL", S.fuel / diff().fuel, S.fuel < 16 ? "#ff7a6b" : "#8fd0ff");
  gauge(W * 0.66, gy, 44, "THR", S.throttle, "#ffb3d9");
  // Artificial horizon in the middle of the panel.
  const hx = W / 2, hy = gy, hr = 46;
  ctx.save();
  ctx.beginPath(); ctx.arc(hx, hy, hr, 0, Math.PI * 2); ctx.clip();
  ctx.translate(hx, hy);
  ctx.rotate(-S.roll * 0.8);
  ctx.fillStyle = "#2d6db3";
  ctx.fillRect(-hr, -hr + S.pitch * 22, hr * 2, hr);
  ctx.fillStyle = "#7a5230";
  ctx.fillRect(-hr, S.pitch * 22, hr * 2, hr);
  ctx.restore();
  ctx.strokeStyle = "rgba(170,205,255,0.6)";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(hx, hy, hr, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = "#ffc857";
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(hx - 26, hy); ctx.lineTo(hx - 8, hy); ctx.lineTo(hx, hy + 6);
  ctx.lineTo(hx + 8, hy); ctx.lineTo(hx + 26, hy);
  ctx.stroke();
  // Yoke.
  ctx.save();
  ctx.translate(W / 2 + rollPx, H * 0.985 - S.pitch * 12);
  ctx.rotate(S.roll * 0.7);
  ctx.strokeStyle = "#05090f";
  ctx.lineWidth = 13;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-72, -34);
  ctx.quadraticCurveTo(0, 6, 72, -34);
  ctx.stroke();
  ctx.restore();
  // Gear lights: three greens when down and locked.
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = S.gear ? "#4dff9d" : "#33415580";
    ctx.shadowColor = "#4dff9d";
    ctx.shadowBlur = S.gear ? 10 : 0;
    ctx.beginPath();
    ctx.arc(W * 0.755 + i * 26, gy - 18, 7, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#cfe2f7";
  ctx.font = "600 11px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("GEAR", W * 0.755 + 26, gy + 8);
}

function drawWingView() {
  // Over the left wing: strut, red tip, nav light, a slice of fuselage.
  ctx.save();
  ctx.translate(0, H);
  ctx.rotate(-0.1 - S.roll * 0.24);
  const grad = ctx.createLinearGradient(0, 0, W * 0.72, 0);
  grad.addColorStop(0, "#d9e9f7");
  grad.addColorStop(1, "#7ea6c9");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(-40, 30);
  ctx.lineTo(W * 0.7, -150);
  ctx.lineTo(W * 0.72, -104);
  ctx.lineTo(-40, 110);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#c8433c";
  ctx.beginPath();
  ctx.moveTo(W * 0.6, -132);
  ctx.lineTo(W * 0.7, -150);
  ctx.lineTo(W * 0.72, -104);
  ctx.lineTo(W * 0.62, -92);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "#47617f";
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.moveTo(W * 0.16, -6);
  ctx.lineTo(W * 0.42, -86);
  ctx.stroke();
  ctx.fillStyle = "#ff5040";
  ctx.shadowColor = "#ff5040";
  ctx.shadowBlur = Math.sin(S.time * 6) > 0.55 ? 22 : 7;
  ctx.beginPath();
  ctx.arc(W * 0.705, -126, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ---------------------------------------------------------------- HUD
function headingDeg() {
  return ((route().bearing + S.roll * 26 + S.vx * 0.35) % 360 + 360) % 360;
}

function panel(x, y, w, h) {
  ctx.fillStyle = "rgba(6,14,30,0.62)";
  ctx.strokeStyle = "rgba(150,190,255,0.35)";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 12);
  ctx.fill();
  ctx.stroke();
}

function drawHUD() {
  if (S.mode === "menu") return;
  const r = route();
  ctx.textAlign = "left";
  // Top-left: route, rings, score, clock.
  panel(18, 16, 252, 96);
  ctx.fillStyle = "#eef4ff";
  ctx.font = "800 19px system-ui, sans-serif";
  ctx.fillText(r.name, 34, 44);
  ctx.font = "600 15px system-ui, sans-serif";
  ctx.fillStyle = "#ffc857";
  const ringsDone = S.rings.filter((ring) => ring.taken).length;
  ctx.fillText(`Rings ${ringsDone}/${r.rings}`, 34, 70);
  ctx.fillStyle = "#6ff2c4";
  ctx.fillText(`Parcels ${S.parcelsGot}/${S.parcels.length}`, 132, 70);
  ctx.fillStyle = "#eef4ff";
  const mins = Math.floor(S.flightTime / 60);
  const secs = Math.floor(S.flightTime % 60).toString().padStart(2, "0");
  ctx.fillText(`Score ${S.score.toLocaleString()}`, 34, 94);
  ctx.fillStyle = "#a9bcd8";
  ctx.fillText(`${mins}:${secs}`, 196, 94);
  if (S.combo > 1) {
    ctx.fillStyle = "#ffb3d9";
    ctx.font = "800 15px system-ui, sans-serif";
    ctx.fillText(`Combo ×${(1 + (S.combo - 1) * 0.25).toFixed(2)}`, 132, 94);
  }

  // Top-centre compass strip.
  const heading = headingDeg();
  panel(W / 2 - 190, 16, 380, 46);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(W / 2 - 190, 16, 380, 46, 12);
  ctx.clip();
  const names = { 0: "N", 45: "NE", 90: "E", 135: "SE", 180: "S", 225: "SW", 270: "W", 315: "NW" };
  for (let d = -60; d <= 60; d += 5) {
    const deg = Math.round((heading + d) / 5) * 5;
    const px = W / 2 + (deg - heading) * 5.4;
    const norm = ((deg % 360) + 360) % 360;
    ctx.strokeStyle = "rgba(220,238,255,0.75)";
    ctx.lineWidth = norm % 45 === 0 ? 2.4 : 1.2;
    ctx.beginPath();
    ctx.moveTo(px, 50);
    ctx.lineTo(px, norm % 45 === 0 ? 36 : 43);
    ctx.stroke();
    if (names[norm]) {
      ctx.fillStyle = norm === 0 ? "#ffc857" : "#eef4ff";
      ctx.font = "800 16px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(names[norm], px, 33);
    }
  }
  ctx.restore();
  ctx.fillStyle = "#ffc857";
  ctx.beginPath();
  ctx.moveTo(W / 2 - 8, 16);
  ctx.lineTo(W / 2 + 8, 16);
  ctx.lineTo(W / 2, 28);
  ctx.closePath();
  ctx.fill();
  ctx.font = "800 17px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(`${String(Math.round(heading)).padStart(3, "0")}°`, W / 2, 86);

  // Top-right: fuel and wind.
  panel(W - 270, 16, 252, 96);
  ctx.textAlign = "left";
  ctx.fillStyle = "#a9bcd8";
  ctx.font = "700 13px system-ui, sans-serif";
  ctx.fillText("FUEL", W - 254, 40);
  ctx.fillStyle = "rgba(255,255,255,0.16)";
  ctx.fillRect(W - 254, 48, 220, 14);
  const fuelFrac = clamp(S.fuel / diff().fuel, 0, 1);
  ctx.fillStyle = fuelFrac < 0.16 ? "#ff7a6b" : fuelFrac < 0.34 ? "#ffc857" : "#6ff2c4";
  ctx.fillRect(W - 254, 48, 220 * fuelFrac, 14);
  ctx.fillStyle = "#eef4ff";
  ctx.font = "700 15px system-ui, sans-serif";
  const wind = windAt();
  ctx.fillText(`Wind ${wind >= 0 ? "→" : "←"} ${Math.abs(wind * 1.944).toFixed(0)} kt`, W - 254, 90);
  ctx.fillStyle = "#a9bcd8";
  ctx.fillText(diff().label, W - 116, 90);

  // Bottom-left flight instruments: speed, altitude, vertical speed, AGL.
  const ground = terrainHeight(r, S.x, S.z);
  panel(18, H - 128, 300, 112);
  const readout = (x, y, label, value, unit, color = "#eef4ff") => {
    ctx.fillStyle = "#a9bcd8";
    ctx.font = "700 12px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(label, x, y);
    ctx.fillStyle = color;
    ctx.font = "800 30px system-ui, sans-serif";
    ctx.fillText(value, x, y + 34);
    const wVal = ctx.measureText(value).width;
    ctx.fillStyle = "#a9bcd8";
    ctx.font = "600 13px system-ui, sans-serif";
    ctx.fillText(unit, x + wVal + 6, y + 34);
  };
  readout(34, H - 104, "AIRSPEED", `${Math.round(S.speed * 1.944)}`, "kt",
    S.speed < 33 ? "#ff7a6b" : "#eef4ff");
  readout(172, H - 104, "ALTITUDE", `${Math.round(S.y * 3.281).toLocaleString()}`, "ft");
  readout(34, H - 52, "VERT SPEED", `${S.vy >= 0 ? "+" : ""}${Math.round(S.vy * 196.85)}`, "ft/min",
    S.vy < -9 ? "#ffc857" : "#eef4ff");
  readout(196, H - 52, "ABOVE GROUND", `${Math.max(0, Math.round((S.y - ground) * 3.281))}`, "ft",
    S.y - ground < 34 ? "#ff7a6b" : "#6ff2c4");

  // Bottom-right: throttle, gear/brake state, minimap.
  panel(W - 318, H - 128, 300, 112);
  ctx.fillStyle = "#a9bcd8";
  ctx.font = "700 12px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("THROTTLE  R/F", W - 302, H - 104);
  ctx.fillStyle = "rgba(255,255,255,0.16)";
  ctx.fillRect(W - 302, H - 96, 150, 13);
  ctx.fillStyle = "#ffc857";
  ctx.fillRect(W - 302, H - 96, 150 * S.throttle, 13);
  ctx.fillStyle = S.gear ? "#4dff9d" : "#5b6b82";
  ctx.font = "800 15px system-ui, sans-serif";
  ctx.fillText(S.gear ? "● GEAR DOWN" : "○ GEAR UP (G)", W - 302, H - 58);
  ctx.fillStyle = S.brake ? "#ffb3d9" : "#5b6b82";
  ctx.fillText(S.brake ? "● AIR BRAKE" : "○ BRAKE (B)", W - 302, H - 34);
  // Minimap: course line, rings, parcels, runway, plane.
  const mapX = W - 138, mapY = H - 112, mapW = 104, mapH = 88;
  ctx.fillStyle = "rgba(10,26,52,0.85)";
  ctx.strokeStyle = "rgba(150,190,255,0.4)";
  ctx.beginPath();
  ctx.roundRect(mapX, mapY, mapW, mapH, 8);
  ctx.fill();
  ctx.stroke();
  const mapPoint = (x, z) => [
    mapX + mapW / 2 + (x / 340) * (mapW / 2 - 6),
    mapY + mapH - 8 - (z / r.length) * (mapH - 16),
  ];
  ctx.strokeStyle = "rgba(160,200,255,0.5)";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  S.rings.forEach((ring, i) => {
    const [px, py] = mapPoint(ring.x, ring.z);
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  });
  ctx.stroke();
  S.rings.forEach((ring, i) => {
    const [px, py] = mapPoint(ring.x, ring.z);
    ctx.fillStyle = ring.taken ? "#4dff9d" : ring.missed ? "#ff7a6b" : i === S.nextRing ? "#ffc857" : "#9fc6ee";
    ctx.beginPath();
    ctx.arc(px, py, i === S.nextRing ? 4 : 2.8, 0, Math.PI * 2);
    ctx.fill();
  });
  const rw = runwayInfo(r);
  const [rwx, rwy] = mapPoint(0, rw.z0 + 200);
  ctx.fillStyle = "#eef4ff";
  ctx.fillRect(rwx - 2, rwy - 8, 4, 16);
  const [planeX, planeY] = mapPoint(S.x, S.z);
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.moveTo(planeX, planeY - 6);
  ctx.lineTo(planeX - 4.5, planeY + 5);
  ctx.lineTo(planeX + 4.5, planeY + 5);
  ctx.closePath();
  ctx.fill();

  // Centre flight-path marker and guide arrow to the next objective.
  ctx.strokeStyle = "rgba(255,243,208,0.9)";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(W / 2, H * 0.47, 13, 0, Math.PI * 2);
  ctx.moveTo(W / 2 - 30, H * 0.47); ctx.lineTo(W / 2 - 15, H * 0.47);
  ctx.moveTo(W / 2 + 15, H * 0.47); ctx.lineTo(W / 2 + 30, H * 0.47);
  ctx.stroke();
  const t = targetPoint();
  const tp = project(t.x, t.y, t.z);
  if (tp && (tp.x < 60 || tp.x > W - 60 || tp.y < 90 || tp.y > H - 150)) {
    const gx = clamp(tp.x, 70, W - 70);
    const gy = clamp(tp.y, 110, H - 170);
    const angle = Math.atan2(tp.y - gy, tp.x - gx);
    ctx.save();
    ctx.translate(gx, gy);
    ctx.rotate(angle);
    ctx.fillStyle = "#ffc857";
    ctx.shadowColor = "#ffc857";
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.moveTo(20, 0); ctx.lineTo(-12, -11); ctx.lineTo(-6, 0); ctx.lineTo(-12, 11);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  if (S.warning && S.mode === "flying") {
    const flash = Math.sin(S.time * 9) > -0.25;
    if (flash) {
      ctx.fillStyle = "rgba(120,18,10,0.72)";
      ctx.strokeStyle = "#ff7a6b";
      ctx.lineWidth = 1.6;
      const label = `⚠ ${S.warning}`;
      ctx.font = "800 21px system-ui, sans-serif";
      const wLabel = ctx.measureText(label).width + 44;
      ctx.beginPath();
      ctx.roundRect(W / 2 - wLabel / 2, 104, wLabel, 42, 12);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#ffe3de";
      ctx.textAlign = "center";
      ctx.fillText(label, W / 2, 132);
    }
  }
  ctx.fillStyle = "rgba(220,238,255,0.66)";
  ctx.font = "600 13px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("Arrows/WASD fly · R/F throttle · Space boost · B brake · G gear · C camera · P pause", W / 2, H - 10);
}

// ---------------------------------------------------------------- render
function render() {
  cam = camera();
  drawSky();
  drawTerrain();
  drawRunway();
  drawScenery();
  drawRingsAndParcels();
  if (S.camera === "chase") drawPlaneChase();
  else if (S.camera === "cockpit") drawCockpit();
  else drawWingView();
  if (S.cloudFlash > 0) {
    ctx.fillStyle = `rgba(240,248,255,${clamp(S.cloudFlash, 0, 0.62)})`;
    ctx.fillRect(0, 0, W, H);
    S.cloudFlash -= 0.016;
  }
  drawHUD();
}

let lastTs = performance.now();
function frame(ts) {
  const dt = clamp((ts - lastTs) / 1000, 0, 0.05);
  lastTs = ts;
  S.time += dt;
  if (S.mode === "flying" || S.mode === "menu") stepFlight(dt);
  audio.update(S.throttle, S.speed * 1.944, S.mode === "flying");
  render();
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- input
function selectRoute(index) {
  S.routeIndex = index;
  document.querySelectorAll(".route").forEach((el) => {
    const selected = Number(el.dataset.route) === index;
    el.classList.toggle("selected", selected);
    el.setAttribute("aria-checked", String(selected));
  });
  if (S.mode === "menu") resetPlane(true);
}
document.querySelectorAll(".route").forEach((el) => {
  el.addEventListener("click", () => selectRoute(Number(el.dataset.route)));
});
$("takeoff").addEventListener("click", startFlight);
$("again").addEventListener("click", startFlight);
$("toMenu").addEventListener("click", toMenu);
$("resume").addEventListener("click", () => {
  S.mode = "flying";
  $("paused").classList.add("hidden");
});
$("quitFlight").addEventListener("click", toMenu);
$("difficulty").value = S.difficulty;

window.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();
  if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(key)) event.preventDefault();
  if (event.repeat) return;
  S.keys.add(key);
  if (key === "enter" && (S.mode === "menu" || S.mode === "done")) startFlight();
  if (key === "g" && S.mode === "flying") {
    S.gear = !S.gear;
    audio.ensure();
    audio.gear();
    toast(S.gear ? "Gear down and locked — three greens." : "Gear up — cleaner and faster.", 1500);
  }
  if (key === "c" && S.mode !== "menu") {
    S.camera = S.camera === "chase" ? "cockpit" : S.camera === "cockpit" ? "wing" : "chase";
    toast(`Camera: ${S.camera}`, 1200);
  }
  if (key === "m") {
    audio.setMuted(!audio.muted);
    $("soundOn").checked = !audio.muted;
    toast(audio.muted ? "Sound off" : "Sound on", 1100);
  }
  if (key === "p" || key === "escape") {
    if (S.mode === "flying") {
      S.mode = "paused";
      $("paused").classList.remove("hidden");
    } else if (S.mode === "paused") {
      S.mode = "flying";
      $("paused").classList.add("hidden");
    }
  }
  if (S.mode === "menu" && ["1", "2", "3"].includes(key)) selectRoute(Number(key) - 1);
});
window.addEventListener("keyup", (event) => S.keys.delete(event.key.toLowerCase()));
window.addEventListener("blur", () => S.keys.clear());

canvas.addEventListener("pointermove", (event) => {
  const rect = canvas.getBoundingClientRect();
  S.mouseX = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  S.mouseY = ((event.clientY - rect.top) / rect.height) * 2 - 1;
});
canvas.addEventListener("pointerdown", () => {
  if (S.mode === "flying" && !S.mouseSteer) {
    S.mouseSteer = true;
    $("mouseSteer").checked = true;
    toast("Mouse steering on — move to bank and pitch.", 1800);
  }
});

// Boot into the attract flight behind the menu; ?auto=1 starts flying at
// once (the demo pilot), which is also how the screenshots were taken.
selectRoute(S.routeIndex);
resetPlane(true);
refreshBestLabels();
if (S.auto) {
  $("menu").classList.add("hidden");
  resetPlane(false);
  S.mode = "flying";
}
window.__aurora = { state: S, startFlight, selectRoute, routes: ROUTES };
requestAnimationFrame(frame);
