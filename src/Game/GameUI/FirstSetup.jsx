/*! Open Historia — the first-time setup © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The app owns the startup gate. A destination is sent just once, after the
// language/model consent flow, so an imported profile remains authoritative.
import React, { useContext, useEffect, useMemo, useRef, useState } from "react";
import { rememberFirstSetup } from "../../runtime/firstSetupDue.js";
import { isWebsiteBuild } from "../../runtime/websiteBuild.js";
import { GREETINGS } from "../../runtime/greetings.js";
import { DEFAULT_LANGUAGE, getStoredLanguage, getUiLanguageOptions, isRtlLanguage } from "../../runtime/i18n.js";
import { switchLanguage } from "../../runtime/translator.js";
import { uiThemeChoices, selectUiTheme, useUiTheme } from "../../runtime/uiTheme.js";
import { GAME_BRAND } from "../../runtime/erafieldVersion.js";
import OpenHistoriaImport from "./OpenHistoriaImport.jsx";
import "./firstSetup.css";
import { AtlasSky, AtlasGlobe } from "./livingAtlas/AtlasArt.jsx";
import { JourneyIcon, PathPage, ThemePreview, useAtlasMotion } from "./livingAtlas/FirstJourney.jsx";

const ORIGINAL_COLORS = { background: "#131315", surface: "#232327", accent: "#D4D4D8" };
const SetupState = React.createContext(null);

function Greeting({ still }) {
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (still) return undefined;
    const timer = setInterval(() => setAt(i => (i + 1) % GREETINGS.length), 4400);
    return () => clearInterval(timer);
  }, [still]);
  const shown = GREETINGS[at];
  return (
    <div className="oh-setup-greeting" data-no-translate aria-hidden="true">
      <span key={shown.code} lang={shown.code} dir={isRtlLanguage(shown.code) ? "rtl" : "ltr"}>
        {shown.hello} · {shown.welcome}
      </span>
    </div>
  );
}

function Steps({ step }) {
  return (
    <ol className="ef-first-steps" aria-label="Setup progress">
      {["Welcome", "Appearance", "Your path"].map((name, i) =>
        <li key={name} aria-current={i === step ? "step" : undefined}><i>0{i + 1}</i>{name}</li>)}
    </ol>
  );
}

function LanguagePage({ onChosen }) {
  const { still, busy, setBusy } = useContext(SetupState);
  const options = useMemo(() => getUiLanguageOptions(), []);
  const [current, setCurrent] = useState(() => getStoredLanguage() || DEFAULT_LANGUAGE);
  const [failed, setFailed] = useState(false);
  const choose = async code => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const shown = await switchLanguage(code);
      setCurrent(getStoredLanguage() || DEFAULT_LANGUAGE);
      if (shown === code) onChosen();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ef-first-welcome">
      <div className="ef-first-copy">
        <Greeting still={still} />
        <h1>A living world<br /><em>across time.</em></h1>
        <p>Lead a country, design a scenario or discover a world someone else imagined.</p>
        <div className="ef-first-lang">
          <label htmlFor="ef-first-language">Choose your language</label>
          <div className="ef-first-select">
            <JourneyIcon name="globe" />
            <select id="ef-first-language" value={current} data-no-translate disabled={busy}
              onChange={event => setCurrent(event.target.value)}>
              {options.map(o => (
                <option key={o.code} value={o.code} lang={o.code} dir={isRtlLanguage(o.code) ? "rtl" : "ltr"}>
                  {o.native || o.name}
                </option>
              ))}
            </select>
            <JourneyIcon name="down" />
          </div>
          <button type="button" className="ef-first-cta" disabled={busy} aria-busy={busy}
            onClick={() => choose(current)}>Begin <JourneyIcon name="arrow" /></button>
        </div>
        {failed && <p role="alert">Could not apply that language. Please try again.</p>}
        <OpenHistoriaImport onboarding onDone={hasLanguage => {
          if (hasLanguage) onChosen();
          else setCurrent(getStoredLanguage() || DEFAULT_LANGUAGE);
        }} />
      </div>
      <div className="ef-first-orbit"><AtlasGlobe paused={still} longitude={21} latitude={25} /></div>
    </div>
  );
}

function ThemePage({ onAdvance }) {
  const theme = useUiTheme();
  const choices = uiThemeChoices(ORIGINAL_COLORS);
  const { still, toggleMotion } = useContext(SetupState);
  return (
    <section className="ef-first-style">
      <span className="ef-first-tag">Appearance</span>
      <h1>Make it yours.</h1>
      <p>You can change these settings at any time.</p>
      <div className="ef-first-split">
        <div>
          <div className="ef-first-themes" role="group" aria-label="Interface theme">
            {choices.map(choice => (
              <button type="button" key={choice.id} aria-pressed={theme.preset === choice.id}
                onClick={() => selectUiTheme(choice.id)}>
                <span aria-hidden="true">
                  <i style={{ backgroundColor: choice.colors.background }} />
                  <i style={{ backgroundColor: choice.colors.surface }} />
                  <i style={{ backgroundColor: choice.colors.accent }} />
                </span>
                {choice.name}
                {theme.preset === choice.id && <JourneyIcon name="check" />}
              </button>
            ))}
          </div>
          <button className="ef-first-toggle" type="button" role="switch" aria-checked={still}
            onClick={toggleMotion}>Reduce menu motion<i aria-hidden="true" /></button>
        </div>
        <ThemePreview />
      </div>
      <button type="button" className="ef-first-cta" onClick={onAdvance}>
        Continue <JourneyIcon name="arrow" />
      </button>
    </section>
  );
}

export default function FirstSetup({ onDone, withTheme = !isWebsiteBuild(import.meta.env) }) {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [still, toggleMotion] = useAtlasMotion();
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(false);
  const timer = useRef(0);
  const body = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    const node = body.current;
    const title = node?.querySelector("h1");
    title?.setAttribute("tabindex", "-1");
    title?.focus({ preventScroll: true });
    if (node) node.scrollTop = 0;
  }, [step]);
  const finish = (target = "home") => {
    if (doneRef.current) return;
    doneRef.current = true;
    rememberFirstSetup();
    setLeaving(true);
    if (still) onDone?.(target);
    else timer.current = setTimeout(() => onDone?.(target), 280);
  };
  return (
    <SetupState.Provider value={{ still, busy, setBusy, toggleMotion }}>
      <div className="oh-setup ef-first" data-leaving={leaving || undefined}
        data-still={still || undefined} role="region" aria-label="First-time setup">
        <AtlasSky paused={still} variant={step ? "inner" : "home"} />
        <div className="ef-first-scroll" ref={body}>
          <div className="ef-first-top">
            <div className="ef-first-brand" data-no-translate>
              <img src={GAME_BRAND.logoUrl} alt="" />erafield
            </div>
            <button type="button" disabled={busy} onClick={() => finish()}>Skip setup <JourneyIcon name="skip" /></button>
          </div>
          <div className="ef-first-main" key={step}>
            {step === 0 ? <LanguagePage onChosen={withTheme ? () => setStep(1) : finish} />
              : step === 1 ? <ThemePage onAdvance={() => setStep(2)} />
                : <PathPage onChoose={finish} />}
          </div>
          <div className="ef-first-foot">
            {step > 0 && <button type="button" onClick={() => setStep(step - 1)}><JourneyIcon name="back" /> Back</button>}
            {withTheme && <Steps step={step} />}
            <button type="button" onClick={toggleMotion}>
              <JourneyIcon name={still ? "play" : "pause"} />{still ? "Resume motion" : "Pause motion"}
            </button>
          </div>
        </div>
      </div>
    </SetupState.Provider>
  );
}
