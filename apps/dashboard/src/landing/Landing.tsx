import { useRef } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { Draggable } from "gsap/Draggable";
import { Flip } from "gsap/Flip";
import { InertiaPlugin } from "gsap/InertiaPlugin";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import "../tokens.css";
import "./landing.css";
import { page } from "./content";
import { Faults } from "./sections/Faults";
import { Hero } from "./sections/Hero";
import { Morning } from "./sections/Morning";
import { Plug } from "./sections/Plug";
import { Ribbon } from "./sections/Ribbon";
import { Shift } from "./sections/Shift";

gsap.registerPlugin(useGSAP, Draggable, Flip, InertiaPlugin, ScrollTrigger, SplitText);

export function Landing() {
  const root = useRef<HTMLDivElement>(null);
  const nav = useRef<HTMLElement>(null);
  const clock = useRef<HTMLTimeElement>(null);

  useGSAP(
    () => {
      const top = (name: string) =>
        root.current!.querySelector(`.${name}`)!.getBoundingClientRect().top;

      const update = (self: ScrollTrigger) => {
        const minutes = Math.round(23 * 60 + self.progress * 480) % 1440;
        const pad = (n: number) => String(n).padStart(2, "0");
        clock.current!.textContent = `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
        const night =
          top("ribbon") > innerHeight * 0.4 || (top("plug") <= 40 && top("morning") > 40);
        nav.current!.dataset.tone = night ? "night" : "paper";
        nav.current!.toggleAttribute("data-solid", top("morning") < -innerHeight * 0.4);
      };

      const snapTo = (value: number, self?: ScrollTrigger) => {
        const max = ScrollTrigger.maxScroll(window);
        const y = value * max;
        const shift = ScrollTrigger.getById("shift");
        if (page.dragging || !shift || (y > shift.start && y < shift.end)) return value;
        const stops = gsap.utils
          .toArray<HTMLElement>("section", root.current)
          .map((section) => section.getBoundingClientRect().top + scrollY)
          .filter((stop) => stop < shift.start - 2 || stop > shift.end + 2)
          .concat(shift.start, shift.end)
          .sort((a, b) => a - b);
        const next = stops.find((stop) => stop >= y);
        const previous = stops.filter((stop) => stop <= y).pop();
        if (next === undefined || previous === undefined || next === previous) return value;
        const travelled = (y - previous) / (next - previous);
        const forward = self?.direction === 1 ? travelled > 0.12 : travelled > 0.88;
        return (forward ? next : previous) / max;
      };

      ScrollTrigger.create({
        start: 0,
        end: "max",
        onUpdate: update,
        onRefresh: update,
        snap: page.reduced
          ? undefined
          : {
              snapTo,
              inertia: false,
              delay: 0.12,
              duration: { min: 0.3, max: 0.8 },
              ease: "power2.inOut"
            }
      });
      gsap.to(".dusk", {
        opacity: 0,
        ease: "none",
        scrollTrigger: { trigger: ".ribbon", start: "top 65%", end: "top 15%", scrub: true }
      });
      if (!page.reduced) gsap.from(nav.current, { autoAlpha: 0, duration: 0.6, delay: 1.7 });
    },
    { scope: root }
  );

  return (
    <div ref={root} className="landing">
      <nav ref={nav} data-tone="night" className="nav">
        <a href="/" className="text-xl font-extrabold tracking-tighter">
          aftershock
        </a>
        <time ref={clock} className="tabular-nums">
          23:00
        </time>
        <a href="/app" className="link justify-self-end">
          Open control room
        </a>
      </nav>
      <main>
        <div className="relative">
          <div className="dusk" />
          <Hero />
          <Ribbon />
        </div>
        <Faults />
        <Shift />
        <Plug />
        <Morning />
      </main>
    </div>
  );
}
