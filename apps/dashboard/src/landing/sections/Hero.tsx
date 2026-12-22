import { useRef, type PointerEvent } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { page, services } from "../content";
import { Photo } from "../Photo";

const SLICES = 9;
const still = () => services.map(() => ({ x: 0, y: 0, r: 0, vx: 0, vy: 0, vr: 0 }));

export function Hero() {
  const root = useRef<HTMLElement>(null);
  const bodies = useRef(still());
  const tears = useRef<gsap.core.Timeline[]>([]);
  const jolt = useRef<gsap.core.Timeline>(null);

  const { contextSafe } = useGSAP(
    () => {
      if (page.reduced) return;
      const cards = gsap.utils.toArray<HTMLElement>(".slip");
      const tick = (_time: number, delta: number) => {
        const dt = Math.min(delta, 40) / 1000;
        bodies.current.forEach((b, i) => {
          b.vx += (-90 * b.x - 9 * b.vx) * dt;
          b.vy += (-90 * b.y - 9 * b.vy) * dt;
          b.vr += (-70 * b.r - 7 * b.vr) * dt;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          b.r += b.vr * dt;
          gsap.set(cards[i]!, { x: b.x, y: b.y, rotation: services[i]!.tilt + b.r });
        });
      };
      gsap.ticker.add(tick);

      const word = root.current!.querySelector(".word")!;
      const box = word.getBoundingClientRect();
      gsap
        .timeline()
        .set(word, {
          x: innerWidth / 2 - box.left - box.width / 2,
          y: innerHeight / 2 - box.top - box.height / 2,
          scale: 0.16
        })
        .to(".slice", {
          x: () => gsap.utils.random(-130, 130),
          duration: 0.1,
          ease: "none",
          repeat: 4,
          repeatRefresh: true
        })
        .to(".slice", { x: 0, duration: 0.3, ease: "expo.out", stagger: 0.012 })
        .to(word, { x: 0, y: 0, scale: 1, duration: 0.85, ease: "expo.inOut" })
        .from(
          ".drop",
          {
            y: () => -innerHeight * 1.2,
            rotation: () => gsap.utils.random(-50, 50),
            duration: 0.95,
            ease: "back.out(1.1)",
            stagger: 0.08
          },
          "-=0.35"
        )
        .from(".copy", { autoAlpha: 0, duration: 0.5 }, "<0.4");
      return () => gsap.ticker.remove(tick);
    },
    { scope: root }
  );

  const centres = () =>
    gsap.utils.toArray<HTMLElement>(".slip", root.current).map((card) => {
      const box = card.getBoundingClientRect();
      return { card, x: box.left + box.width / 2, y: box.top + box.height / 2 };
    });

  const push = (event: PointerEvent) => {
    if (page.reduced || event.pointerType === "touch") return;
    centres().forEach(({ x, y }, i) => {
      const near = Math.max(0, 1 - Math.hypot(event.clientX - x, event.clientY - y) / 240);
      const body = bodies.current[i]!;
      const speed = gsap.utils.clamp(-40, 40);
      body.vx += speed(event.movementX) * near * 7;
      body.vy += speed(event.movementY) * near * 7;
      body.vr += speed(event.movementX) * near * 1.5;
    });
  };

  const tear = contextSafe((index: number) => {
    const all = centres();
    const hit = all[index]!;
    const [top, bottom] = hit.card.querySelectorAll(".half");
    const move = page.reduced ? 0 : 1;
    tears.current[index]?.kill();
    hit.card.dataset.down = "";
    tears.current[index] = gsap
      .timeline({ onComplete: () => delete hit.card.dataset.down })
      .to([top!, bottom!], { x: () => gsap.utils.random(-5, 5) * move, duration: 0.05, repeat: 5 })
      .to(top!, { x: -22 * move, y: -20, rotation: -7 * move, duration: 0.25, ease: "expo.out" })
      .to(
        bottom!,
        { x: 20 * move, y: 24, rotation: 6 * move, duration: 0.25, ease: "expo.out" },
        "<"
      )
      .to([top!, bottom!], { x: 0, y: 0, rotation: 0, duration: 0.6, ease: "expo.inOut" }, "+=1.3");
    if (page.reduced) return;

    all.forEach(({ x, y }, i) => {
      const distance = Math.hypot(x - hit.x, y - hit.y);
      if (i === index || !distance) return;
      gsap.delayedCall(0.3 + distance / 1800, () => {
        const force = 700 * Math.max(0.25, 1 - distance / 1500);
        const body = bodies.current[i]!;
        body.vx += ((x - hit.x) / distance) * force;
        body.vy += ((y - hit.y) / distance) * force;
        body.vr += Math.sign(x - hit.x) * force * 0.2;
      });
    });
    jolt.current?.kill();
    jolt.current = gsap
      .timeline({ delay: 0.32 })
      .to(".slice", {
        x: () => gsap.utils.random(-34, 34),
        duration: 0.06,
        repeat: 4,
        repeatRefresh: true
      })
      .to(".slice", { x: 0, duration: 0.6, ease: "elastic.out(1, 0.5)", stagger: 0.012 });
  });

  const tearAny = () => {
    const visible = centres().flatMap(({ card }, i) => (card.offsetParent ? [i] : []));
    tear(gsap.utils.random(visible));
  };

  return (
    <section ref={root} className="hero" onPointerMove={push}>
      <h1 className="word giant" aria-label="aftershock" style={{ "--len": 8.4 }}>
        {Array.from({ length: SLICES }, (_, i) => (
          <span
            key={i}
            aria-hidden
            className="slice"
            style={{
              clipPath: `inset(${(i / SLICES) * 130 - 15.5}% -20% ${115 - ((i + 1) / SLICES) * 130}%)`
            }}
          >
            aftershock
          </span>
        ))}
      </h1>
      {services.map(({ name, x, y, front }, i) => (
        <div
          key={name}
          className={`drop ${i === 1 || i === 4 ? "max-md:hidden" : ""}`}
          style={{ "--x": x, "--y": y, zIndex: front ? 3 : 1 }}
        >
          <button
            className="slip"
            style={{ rotate: page.reduced ? `${services[i]!.tilt}deg` : undefined }}
            aria-label={`Break ${name}`}
            onClick={() => tear(i)}
          >
            {["upper", "lower"].map((part) => (
              <span key={part} className={`half ${part} ${front ? "" : "flex-col-reverse!"}`}>
                <Photo name={name} />
                <span className="label">{name}</span>
              </span>
            ))}
          </button>
        </div>
      ))}
      <div className="copy">
        <p className="note mb-3">
          <s>Final</s> First draft, 23:00
        </p>
        <p className="body">
          Eight agents break your stack at night, fix what fails, and leave a report by morning.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <a href="/app" className="btn solid">
            Open control room
          </a>
          <button className="btn" onClick={tearAny}>
            Trigger a fault
          </button>
        </div>
      </div>
    </section>
  );
}
