/*! erafield - scenario-only election inputs. AGPL-3.0-or-later. */
// Authoring and save code can read the original. Never copy a designer's
// archived data or district counts into an ordinary model prompt.
export function publicElectionGovernment(government) {
  if (!government || !Object.hasOwn(government,"electionSettings")) return government;
  const copy = {...government};
  delete copy.electionSettings;
  return copy;
}
