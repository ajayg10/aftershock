import { useEffect, useRef, useState, type AnchorHTMLAttributes } from "react";
import gsap from "gsap";
import { page } from "../landing/content";
import type { Data } from "./api";
import { Photo } from "../landing/Photo";

export function navigate(to: string) {
  if (to === location.pathname) return;
  history.pushState(null, "", to);
  dispatchEvent(new PopStateEvent("popstate"));
  scrollTo(0, 0);
}

export function usePath() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const sync = () => setPath(location.pathname);
    addEventListener("popstate", sync);
    return () => removeEventListener("popstate", sync);
  }, []);
  return path;
}

export function Link({ to, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a
      href={to}
      {...rest}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button) return;
        event.preventDefault();
        navigate(to);
      }}
    />
  );
}

export function useChange<T extends HTMLElement>(key: unknown) {
  const ref = useRef<T>(null);
  const seen = useRef(key);
  useEffect(() => {
    if (Object.is(seen.current, key)) return;
    seen.current = key;
    if (!page.reduced && ref.current) {
      gsap.fromTo(ref.current, { opacity: 0.2, y: 8 }, { opacity: 1, y: 0, duration: 0.5 });
    }
  }, [key]);
  return ref;
}

export function Print({
  name,
  caption,
  state,
  word,
  fresh = false
}: {
  name: string;
  caption: string;
  state: string;
  word: string;
  fresh?: boolean;
}) {
  const ref = useChange<HTMLElement>(state);
  useEffect(() => {
    if (fresh && !page.reduced) {
      gsap.from(ref.current, { yPercent: -101, duration: 0.7, ease: "steps(9)" });
    }
  }, [fresh, ref]);
  return (
    <figure ref={ref} className="print" data-state={state}>
      <Photo name={name} />
      <figcaption>
        <b>{caption}</b>
        <span>{word}</span>
      </figcaption>
    </figure>
  );
}

export const waiting = (d: Data) =>
  d.loaded && !d.missions.length ? "No mission has been recorded yet." : "Loading.";

export const MEMORY_GONE =
  "Omega's memory is on the machine that ran the shift. Run `npm run export:memory` there to include it.";
