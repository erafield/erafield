// Read-side presentation only: retain exact native row objects and their order.
const folded = value => String(value ?? "").normalize("NFKC").toLocaleLowerCase().trim();
export const directoryMatches = (query, ...values) => {
    const terms = folded(query).split(/\s+/).filter(Boolean);
    const text = values.map(folded).join(" ");
    return terms.every(term => text.includes(term));
};
export const filteredRankRows = (rows, query) => rows.filter(row => directoryMatches(query, row.label, row.key));
