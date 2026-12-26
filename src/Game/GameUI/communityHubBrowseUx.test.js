/*! Open Historia — community browse UX architecture © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/communityHubBrowseUx.test.js
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {curatedFeaturedPosts,partitionFeaturedBrowse} from "./featuredSpotlight.js";

const source = fs.readFileSync(new URL("./communityHub.jsx", import.meta.url), "utf8");

test("community discovery has one featured shelf and one sortable browse grid", () => {
  assert.equal((source.match(/<FeaturedShelf posts=\{rows\.featured\}/g)??[]).length,1);
  assert.match(source, /<h2>Explore a different history<\/h2>/);
  assert.match(source, />Browse Community</);
  assert.match(source, /const \[browseSort, setBrowseSort\] = useState\("installs"\)/);
  assert.equal((source.match(/<ScenarioRow title="" posts=\{searchQuery\.trim\(\) \? searchResults : rows\.browse\}/g)??[]).length,1);
  assert.match(source, /layout="grid"/);
  assert.match(source, /const COMMUNITY_GRID_TEMPLATE = "repeat\(auto-fill, minmax\(min\(100%, 16\.5rem\), 1fr\)\)"/);
  assert.match(source, /gridTemplateColumns: COMMUNITY_GRID_TEMPLATE/);
  assert.match(source, /fillWidth/);
  assert.doesNotMatch(source, /COMMUNITY_GRID_MAX_WIDTH/);
  assert.doesNotMatch(source, /rows\.byInstalls/);
  assert.doesNotMatch(source, /rows\.byLikes/);
  assert.doesNotMatch(source, /rows\.byRecent/);
});

test("featured posts are excluded from the ordinary browse list to avoid repetition", () => {
  assert.match(source,/partitionFeaturedBrowse\(filteredPosts,featuredPosts,\{searchQuery,creatorFilter,libraryFilter,dateFrom,dateTo\}\)/);
  const posts=Array.from({length:8},(_,i)=>({id:i+1,pinned:i<7,bundleUrl:"checked",releaseUrl:i===1?null:"checked"}));
  const featured=curatedFeaturedPosts(posts);
  assert.equal(featured.length,5);
  const ordinary=partitionFeaturedBrowse(posts,featured);
  assert.deepEqual(ordinary.featured,featured);
  assert.deepEqual(ordinary.browse.map(p=>p.id),[2,7,8],"unchecked and overflow pins stay discoverable");
  assert.equal(new Set([...ordinary.featured,...ordinary.browse].map(p=>p.id)).size,posts.length);
  const matching=[posts[0],posts[7]];
  for(const scope of [{searchQuery:"scenario"},{creatorFilter:"author"},{libraryFilter:"installed"},{dateFrom:"1900"},{dateTo:"2000"}]) {
    assert.deepEqual(partitionFeaturedBrowse(matching,featured,scope),{featured:[],browse:matching});
  }
  assert.deepEqual(partitionFeaturedBrowse(posts,featured,{searchQuery:"   "}),ordinary);
  for (const [value,label] of [["installs","Most Installed"],["likes","Most Liked"],["recent","Newest"]]) {
    assert.ok(source.includes('<option value="'+value+'">'+label+'</option>'),value+" sort label and value");
  }
});
