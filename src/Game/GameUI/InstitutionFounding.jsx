/*! erafield — campaign founding and invitation review. AGPL-3.0-or-later. */
import React, { useState } from "react";
import {Country} from "./InstitutionCountries.jsx";
import { normalizeInstitutionLogoUrl } from "../../runtime/institutionLogos.js";

// Campaign records carry a small thumbnail. The scenario editor keeps its
// separate full-resolution assets in the scenario archive.
export async function campaignEmblem(file) {
  if (!file || file.size > 2 * 1024 * 1024 || !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) return "";
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    for (const edge of [160, 112, 80, 56, 40, 32]) {
      const ratio = Math.min(1, edge / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * ratio));
      canvas.height = Math.max(1, Math.round(image.height * ratio));
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const url = normalizeInstitutionLogoUrl(canvas.toDataURL("image/webp", .85));
      if (url) return url;
    }
  } finally { image.close(); }
  return "";
}

export function FoundingLogo({value, onChange, pending, setPending}) {
  const [error,setError] = useState(false);
  async function upload(e) {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    setPending(true);
    try {
      const logoUrl = await campaignEmblem(file).catch(() => "");
      setError(!logoUrl);
      if (logoUrl) onChange(prev => ({...prev,logoUrl}));
    } finally { setPending(false); }
  }
  return <div className="ef-ia-logo">
    {value && <img src={value} alt="Institution logo"/>}
    <label className="ef-ia-btn">{value ? "Replace logo" : "Upload logo"}
      <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" disabled={pending} onChange={upload}/>
    </label>
    {value && <button type="button" className="ef-ia-btn" disabled={pending} onClick={()=>onChange(prev=>({...prev,logoUrl:""}))}>Remove</button>}
    <small role={error?"alert":undefined}>{error?"Could not read this image. Choose a smaller PNG, JPEG, GIF or WebP.":"PNG, JPEG, GIF or WebP up to 2 MB. Saved with this campaign."}</small>
  </div>;
}

export function ReviewButton({disabled, review, invitees}) {
  return <><small>{invitees} / 24</small><button type="button" className="ef-ia-btn ef-ia-primary" disabled={disabled} onClick={review}>Review invitations →</button></>;
}

export function InvitationReview({value, invitees, onEdit, busy, onSubmit}) {
  const min = Number(value.minimumFoundingMembers);
  return <section className="ef-ia-review">
    <h2>Review invitations</h2>
    {value.logoUrl && <img src={value.logoUrl} alt="Institution logo"/>}
    <h3 data-no-translate>{value.name} {value.shortName && "("+value.shortName+")"}</h3>
    <p data-no-translate>{value.purpose}</p>
    <dl>{[["Type",value.kind],["Decision rule",value.votingRule],["Accession",value.accessionMode],
        ["Minimum founding members",String(min)]].map(([label,v]) =>
        <React.Fragment key={label}><dt>{label}</dt><dd>{v.replace(/[-_]/g," ")}</dd></React.Fragment>)}
        <dt>Invitations</dt><dd className="ia-stack">{invitees.length?invitees.map(polity=><Country key={polity} polity={polity}/>):"None"}</dd></dl>
    <p>Each invited government decides whether to join.</p>
    {min > invitees.length+1 && <p role="status">You will need more members to reach the founding minimum.</p>}
    <footer><button className="ef-ia-btn" type="button" disabled={busy} onClick={onEdit}>Back to charter</button>
    <button className="ef-ia-btn ef-ia-primary" type="button" disabled={busy} onClick={onSubmit}>{busy?"Founding…":"Found institution"}</button></footer>
  </section>;
}
