// Menu-only preferences. Pausing the atlas never changes the map camera.
import React, { lazy, Suspense, useState } from "react";
import { readStill, storeStill } from "./journey.js";
import { PathArt } from "./AtlasArt.jsx";
import "./firstJourney.css";

const PreviewMap = lazy(() => import("./practiceMap.jsx"));
export function useAtlasMotion() {
  const [still, setStill] = useState(readStill);
  return [still, () => { storeStill(!still); setStill(!still); }];
}

const drawings = {
  arrow: "M4 12h16m-7-7 7 7-7 7", back: "M20 12H4m7-7-7 7 7 7",
  close: "M5 5l14 14M19 5 5 19", down: "M5 9l7 7 7-7", check: "M4 12l5 5L20 6",
  globe: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM3 12H21M12 3q-8 9 0 18 8-9 0-18Z",
  skip: "M6 17 18 5M6 5h12v12", pause: "M8 5v14M16 5v14", play: "M6 4v16l13-8Z",
  pencil: "m4 16 13-13 4 4L8 20l-5 1ZM15 5l4 4",
  mail: "M3 5h18v14H3ZM3 6l9 7 9-7",
  person: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 1 1 16 0",
  guide: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
  plus: "M4 12h16M12 4v16", minus: "M4 12h16",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l4 2",
};
export function JourneyIcon({ name }) {
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={drawings[name]} />
  </svg>;
}

export function ThemePreview() {
  return (
    <div className="ef-first-preview" aria-hidden="true">
      <Suspense fallback={null}><PreviewMap sample /></Suspense>
      <div><i className="ef-journey-lv" />Latvia <small>1 Jan 2016</small></div>
      <article><span className="ef-first-tag">Council briefing</span>
        <h2>A Baltic summit</h2>
        <small>Awaiting your decision</small>
      </article>
    </div>
  );
}

export function PathPage({ onChoose }) {
  const routes = [
    { id: "play", title: "Play", description: "Choose a country and guide it through history, one turn at a time.", action: "Start a campaign" },
    { id: "create", title: "Create", description: "Draw borders, build countries and decide where history begins.", action: "Create a world" },
    { id: "explore", title: "Explore", description: "Browse scenarios and flags made by the erafield community.", action: "Visit Community" },
  ];
  return (
    <section className="ef-first-path">
      <span className="ef-first-tag">Your path</span>
      <h1>What brings you here?</h1>
      <div className="ef-first-cards">
        {routes.map(({ id, title, description, action }, index) =>
          <button type="button" key={id} onClick={() => onChoose(id)}>
            <PathArt index={index} />
            <span className="ef-first-cardbody">
              <strong>{title}</strong>
              <span>{description}</span>
              <b>{action} <JourneyIcon name="arrow" /></b>
            </span>
          </button>)}
      </div>
      <button type="button" className="ef-first-tutorial" onClick={() => onChoose("practice")}>
        <JourneyIcon name="guide" /> New to erafield? Try the guided first turn <JourneyIcon name="arrow" />
      </button>
    </section>
  );
}
