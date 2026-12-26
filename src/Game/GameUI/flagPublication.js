import {validFlagAlias,validFlagTag} from "./flagChips.js";

const year=value=>value===""||(/^[0-9]{1,4}$/.test(value)&&Number(value)>0);

// The same checks drive the live explanation and the submit guard.
export function publicationIssues({title,credit,description,countries,tags,aliases,from,to,license,rights}){
  const issues=[];
  if(!title.trim())issues.push("Enter a public title.");
  if(!credit.trim())issues.push("Enter a creator credit.");
  if(!description?.trim())issues.push("Describe the flag and what it represents.");
  else if(description.trim().length>600||/[\x00-\x1f\x7f-\x9f]/.test(description.trim()))issues.push("Use a single paragraph of up to 600 characters.");
  if(!countries?.length)issues.push("Choose a country or polity, or add a custom name.");
  if(!year(from))issues.push("Enter a start year from 1 to 9999 or leave it blank.");
  if(!year(to))issues.push("Enter an end year from 1 to 9999 or leave it blank.");
  if(year(from)&&year(to)&&from&&to&&Number(to)<Number(from))issues.push("End year must be at least the start year.");
  if(aliases.length>12)issues.push("Keep up to 12 other names.");
  if(!aliases.every(validFlagAlias))issues.push("Check other names. Each can have up to 80 characters.");
  if(tags.length>12)issues.push("Keep up to 12 tags.");
  if(!tags.every(validFlagTag))issues.push("Fix invalid tags. Use 2-32 letters (a-z), digits or internal hyphens.");
  else if(tags.length<3)issues.push(["Add 3 different tags.","Add 2 more different tags.","Add 1 more tag."][tags.length]);
  if(!license)issues.push("Choose a public licence.");
  if(!rights)issues.push("Confirm you can share this flag.");
  return issues;
}
