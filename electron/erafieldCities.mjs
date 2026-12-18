// Both the embedded Windows resources and the updater use this UTF-8 table.
export const cityTable = "build-erafield/atlas/cities.txt";

export function parseCities(bytes) {
  const ids = new Set();
  const cities = bytes.toString("utf8").replace(/\r?\n$/, "").split(/\r?\n/).map(line => {
    const row = line.split("|");
    const [id, caption, position] = row;
    if (row.length !== 3 || !/^[a-z]+(?:-[a-z]+)*$/.test(id) || ids.has(id) ||
        !/^[\p{Lu}][\p{Lu} ,.-]*$/u.test(caption) ||
        !/^\d{1,2}°[0-5]\d' [NS]   \d{1,3}°[0-5]\d' [EW]$/.test(position)) {
      throw new Error("Invalid or duplicate city in setup artwork");
    }
    ids.add(id);
    return Object.freeze(row);
  });
  if (cities.length !== 20) throw new Error("Expected twenty setup illustrations");
  return Object.freeze(cities);
}
