import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";

const isApp = /^\/app(\/|$)/.test(location.pathname);

const loadLanding = async () => {
  const page = await import("./landing/Landing");
  const fonts = [
    '800 1em "Host Grotesk Variable"',
    '1em "EB Garamond Variable"',
    'italic 1em "EB Garamond Variable"'
  ];
  await Promise.allSettled(fonts.map((font) => document.fonts.load(font)));
  return { default: page.Landing };
};

const Page = lazy(() =>
  isApp ? import("./app/App").then((page) => ({ default: page.App })) : loadLanding()
);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Suspense
      fallback={<div className={`min-h-screen ${isApp ? "bg-[#070a10]" : "bg-[#17201b]"}`} />}
    >
      <Page />
    </Suspense>
  </StrictMode>
);
