/*! erafield - War Room desktop orders. AGPL-3.0-or-later (see LICENSE). */
// The dock is another view of the rail's controls. The map and the drawer
// still own selection, pending orders, checks and writes.
import React, { useEffect, useRef, useState } from "react";
import { commandTitle } from "../../runtime/fronts/command.js";
import { SUPPLY_TINT } from "../Map/warRoomCells.js";
import { WarBadge, WarIcon } from "./WarAtlasKit.jsx";
import "./warDock.css";

const icons = { Route: "route2", Hold: "shield", Fortify: "fort", Withdraw: "withdraw", "Stand down": "withdraw", "Withdraw all": "withdraw", "Stand down all": "withdraw", Advance: "advance" };

export function DockKey({ label, title, on, disabled, onClick, children }) {
  return (
    <button type="button" className="oh-tap ef-dock-key" title={title} aria-pressed={on}
      disabled={disabled} onClick={onClick} data-oh-war-room-key="" data-ef-order={label}>
      {icons[label] ? <WarIcon name={icons[label]} size="1.3em" color="var(--ed-icon, var(--ed-sub))" /> : children}
      <span>{label}</span>
    </button>
  );
}

function Segment({ icon, title, active, onClick, disabled, children }) {
  return (
    <button type="button" className="oh-tap" data-oh-war-room-key="" data-ef-branch={icon}
      aria-pressed={active} disabled={disabled} onClick={onClick} title={title}>
      <WarIcon name={icon} size="1.36em" color="var(--ed-icon, var(--ed-sub))" />
      <span>{children}</span>
    </button>
  );
}

export function Branches({ tool, drafted, aircraft = true, aircraftOut, onAircraft, navies = true, fleets = 0,
  fleetsOut, onFleets, supply, onSupply, onTool, layersOpen, onLayers }) {
  const air = aircraftOut;
  const naval = fleetsOut || tool === "fleet";
  // A branch opens the original plate. Never leave a target-setting tool
  // armed when changing branches. Only one report colours the ground at a time.
  const pick = (toggle) => {
    if (layersOpen) onLayers?.(false);
    if (tool !== "pan" && tool !== "select") onTool("pan");
    toggle?.();
  };
  return (
    <div className="ef-dock-branches" data-oh-war-room-rail="" data-oh-no-motion=""
      role="group" aria-label="Troop tools">
      <Segment icon="land" title="Land" active={!air && !naval && !supply}
        onClick={() => pick(supply ? onSupply : aircraftOut ? onAircraft : fleetsOut ? onFleets : null)}>Land</Segment>
      {aircraft && (
        <Segment icon="air" active={air} disabled={drafted}
          title="Air operations"
          onClick={() => pick(onAircraft)}>Air</Segment>
      )}
      {navies && (
        <Segment icon="navy" active={naval} disabled={drafted}
          title={fleets === 0 ? "Sea control and battles" : "Fleets: command your fleets at sea"}
          onClick={() => pick(onFleets)}>Naval</Segment>
      )}
      {onSupply && <Segment icon="box" title="Supply: shade how well supplied the ground is" active={supply}
        onClick={() => pick(onSupply)}>Supply</Segment>}
    </div>
  );
}

export function SupplyKey({ areas, onClose }) {
  const total = areas ? areas.supplied + areas.stretched + areas.cut + areas.unknown : 0;
  const levels = [
    ["supplied", <>Supplied</>], ["stretched", <>Stretched</>], ["cut", <>Cut off</>],
    ...(areas?.unknown ? [["unknown", <>Unreported</>]] : []),
  ];
  return (
    <section className="ef-supply-key" aria-label="Ground supply" data-oh-war-room-supply="">
      <header><WarIcon name="box" size="1.25em" color="#e2c680" /><strong>Ground supply</strong>
        <button type="button" onClick={onClose}>Hide</button>
      </header>
      {total > 0 ? <>
        <div className="ef-supply-meter" aria-hidden="true">
          {levels.map(([kind]) => <i key={kind} style={{ flex: areas[kind], background: SUPPLY_TINT[kind] }} />)}
        </div>
        {levels.map(([kind, label]) => (
          <div className="ef-supply-row" key={kind} data-ef-supply={kind}>
            <i style={{ background: SUPPLY_TINT[kind] }} />{label}
            <span>{areas[kind].toLocaleString()} km²</span>
            <b>{(100 * areas[kind] / total).toLocaleString(undefined, { maximumFractionDigits: 1 })}%</b>
          </div>
        ))}
      </> : <span>Supply unreported on this front</span>}
      {areas?.theirsCut > 0 && <div className="ef-supply-row">
        <i style={{ background: SUPPLY_TINT["theirs-cut"] }} />Enemy cut off
        <span>{areas.theirsCut.toLocaleString()} km²</span>
      </div>}
    </section>
  );
}

function Gesture({ right, children }) {
  return (
    <span>
      <svg viewBox="-12 -15 24 31" fill="none" stroke="#92aca8" strokeWidth="1.7" aria-hidden="true">
        <rect x="-9" y="-12" width="18" height="26" rx="8" />
        <path d="M-9-2H9M0-12V-2" />
        <path d={right ? "M1-10Q7-10 7-3H1Z" : "M-1-10Q-7-10-7-3H-1Z"} fill="#e2c680" stroke="none" />
      </svg>
      {children}
    </span>
  );
}

function Shortcuts({ none, planning }) {
  return (
    <div className="ef-dock-shortcuts">
      {none ? (
        <Gesture>Click a counter or drag a box to select troops</Gesture>
      ) : planning ? (
        <>
          <Gesture right>Right-click to set a destination</Gesture>
          <Gesture right>Right-drag to draw a route</Gesture>
        </>
      ) : (
        <Gesture>Use Route to draw a march or choose an order.</Gesture>
      )}
      <Gesture>Shift-click to add formations</Gesture>
      {!none && planning ? <Gesture>Ctrl-drag a line for a frontal assault</Gesture> : <Gesture>Ctrl-click to cycle a stack</Gesture>}
    </div>
  );
}

export function WarDock(props) {
  const { buttons, tool, selected, armyNumber, onClear, panelWidth, locked, turnRunning, routePlanning,
    routeWarning, draftActions: { issuingRoutes, canIssue, routes }, receiptLine, controlLine, picker,
    carrierMenu, setChoosing, instructions, progress } = props;
  const [more, setMore] = useState(false);
  const dock = useRef(null);
  const trigger = useRef(null);
  const popup = useRef(null);
  const none = selected.length === 0;
  const direct = tool === "pan" || tool === "select";
  const inspecting = props.aircraftOut || props.fleetsOut || props.supply;
  const planning = tool === "armyPlan" && Boolean(buttons.frontline);
  const reviewingPlan = !!props.reviewPlan && !inspecting && direct;
  const ready = !turnRunning && !issuingRoutes && direct && (!locked || canIssue);
  const expanded = Boolean(more || carrierMenu);

  // Close the innermost open control before Escape can clear the selection.
  // Never cover the map with a click catcher, even while a menu is open.
  useEffect(() => {
    const dismiss = (event) => {
      const escape = event.type === "keydown";
      if (escape && (event.key !== "Escape" || event.defaultPrevented || event.repeat)) return;
      const stack = dock.current?.querySelector("[data-oh-stack-picker][open]");
      if (stack && (escape || !stack.contains(event.target))) {
        stack.open = false;
        if (escape) {
          event.preventDefault();
          stack.querySelector("summary")?.focus();
          return;
        }
      }
      if (!expanded || (!escape && (popup.current?.contains(event.target) || trigger.current?.contains(event.target)))) return;
      if (escape) {
        event.preventDefault();
        trigger.current?.focus();
      }
      setMore(false);
      setChoosing(false);
    };
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("keydown", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("keydown", dismiss);
    };
  }, [expanded, setChoosing]);

  return (
    <div className="ef-war-dock" data-oh-no-motion="" style={{ right: panelWidth }}>
      <Branches {...props} />
      {props.supply && <SupplyKey areas={props.supplyAreas} onClose={props.onSupply} />}
      <div className="ef-dock-card" ref={dock} data-ef-dock="" data-oh-war-room-hint="" data-selected={!none}>
        <div className="ef-dock-row">
          <div className="ef-dock-selection">
            {armyNumber != null && !none ? <WarBadge number={armyNumber} size="2.35em" /> : <WarIcon name="land" size="2.35em" color="#8ed0d8" />}
            <div role="status">
              <strong><span title="Troops picked out">{selected.length}</span> {selected.length === 1 ? <>formation</> : <>formations</>}</strong>
              {armyNumber != null && !none ? <span data-no-translate style={{ overflowWrap: "anywhere" }}>{props.armyName || commandTitle(armyNumber - 1)}</span> : <span>Selected troops</span>}
            </div>
            {!none && !reviewingPlan && (
              <button type="button" className="ef-dock-clear oh-tap" disabled={issuingRoutes}
                onClick={onClear} title="Clear" aria-label="Clear"><WarIcon name="close" size="1.14em" color="var(--ed-sub)" /></button>
            )}
          </div>
          {reviewingPlan ? <div className="ef-dock-planning" role="group" aria-label="Plan review">
            <span>Review the proposed line in Orders before assigning troops.</span>
            <button type="button" className="ef-dock-key" onClick={props.onReviewPlan}>Review plan</button>
          </div> : planning ? <div className="ef-dock-planning" role="group" aria-label="Draw army plan">
            {buttons.frontline}
            <span>{props.planHint}</span>
            <button type="button" className="ef-dock-key" onClick={()=>props.onTool("pan")}>Cancel</button>
          </div> : <div className="ef-dock-actions" role="group" aria-label="Orders">
            {none ? buttons.select : buttons.route}
            {none ? (buttons.frontline || buttons.deploy) : buttons.hold}
            {buttons.fortify}
            {/* Make the effect of an empty selection explicit before a click. */}
            {none && !props.away
              ? React.cloneElement(buttons.withdraw, { label: props.peace ? "Stand down all" : "Withdraw all" })
              : buttons.withdraw}
            <button type="button" ref={trigger} className="oh-tap ef-dock-key ef-dock-more" aria-expanded={expanded}
              onClick={() => { setChoosing(false); setMore(!expanded); }}>
              <span>More orders</span><WarIcon name="caret" size="1em" color="var(--ed-sub)" />
            </button>
            {expanded && (
              <div className="ef-dock-popup" ref={popup}>
                {carrierMenu || (
                  <div className="ef-dock-list" role="group" aria-label="More orders"
                    onClick={(event) => {
                      if (event.target.closest("[data-oh-war-room-key]")) setMore(false);
                    }}>
                    {!none && buttons.select}
                    {(!none || buttons.frontline) && buttons.deploy}
                    {buttons.advance}
                    {buttons.dig}
                    {buttons.retreat}
                    {buttons.release}
                    {buttons.transport}
                    {buttons.diversion}
                  </div>
                )}
              </div>
            )}
          </div>}
        </div>
        <div className="ef-dock-status">
          {picker}
          {!planning && !reviewingPlan && controlLine}
          {!planning && !reviewingPlan && receiptLine}
        </div>
        <div className="ef-dock-guidance" aria-live="polite">
          {progress}
          {routes.length > 0 && routeWarning && <div role="alert">{routeWarning}</div>}
          {instructions}
        </div>
        {ready && !reviewingPlan && (!inspecting || !none) && <Shortcuts none={none} planning={routePlanning} />}
      </div>
    </div>
  );
}
