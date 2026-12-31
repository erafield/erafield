# Election regression data

These official counts are isolated arithmetic checks for the tests. The game never loads them or matches countries to them.

### Hungary

- The [National Election Office's 106 constituency minutes](https://static.valasztas.hu/dyn/pv14/szavossz/en/JLCS/l57_e.html) give the candidate counts. Each row in electionBenchmarks.testdata.js uses the county and constituency numbers in the official minutes URL. For example, 01-01 corresponds to [M01/E01](https://static.valasztas.hu/dyn/pv14/szavossz/en/M01/E01/evkjkv_e.html).
- [National ballot totals](https://static.valasztas.hu/dyn/pv14/szavossz/en/l22_ec.html) and [mandate totals](https://static.valasztas.hu/dyn/pv14/szavossz/en/l50_e.html) serve as independent checks. The four represented lists account for 2,165,342, 1,317,879, 1,000,637 and 244,191 constituency votes respectively. Other party and minority list votes stay in the threshold denominator.
- The [OSCE final report](https://cdn.osce.org/sites/default/files/f/documents/c/0/121098.pdf) describes the chamber reform and electoral system. [National Election Office guidance](https://www.valasztas.hu/en/general-faq) covers list thresholds. The [2014 alliance breakdown](https://kropka.hu/images/nauka/populizm_rezim_orbana/Hjj_Wgry-20102017.pdf#page=12) gives 29 MSZP, 4 DK, 3 Együtt, 1 PM and 1 MLP mandate.
- The outgoing 386 seats remain until confirmation. For each of the 106 constituencies, count the largest individual vote and credit list compensation for losing candidates and a winner's surplus over the runner-up less one vote. Apply list thresholds of 10%, 15%, 5% and 5% for the two coalitions and two individual parties, then D'Hondt for 93 list seats. The unchanged tally gives 96+37, 10+28, 0+23 and 0+5.

### Costa Rica

The [Tribunal Supremo de Elecciones, declaration 1430-E11-2014](https://www.tse.go.cr/juris/electorales/1430-E11-2014.html) records 1,338,321 valid votes for PAC and 382,600 for PLN.
