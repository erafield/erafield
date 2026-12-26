/*! erafield | Shared map and inbox notice. AGPL-3.0-or-later. */
import React from "react";
import {Emblem} from "./InstitutionsWorkspace.jsx";
import "./campaignNotices.css";

export const noticeCategory = {
    letter:"Diplomacy", council:"Council message", agenda:"Agenda", vote:"Your vote is needed",
    amendment:"Review proposal", result:"Decision", invitation:"Membership invitation",
};

function Seal({item,Flag}) {
    if (item.emblem) return <Emblem institution={item.emblem} size={42}/>;
    if (item.flag) return <Flag country={item.flag}/>;
    return <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" aria-hidden="true">
        <rect x="2" y="5" width="20" height="14" rx="1"/><path d="m3 6 9 7 9-7"/>
    </svg>;
}

export default function CampaignNotice({item,date,Flag,onOpen,onDismiss}) {
    const actionable=item.chatId || item.source==="institution";
    const council=item.kind==="council";
    const urgent=["vote","amendment","invitation"].includes(item.kind);
    const result=item.kind==="result" && ({passed:"Motion passes",failed:"Motion fails",vetoed:"Motion vetoed"})[item.outcome];
    const category=result || noticeCategory[item.kind] || noticeCategory.letter;
    const label=council ? item.emblem?.shortName || item.emblem?.name : "";
    return <div className="ef-dispatch" data-kind={item.kind} data-urgent={urgent||undefined} data-popup={!!onDismiss||undefined}>
        <button className="ef-dispatch-open" type="button" disabled={!actionable} onClick={()=>onOpen(item)}>
            <span className="ef-dispatch-seal" aria-hidden="true"><Seal item={item} Flag={Flag}/></span>
            <span className="ef-dispatch-copy">
                <span className="ef-dispatch-meta"><span>{category}{label&&<> · <b data-no-translate="">{label}</b></>}</span>
                    {date&&<time data-no-translate="">{date}</time>}
                </span>
                <strong data-no-translate="">{council&&item.flag&&<Flag country={item.flag}/>}{item.sender}</strong>
                {item.preview&&<span className="ef-dispatch-body" data-no-translate="">{item.preview}</span>}
                {urgent&&<span className="ef-dispatch-action">{item.kind==="vote"?"Review vote":item.kind==="invitation"?"Review invitation":"Review proposal"} →</span>}
            </span>
        </button>
        {onDismiss&&<button className="ef-dispatch-close" type="button" aria-label="Dismiss" title="Dismiss" onClick={()=>onDismiss(item.id)}>
            <svg width="14" height="14" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.5" fill="none" aria-hidden="true"><path d="m3 3 10 10M13 3 3 13"/></svg>
        </button>}
    </div>;
}
