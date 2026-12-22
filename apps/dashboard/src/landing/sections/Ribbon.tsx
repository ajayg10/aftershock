import { useRef } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { SplitText } from "gsap/SplitText";
import { page, rawLog, report } from "../content";
import { Photo } from "../Photo";

const RAW =
  "M-60 560C120 640 330 600 420 470C500 350 440 220 320 230C190 240 170 400 260 500C360 600 560 620 800 610";
const CLEAN = "M800 610C1040 600 1200 690 1360 640C1480 602 1560 580 1700 590";

export function Ribbon() {
  const root = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      if (page.reduced) return;
      const { random } = gsap.utils;
      const trigger = root.current;
      const lines = gsap.utils.toArray<SVGTextPathElement>("textPath").map((path) => {
        const period = (path.parentNode as SVGTextElement).getComputedTextLength() / 3;
        return { path, period };
      });
      const travel = { scroll: 0, drift: 0 };
      const render = () =>
        lines.forEach(({ path, period }) => {
          const offset = ((travel.scroll + travel.drift) % period) - period;
          path.setAttribute("startOffset", String(offset));
        });
      gsap.to(travel, { drift: 50000, duration: 1000, ease: "none", onUpdate: render });
      gsap.to(travel, {
        scroll: 1600,
        ease: "none",
        scrollTrigger: { trigger, start: "top bottom", end: "bottom top", scrub: 0.6 }
      });
      gsap.fromTo(
        ".machine img",
        { scale: 1.14, yPercent: -4 },
        {
          yPercent: 4,
          duration: 7,
          ease: "sine.inOut",
          repeat: -1,
          yoyo: true,
          scrollTrigger: { trigger, toggleActions: "play pause resume pause" }
        }
      );
      gsap.from(SplitText.create("h2", { type: "words,chars" }).chars, {
        x: () => random(-140, 140),
        y: () => random(-70, 70),
        rotation: () => random(-60, 60),
        opacity: 0,
        stagger: 0.01,
        scrollTrigger: { trigger, start: "top 70%", end: "top 8%", scrub: true }
      });
    },
    { scope: root }
  );

  const start = page.reduced ? 0 : -1000;
  return (
    <section ref={root} className="ribbon">
      <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden>
        <path id="raw" d={RAW} fill="none" />
        <path id="clean" d={CLEAN} fill="none" stroke="var(--ink)" strokeWidth="66" />
        <text className="raw">
          <textPath href="#raw" startOffset={start}>
            {`${rawLog} `.repeat(3)}
          </textPath>
        </text>
        <text className="clean" dy="10">
          <textPath href="#clean" startOffset={start}>
            {`${report.headline}\u2003\u2003`.repeat(3)}
          </textPath>
        </text>
      </svg>
      <Photo name="teletype" className="machine" />
      <div className="relative px-[4vw] pt-[14vh] md:ml-[38vw]">
        <h2 className="serif">
          Raw logs in,
          <br />
          <em>one finding out.</em>
        </h2>
        <p className="body mt-6">
          The Observability Agent compares every fault with the baseline. The Incident Commander
          separates findings from guesses.
        </p>
      </div>
    </section>
  );
}
