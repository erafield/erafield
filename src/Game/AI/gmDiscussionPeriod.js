/*! erafield campaign dates for read-only discussion. AGPL-3.0-or-later. */
import {
  addGameDays, addGameMonths, compareGameDates, formatGameDate, formatGameDateReadable,
  gameDateDaysInMonth, normalizeGameDate, parseGameDate, shiftGameYear,
} from "../../runtime/gameDates.js";

const months = new Map();
for (let month = 1; month <= 12; month++) {
  for (const token of ["MMMM", "MMM"]) {
    months.set(formatGameDateReadable(formatGameDate({year:1, month, day:1}), token).toLowerCase(), month);
  }
}
months.set("sept", 9);
const name = "(?:" + [...months.keys()].join("|") + ")\\b\\.?";
const day = "(\\d{1,2})(?:st|nd|rd|th)?\\b";
const year = "(\\d{3,6}|\\d{1,2}(?=\\s*(?:bc|bce|ce|ad)\\b))(?:\\s*(bce?|ce|ad)\\b)?";
// Match complete phrases before shorter ones, so January 1912 never becomes January 19.
const dateToken = new RegExp([
  "(?<![\\w-])([+-]?\\d{1,6}-\\d{1,2}-\\d{1,2}(?:\\s*(?:bce?|ce|ad))?)\\b",
  "\\b" + day + "\\s+(" + name + ")(?:,?\\s+" + year + ")?\\b",
  "\\b(" + name + ")\\s+(?:" + day + "(?:,?\\s+" + year + ")?|" + year + ")\\b",
  "\\b(today|yesterday)\\b",
  "(?<=\\b(?:in|during|since|from|between|through|to|until|and|before|after|about)\\s)("+name+")(?!\\s+\\d)|^("+name+")(?=[?!.]*$)",
].join("|"), "gi");

const invalid = () => { throw new Error("Check the date in your question. Try 10 January 1923."); };
const signed = (number, era) => number == null ? null : Number(number) * (/^bc/i.test(era) ? -1 : 1);
const monthEnd = (year, month) => formatGameDate({year,month,day:gameDateDaysInMonth(year,month)});

function readToken(match, now) {
  const [,iso,d1,m1,y1,e1,m2,d2,y2,e2,y3,e3,relative,monthOnly,standalone] = match;
  if (iso || relative) {
    const date = iso ? normalizeGameDate(iso) : relative === "today" ? now : addGameDays(now,-1);
    if (!date) invalid();
    return {from:date,to:date,year:parseGameDate(date).year};
  }
  return {month:months.get((m1 || m2 || monthOnly || standalone).replace(".","")), day:Number(d1 || d2 || 1),
    whole:!d1 && !d2, year:signed(y1 ?? y2 ?? y3,e1 ?? e2 ?? e3)};
}

function period(token, fallbackYear, now) {
  if (token.from) return token;
  const {month,day,whole} = token;
  let year = token.year ?? fallbackYear ?? parseGameDate(now).year;
  // A day without a year refers to its latest occurrence in the campaign calendar.
  if (token.year == null && fallbackYear == null && compareGameDates(formatGameDate({year,month,day}),now)>0)
    year = shiftGameYear(year,-1);
  const from = normalizeGameDate(formatGameDate({year,month,day}));
  if (!from) invalid();
  return {from,to:whole ? monthEnd(year,month) : from};
}

// null leaves an undated follow-up on the previous record. Never use the host clock.
export function gmDiscussionPeriod(question, gameDate) {
  const now = normalizeGameDate(gameDate);
  if (!now) throw new Error("Wait for the campaign date to load.");
  // Expand shared months before parsing either endpoint, e.g. "10-15 January".
  const text = question.trim().toLowerCase()
    .replace(new RegExp("\\b" + day + "\\s*(?:[-–—]|to|through|and)\\s*" + day + "\\s+(" + name + ")", "gi"), "$1 $3 to $2 $3")
    .replace(new RegExp("\\b(" + name + ")\\s+" + day + "\\s*(?:[-–—]|to|through|and)\\s*" + day + "(?!\\s+" + name + ")", "gi"), "$1 $2 to $1 $3")
    .replace(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/g,"$3-$2-$1")
    .replace(/(\d{1,6}-\d\d?-\d\d?)\s*[-–—]\s*(?=\d{4}-\d)/g,"$1 to ");
  const range = (from,to=now) => {
    if (!to || (from && !normalizeGameDate(from))) invalid();
    if (compareGameDates(to,now)>0) to=now;
    if (from && compareGameDates(from,now)>0) throw new Error("That date is later than the current campaign date.");
    if (from && compareGameDates(from,to)>0) throw new Error("Put the earlier date first in the range.");
    return {from,to};
  };
  if (/\b(?:\d{1,4}\/\d{1,2}\/\d{1,4})\b/.test(text)) invalid();
  const matches = [...text.matchAll(dateToken)];
  if (matches.length > 2) throw new Error("Ask about one date or a range of two dates at a time.");
  if (matches.length) {
    const [a,b] = matches.map(match=>readToken(match,now));
    const wrapsYear = b && a.month && b.month && a.month>b.month;
    const lastYear = wrapsYear && !b.year ? (a.year ? shiftGameYear(a.year,1) : parseGameDate(period(b,null,now).from).year) : b?.year;
    const first = period(a,wrapsYear && lastYear ? shiftGameYear(lastYear,-1) : lastYear,now);
    if (b) {
      const last = period(b,lastYear ?? a.year,now);
      const join = text.slice(matches[0].index+matches[0][0].length,matches[1].index);
      if (compareGameDates(first.from,last.from)>0 && !/\b(?:to|until|through)\b|[-–—]/.test(join))
        return range(last.from,first.to);
      return range(first.from,last.to);
    }
    const prefix = text.slice(0,matches[0].index).trimEnd();
    if (/\b(?:since|from|starting|on or after)$/.test(prefix)) return range(first.from);
    if (/\bafter$/.test(prefix)) return range(addGameDays(first.to,1));
    if (/\bbefore$/.test(prefix) && !/\bon or before$/.test(prefix)) return range("",addGameDays(first.from,-1));
    if (/\b(?:through|until|by|as of|on or before)$/.test(prefix)) return range("",first.to);
    return range(first.from,first.to);
  }
  const {year,month} = parseGameDate(now);
  const calendar = /\b(last|previous|this)\s+(month|year)\b/.exec(text);
  if (calendar) {
    const start = formatGameDate({year,month:calendar[2]==="year"?1:month,day:1});
    return calendar[1]==="this" ? range(start) : range(addGameMonths(start,calendar[2]==="year"?-12:-1),addGameDays(start,-1));
  }
  const rolling = /\b(?:last|past|previous)\s+(?:(\d+|one|two|three|four|a)\s+)?(days?|weeks?|months?|years?)\b/.exec(text);
  if (rolling) {
    const n = Number(rolling[1] ?? 1) || ({one:1,two:2,three:3,four:4,a:1})[rolling[1]];
    if (!Number.isSafeInteger(n) || n<1) invalid();
    const unit = rolling[2][0];
    const start = unit==="y" || unit==="m" ? addGameMonths(now,-n*(unit==="y"?12:1)) : addGameDays(now,1-n*(unit==="w"?7:1));
    if (!start) invalid();
    return range(start);
  }

  if (/\b(?:(?:whole|entire) campaign|all (?:of )?(?:history|time)|since (?:the )?start)\b/.test(text)) return range("");
  const annual = /(?:^(?=\d{4}(?:\s*[-–—]\s*\d{4})?[?!.]*$)|\b(in|during|since|from|through|until|before|after|of|about)\s+)(\d{4})\b(?:\s*(?:to|through|until|[-–—])\s*(\d{4})\b)?/.exec(text);
  if (annual) {
    const [,prep,y,end] = annual;
    if (!Number(y) || end==="0000") invalid();
    if (prep==="before") return range("",addGameDays(y+"-01-01",-1));
    if (prep==="after") return range(addGameDays(y+"-12-31",1));
    if (prep==="until" || prep==="through") return range("",y+"-12-31");
    return range(y+"-01-01",end ? end+"-12-31" : prep==="since" || prep==="from" ? now : y+"-12-31");
  }
  if (/\b(?:recent(?:ly)?|latest|lately)\b/.test(text)) return range(addGameDays(now,-29));
  return null;
}
