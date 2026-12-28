const game = document.getElementById("game");
const ball = document.getElementById("ball");
const instr = document.getElementById("instr");
const enterKey = document.getElementById("enter-key");
const topButton = document.getElementById("top");
const backboards = [...document.querySelectorAll(".backboard")];
const cards = document.querySelector(".cards");
const arrows = [...document.querySelectorAll(".arrows button")];
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

// Milliseconds the ball takes to reach the top of its arc. This sets gravity for the whole shot.
const RISE_MS = 550;
// How far down the net, as a fraction of the hoop's height, the ball is when the net snaps.
const NET_SNAP = 0.3;
const SHOTS = ["swish", "bank", "rimIn"];

let lane = 0;
let shooting = false;
// Sideways distance from the ball's lane to the hoop being shot at.
let drift = 0;

/* Navigation */

function scrollBehavior() {
  return reducedMotion.matches ? "auto" : "smooth";
}

function goTo(id) {
  document.getElementById(id).scrollIntoView({ behavior: scrollBehavior() });
}

function moveTo(next) {
  ball.classList.add("used");
  lane = Math.max(0, Math.min(backboards.length - 1, next));
  ball.style.setProperty("--lane", lane);
}

/* Shooting animation */

const lerp = (from, to, t) => from + (to - from) * t;

function animate(duration, step) {
  return new Promise((resolve) => {
    let start;
    function frame(now) {
      start ??= now;
      const t = Math.min((now - start) / duration, 1);
      step(t);
      if (t < 1) requestAnimationFrame(frame);
      else resolve();
    }
    requestAnimationFrame(frame);
  });
}

function place(y, scale, x = 0) {
  ball.style.transform = `translate(calc(-50% + ${drift + x}px), ${y}px) scale(${scale})`;
}

function pickShot() {
  return SHOTS[Math.floor(Math.random() * SHOTS.length)];
}

function ripple(backboard) {
  const hoop = backboard.querySelector(".hoop");
  hoop.classList.add("ripple");
  hoop.addEventListener("animationend", () => hoop.classList.remove("ripple"), { once: true });
}

// Swishes and bank shots: one uninterrupted fall from the apex, through the net, to the floor.
async function cleanDrop(backboard, { apex, hoopHeight, scale, from, speed }) {
  // Fraction of the fall at which the ball leaves the net.
  const belowNet = Math.min(Math.sqrt((2 * hoopHeight) / -apex), 1);
  const snap = Math.min(Math.sqrt(((1 + NET_SNAP) * hoopHeight) / -apex), 1);
  let rippled = false;

  await animate(RISE_MS, (t) => {
    if (t >= snap && !rippled) {
      rippled = true;
      ripple(backboard);
    }
    // A cubic from the incoming position and speed to rest at the hoop's center.
    const u = Math.min(t / belowNet, 1);
    const x = from * (2 * u ** 3 - 3 * u ** 2 + 1) + speed * belowNet * (u ** 3 - 2 * u ** 2 + u);
    const grow = Math.max(0, (t - belowNet) / (1 - belowNet || 1));
    place(lerp(apex, 0, t * t), lerp(scale, 1, grow), x);
  });
}

async function rimBounce(backboard, { rim, apex, hoopHeight, scale, from, aim, contact, fallTime }) {
  await animate(fallTime(contact - apex), (t) =>
    place(lerp(apex, contact, t * t), scale, lerp(from, aim, t)),
  );

  // One parabola from the rim, up and then down through the net to the floor.
  const height = hoopHeight * 0.8;
  const up = fallTime(height);
  const total = up + fallTime(height - contact);
  const belowNet = up + fallTime(height - contact + Math.min(rim + hoopHeight, 0));
  const snap = up + fallTime(height - contact + Math.min(rim + hoopHeight * NET_SNAP, 0));
  let rippled = false;

  await animate(total, (t) => {
    const ms = t * total;
    if (ms > up) ball.style.zIndex = 1;
    if (ms >= snap && !rippled) {
      rippled = true;
      ripple(backboard);
    }
    const x = aim * (1 - Math.min(ms / belowNet, 1)) ** 2;
    const grow = Math.max(0, (ms - belowNet) / (total - belowNet || 1));
    place(contact - height + height * ((ms - up) / up) ** 2, lerp(scale, 1, grow), x);
  });
}

async function flight(kind, to) {
  const backboard = backboards[to];
  const hoop = backboard.querySelector(".hoop").getBoundingClientRect();
  const start = ball.getBoundingClientRect();
  const rim = hoop.top - (start.top + start.height / 2);
  const apex = rim - hoop.height;
  const small = (hoop.width * 0.75) / start.width;
  const side = hoop.width / 2;
  const across = hoop.left + side - (start.left + start.width / 2);
  // The rim ends 41% of the hoop's width from its center.
  const aim = { swish: 0, bank: side * 0.6, rimIn: hoop.width * 0.41 }[kind];
  const fallTime = (distance) => RISE_MS * Math.sqrt(distance / -apex);
  // Where the ball meets the rim. ball.png and the hoop SVG have padding: the ball's bottom edge
  // is 30% of its width below center, and the rim is 7% of the way down the hoop.
  const contact =
    kind === "rimIn" ? rim + hoop.height * 0.07 - ball.offsetWidth * small * 0.3 : rim;
  // Sideways speed is steady, so the ball is still drifting at the apex.
  const arrived = RISE_MS / (RISE_MS + fallTime(contact - apex));
  const peakX = (across + aim) * arrived;

  ball.style.zIndex = 3;
  await animate(RISE_MS, (t) => {
    const eased = 1 - (1 - t) ** 2;
    place(lerp(0, apex, eased), lerp(1, small, t), peakX * t);
  });
  drift = across;

  const shot = { rim, apex, hoopHeight: hoop.height, scale: small, from: peakX - across };
  if (kind === "rimIn") {
    await rimBounce(backboard, { ...shot, aim, contact, fallTime });
  } else {
    // Drop behind the net on the way down.
    ball.style.zIndex = 1;
    await cleanDrop(backboard, { ...shot, speed: peakX });
  }

  // The ball stays where it landed, so switch lanes without sliding.
  ball.style.transition = "none";
  moveTo(to);
  drift = 0;
  ball.style.transform = "";
  ball.style.zIndex = "";
  // Forces a reflow so the lane change applies before the transition is restored.
  ball.getBoundingClientRect();
  ball.style.transition = "";
}

async function shoot(to = lane) {
  if (shooting) return;
  shooting = true;
  ball.classList.add("used");
  const target = backboards[to].dataset.target;

  if (!reducedMotion.matches) {
    // Let the ball finish sliding under the hoop before measuring the shot.
    await Promise.all(ball.getAnimations().map((slide) => slide.finished));
    await flight(pickShot(), to);
  }

  shooting = false;
  goTo(target);
}

/* Game controls */

backboards.forEach((backboard, index) => {
  backboard.addEventListener("click", (event) => {
    // detail is 0 for keyboard activation, which should navigate right away.
    if (event.detail === 0) {
      goTo(backboard.dataset.target);
    } else {
      // A clicked button keeps focus, and the next key press would outline it.
      backboard.blur();
      shoot(index);
    }
  });
});

ball.addEventListener("click", (event) => {
  if (event.detail > 0) ball.blur();
  shoot();
});

const keyActions = {
  ArrowLeft: () => moveTo(lane - 1),
  ArrowRight: () => moveTo(lane + 1),
  Enter: () => shoot(),
};

window.addEventListener("keydown", (event) => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (window.scrollY > game.offsetHeight / 2) return;
  if (event.key === "Enter" && event.target.closest("a, button")) return;

  const action = keyActions[event.key];
  if (!action || shooting) return;

  instr.style.visibility = "hidden";
  action();
});

// Mac keyboards label this key "return".
if (/Mac/.test(navigator.platform)) {
  enterKey.textContent = "return";
}

/* Experience carousel and back-to-top button */

function scrollCards(direction) {
  const cardWidth = cards.querySelector(".card").offsetWidth;
  const gap = parseFloat(getComputedStyle(cards).columnGap);
  cards.scrollBy({ left: (cardWidth + gap) * direction, behavior: scrollBehavior() });
}

function updateControls() {
  topButton.hidden = window.scrollY < game.offsetHeight / 2;
  arrows[0].disabled = cards.scrollLeft <= 1;
  arrows[1].disabled = cards.scrollLeft >= cards.scrollWidth - cards.clientWidth - 1;
}

arrows.forEach((arrow) => {
  arrow.addEventListener("click", () => scrollCards(Number(arrow.dataset.step)));
});
topButton.addEventListener("click", () => goTo("game"));
window.addEventListener("scroll", updateControls, { passive: true });
window.addEventListener("resize", updateControls);
cards.addEventListener("scroll", updateControls, { passive: true });
updateControls();
