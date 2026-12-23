import { useRef } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { Draggable } from "gsap/Draggable";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { agents, page } from "../content";
import { Photo } from "../Photo";

const THRESHOLD = 80;

export function Plug() {
  const root = useRef<HTMLElement>(null);
  const run = useRef<gsap.core.Timeline>(null);
  const state = useRef({ pulled: false, dark: false });

  const { contextSafe } = useGSAP(
    () => {
      const timeline = gsap.timeline({ paused: true });
      run.current = timeline;
      gsap.utils.toArray<HTMLElement>(".ink").forEach((ink, i) => {
        if (i === 3) timeline.call(() => void (state.current.pulled || timeline.pause()));
        timeline.fromTo(
          ink,
          { yPercent: -101 },
          { yPercent: 0, duration: 0.7, ease: "steps(9)" },
          "+=0.25"
        );
      });
      if (page.reduced) {
        state.current.pulled = true;
        timeline.progress(1);
      } else {
        ScrollTrigger.create({
          trigger: root.current,
          start: "top 40%",
          once: true,
          onEnter: () => timeline.play()
        });
      }
      // Read the position from the instance GSAP returns instead of relying on `this` in the callback.
      const [cord] = Draggable.create(".cord", {
        type: "y",
        zIndexBoost: false,
        bounds: { minY: 0, maxY: 150 },
        onDragStart: () => (page.dragging = true),
        onDragEnd: () => {
          page.dragging = false;
          release(cord?.y ?? 0);
        }
      });
    },
    { scope: root }
  );

  const release = contextSafe((pulledTo: number) => {
    const settle = { y: 0, duration: page.reduced ? 0 : 0.9, ease: "elastic.out(1, 0.4)" };
    gsap.to(".cord", settle);
    if (pulledTo < THRESHOLD || state.current.dark) return;
    state.current = { pulled: true, dark: true };
    run.current!.pause();
    gsap.set(".blackout", { autoAlpha: 1 });
    gsap.delayedCall(1.2, () => {
      gsap.set(".blackout", { autoAlpha: 0 });
      state.current.dark = false;
      run.current!.play();
    });
  });

  const pull = contextSafe(() => {
    if (page.reduced) return release(THRESHOLD);
    gsap.to(".cord", { y: 130, duration: 0.25, onComplete: () => release(THRESHOLD) });
  });

  return (
    <section ref={root} className="plug">
      <Photo name="press" className="press" />
      <h2 className="serif relative">
        Go ahead,
        <br />
        <em>pull the plug.</em>
      </h2>
      <button
        className="cord"
        aria-label="Pull the plug"
        onKeyDown={(event) => event.key === "Enter" && !event.repeat && pull()}
      >
        <span>Pull</span>
      </button>
      <ol className="proofs">
        {agents.map(({ name, photo }) => (
          <li key={name}>
            <span className="proof">
              <span className="ink">
                <Photo name={photo} className="h-3/5" />
                <b>{name}</b>
              </span>
            </span>
          </li>
        ))}
      </ol>
      <p className="body relative">
        Killed with SIGKILL mid-run. Resumed from the last checkpoint, with no finished step
        repeated.
      </p>
      <div className="blackout" />
    </section>
  );
}
