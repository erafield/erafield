// Private native callback; the ordinary server never provisions an approval.
export function registerLocalProviderConsent(app,{enabled,origin,requestConsent}){
 const route="/api/erafield/provider-authorization";
 const handler=(request)=>typeof requestConsent()==="function"?requestConsent():null;
 app.get(route,(req,res)=>{if(!enabled||!handler())return res.status(404).json({available:false});try{return res.json(handler()("status"));}catch{return res.status(503).json({error:"Local provider authorization is unavailable."});}});
 app.post(route,(req,res)=>{if(!enabled||!handler())return res.status(404).json({available:false});if(req.headers.origin!==origin||req.headers["sec-fetch-site"]!=="same-origin")return res.status(403).json({error:"Use the local erafield Connections settings."});try{return res.json(handler()("request"));}catch{return res.status(503).json({error:"Local provider authorization could not be completed."});}});
}
