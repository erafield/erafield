import React, { useState } from "react";
import { parseGameDate } from "../../runtime/gameDates.js";
export default function AtlasCover({ url, date }) {
  const [failed,setFailed] = useState("");
  const year = parseGameDate(date)?.year;
  return (
    <>
      <div aria-hidden="true" className="ef-cover-plate">
        <span>{year === undefined ? "—" : year < 0 ? Math.abs(year) + " BCE" : year}</span>
        <small>erafield</small>
      </div>
      {url && failed !== url && <img src={url} alt="" loading="lazy" onError={()=>setFailed(url)} style={{position:"absolute",inset:0,width:"100%",height:"100%",objectFit:"contain",background:"var(--ef-surface-inset,#162C32)"}} />}
    </>
  );
}
