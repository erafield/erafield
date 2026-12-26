// Native server boundary. The normal listener owns ONLY the closed response;
// no provider, QA credentials, filesystem path, or mutation adapter is loaded.
import { closedCommunityReply } from "./erafieldCommunityContract.js";
export { closedCommunityReply } from "./erafieldCommunityContract.js";
const headers=Object.freeze({"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
export function closedCommunityMiddleware(req,res) {
  const reply=closedCommunityReply(req.method,req.path,req.url.includes("?")?"?":"");
  for (const [k,v] of Object.entries(headers)) res.setHeader(k,v);
  if(reply.allow)res.setHeader("Allow",reply.allow);
  return res.status(reply.status).json(reply.body);
}
