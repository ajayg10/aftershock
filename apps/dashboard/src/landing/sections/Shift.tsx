import { useRef } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { agents, page, rawLog, report } from "../content";
import { Photo } from "../Photo";

export function Shift() {
  const root = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      if (page.reduced) return;
      const timeline = gsap.timeline({
        defaults: { ease: "power3.out", duration: 0.3 },
        scrollTrigger: {
          id: "shift",
          trigger: root.current,
          pin: true,
          scrub: 0.6,
          start: "top top",
          end: () => `+=${innerHeight * 6}`,
          invalidateOnRefresh: true
        }
      });
      gsap.utils.toArray<HTMLElement>(".agent").forEach((agent, i) => {
        const words = agent.querySelectorAll(".line > span");
        const does = agent.querySelector("p");
        if (i) {
          timeline
            .set(agent, { visibility: "visible" }, i)
            .fromTo(words, { yPercent: 125 }, { yPercent: 0, stagger: 0.06 }, i)
            .fromTo(does, { opacity: 0 }, { opacity: 1 }, i);
        }
        if (i < agents.length - 1) {
          timeline
            .to(words, { yPercent: -125, duration: 0.2, ease: "power2.in" }, i + 0.8)
            .to(does, { opacity: 0, duration: 0.15 }, i + 0.8)
            .set(agent, { visibility: "hidden" }, i + 1);
        }
      });
      timeline
        .from(".step-0", { opacity: 0, x: -30 }, 0.15)
        .from(".step-1", { opacity: 0, x: 40 }, 1.1)
        .from(".step-2", { opacity: 0, y: 26, rotation: 5, stagger: 0.07 }, 2.1)
        .to(".draft", { x: 9, duration: 0.05, repeat: 5, yoyo: true, ease: "none" }, 2.1)
        .from(".step-3", { opacity: 0, scale: 0.7, stagger: 0.12 }, 3.1)
        .from(".strike", { scaleX: 0, stagger: 0.2 }, 4.1)
        .from(".step-5", { opacity: 0, x: 40 }, 5.1)
        .from(".stamp", { opacity: 0, scale: 2.2, ease: "power4.in", stagger: 0.18 }, 6.1)
        .fromTo(
          ".final",
          { yPercent: 101 },
          { yPercent: 0, duration: 0.6, ease: "power2.inOut" },
          7.1
        )
        .to({}, { duration: 0.4 });
    },
    { scope: root }
  );

  return (
    <section ref={root} className="shift" aria-label="The eight agents edit the draft">
      <div className="draft" aria-hidden>
        <p className="note step-0">Deadline 07:00. 120 seconds per fault.</p>
        <p className="slug step-1">
          {report.service}, {report.fault}
        </p>
        <p className="step-2 rotate-[-0.8deg]">{rawLog}</p>
        <p className="step-2 guess self-end rotate-1">
          The service is down.
          <i className="strike" />
        </p>
        <p className="step-2 guess self-end -rotate-1">
          Users lost data.
          <i className="strike" />
        </p>
        <p className="flex justify-end gap-[5cqw]">
          <span className="step-3 ring">{report.errorRate} errors</span>
          <span className="step-3 ring">back in {report.recovery}</span>
        </p>
        <p className="note step-5 text-right">{report.fix}.</p>
        <p className="flex items-center justify-end gap-[4cqw]">
          <span className="stamp">Tests passed</span>
          <span className="stamp bad">SonarQube gate {report.gate}</span>
        </p>
        <div className="final">
          <b>aftershock</b>
          <span className="serif text-[10cqw]!">{report.headline}</span>
          <Photo name="morning" className="flex-1" />
          <span className="text-right font-medium text-[var(--fault)]">
            SonarQube gate {report.gate}. {report.result}.
          </span>
        </div>
      </div>
      {agents.map(({ name, does }) => {
        const words = name.split(" ");
        return (
          <article key={name} className="agent">
            <p className="body relative z-2">{does}</p>
            <h3
              className="giant"
              aria-label={name}
              style={{ "--len": Math.max(...words.map((word) => word.length)) }}
            >
              {words.map((word) => (
                <span key={word} className="line">
                  <span>{word}</span>
                </span>
              ))}
            </h3>
          </article>
        );
      })}
    </section>
  );
}
