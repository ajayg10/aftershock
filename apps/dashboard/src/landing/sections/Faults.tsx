import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { Draggable } from "gsap/Draggable";
import { Flip } from "gsap/Flip";
import { faults, page } from "../content";
import { Photo } from "../Photo";

const times = (n: number) => Array.from({ length: n }, (_, i) => i);

const fronts = [
  <div className="front bg-[var(--bone)]">
    <b className="text-[66cqw]">db</b>
    <b className="text-[17cqw]">unavailable</b>
    <Photo name="db-unavailable" className="absolute inset-x-0 bottom-0 h-[42%]" />
    <i className="absolute bottom-0 left-[34%] h-[42%] w-[33%] bg-[var(--bone)]" />
  </div>,
  <div className="front bg-[var(--clay)]">
    <Photo name="api-latency" className="h-[24%]" />
    <b className="mt-[4cqw] text-[13cqw]">api</b>
    <b className="absolute inset-x-[6cqw] bottom-[5cqw] flex justify-between text-[22cqw]">
      {[..."latency"].map((letter, i) => (
        <span key={i} className="origin-bottom" style={{ transform: `scaleY(${1.7 + i * 0.45})` }}>
          {letter}
        </span>
      ))}
    </b>
  </div>,
  <div className="front bg-[var(--moss)] text-[var(--bone)]">
    <b className="text-[17cqw]">network</b>
    <b className="flex text-[36cqw]">
      {[..."jitter"].map((letter, i) => (
        <span
          key={i}
          style={{
            transform: `translateY(${[0, 16, -9, 21, 4, -12][i]}%) rotate(${i * 7 - 14}deg)`
          }}
        >
          {letter}
        </span>
      ))}
    </b>
    {times(5).map((i) => (
      <span
        key={i}
        className="absolute inset-x-[6cqw] bottom-[7cqw] h-[48%]"
        style={{
          clipPath: `inset(${i * 20}% 0 ${80 - i * 20}%)`,
          transform: `translateX(${[-5, 6, -2, 9, -7][i]}%)`
        }}
      >
        <Photo name="network-jitter" className="h-full" />
      </span>
    ))}
  </div>,
  <div className="front flex flex-col justify-between bg-[var(--paper)]">
    <b className="text-[38cqw]">re</b>
    <Photo name="service-restart" className="cut-top absolute inset-x-0 top-[29%] h-[50%]" />
    <Photo name="service-restart" className="cut-bottom absolute inset-x-0 top-[29%] h-[50%]" />
    <b className="relative text-right text-[34cqw]">start</b>
  </div>,
  <div className="front bg-[var(--fault)]">
    <b className="text-[16cqw]">resource</b>
    {[1, 0.7, 0.45, 0.25, 0.12].map((squash) => (
      <span key={squash} className="block" style={{ height: `${19 * squash}cqw` }}>
        <b className="origin-top text-[23cqw]" style={{ transform: `scaleY(${squash})` }}>
          pressure
        </b>
      </span>
    ))}
    <Photo name="resource-pressure" className="absolute inset-x-0 bottom-0 h-[46%]" />
  </div>,
  <div className="front bg-[var(--night)] text-[var(--bone)]">
    {times(4).map((i) => (
      <Photo
        key={i}
        name="sequential-chain"
        className="absolute! h-[44%] w-[34%] origin-bottom-right"
        style={{
          left: `${8 + i * 17}%`,
          top: `${12 + i * i * 2.5}%`,
          transform: `rotate(${i * i * 8}deg)`
        }}
      />
    ))}
    <b className="absolute bottom-[32cqw] text-[13cqw]">sequential</b>
    <b className="absolute bottom-[4cqw] text-[33cqw]">chain</b>
  </div>
];

export function Faults() {
  const root = useRef<HTMLElement>(null);
  const [flat, setFlat] = useState(page.reduced);
  const [open, setOpen] = useState<number | null>(null);
  const strip = useRef({ drag: 0, scroll: 0, still: page.reduced });

  const pages = () => gsap.utils.toArray<HTMLElement>(".sheet", root.current);
  const place = () => {
    if (strip.current.still || innerWidth < 768) return;
    const all = pages();
    const step = all[0]!.offsetWidth + innerWidth * 0.01;
    const wrap = gsap.utils.wrap(-step, step * (faults.length - 1));
    const offset = strip.current.drag - strip.current.scroll * innerWidth;
    all.forEach((sheet, i) =>
      gsap.set(sheet, { x: wrap(i * step + offset), rotation: i % 2 ? 1.2 : -1 })
    );
  };

  const { contextSafe } = useGSAP(
    () => {
      const minis = gsap.utils.toArray<HTMLElement>(".mini > *");
      gsap.set(minis.slice(1), { autoAlpha: 0 });
      if (page.reduced) return;
      const swap = gsap.timeline({ repeat: -1 });
      minis.forEach((mini, i) =>
        swap
          .set(minis, { autoAlpha: 0 }, i * 1.5)
          .set(mini, { autoAlpha: 1 }, i * 1.5)
          .to({}, { duration: 1.5 }, i * 1.5)
      );
      if (innerWidth < 768) return;
      gsap.to(strip.current, {
        scroll: 1.1,
        ease: "none",
        onUpdate: place,
        scrollTrigger: {
          trigger: root.current,
          start: "top bottom",
          end: "bottom top",
          scrub: 0.5,
          onRefresh: place
        }
      });
      const move = () => {
        strip.current.drag = throwable!.x;
        place();
      };
      const [throwable] = Draggable.create(document.createElement("div"), {
        type: "x",
        trigger: ".deck",
        inertia: true,
        dragClickables: true,
        onDragStart: () => (page.dragging = true),
        onDragEnd: () => (page.dragging = false),
        onDrag: move,
        onThrowUpdate: move
      });
    },
    { scope: root }
  );

  const show = contextSafe((next: number | null) => {
    setOpen(next);
    gsap.utils.toArray<HTMLElement>(".cover", root.current).forEach((cover, i) =>
      gsap.to(cover, {
        rotationY: i === next ? -168 : 0,
        duration: page.reduced ? 0 : 0.8,
        ease: "power3.inOut"
      })
    );
  });

  const arrange = contextSafe((next: boolean) => {
    const targets = [...pages(), root.current!.querySelector(".title")!];
    if (next === flat || Flip.isFlipping(targets[0]!)) return;
    show(null);
    const before = Flip.getState(targets);
    flushSync(() => setFlat(next));
    strip.current.still = false;
    if (next) gsap.set(pages(), { x: 0, rotation: 0 });
    else place();
    strip.current.still = true;
    Flip.from(before, {
      duration: page.reduced ? 0 : 0.9,
      ease: "power3.inOut",
      stagger: 0.03,
      onComplete: () => {
        strip.current.still = next;
        place();
      }
    });
  });

  return (
    <section ref={root} className="faults" data-flat={flat || undefined}>
      <div className="flex flex-wrap items-end justify-between gap-6 px-[4vw]">
        <h2 className="serif title">
          Six ways to break it
          <br />
          <em>on purpose.</em>
          <span className="mini" aria-hidden>
            {faults.map(({ id }) => (
              <Photo key={id} name={id} />
            ))}
          </span>
        </h2>
        <div className="flex gap-5 pb-3 max-md:hidden">
          {["Sliding", "Laid out"].map((label, i) => (
            <button
              key={label}
              className="link"
              aria-pressed={flat === !!i}
              onClick={() => arrange(!!i)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="deck">
        {faults.map(({ id, does }, i) => (
          <button
            key={id}
            className="sheet"
            data-open={open === i || undefined}
            aria-expanded={open === i}
            aria-label={open === i ? `${id}: ${does}` : id}
            onClick={() => show(open === i ? null : i)}
          >
            <span className="inside">
              <span className="text-[7cqw] font-medium">{id}</span>
              <span className="serif text-[15cqw]!">{does}</span>
              <span className="text-[6cqw]">120-second limit, automatic rollback.</span>
            </span>
            <span className="cover">{fronts[i]}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
