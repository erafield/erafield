import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildPromptContext, resolveHelperValues } from "./promptContext.js";
import { renderTemplateCached } from "./promptLayout.js";
import { ROSTRA_FEED_TOOL, validateGameplayPayload } from "./gameplaySchemas.js";
import { readSkipPosts, rostraRefreshRules, withSkipPosts } from "../../runtime/socialFeed.js";
import { startingStructuredMode, nextStructuredMode } from "./structuredMode.js";
import { toolStreamRefusalError } from "./providerErrors.js";
import { compactFeedVariables, feedHistoryOptions, feedFormatRejected } from "./voxFeed.js";

const prompts = JSON.parse(readFileSync(new URL("./defaultPrompts.json", import.meta.url), "utf8"));
const game = { country: "Latvia", gameDate: "2014-03-06", round: 2, startDate: "2014-01-01" };
const repeated = (str, n) => str.repeat(Math.ceil(n / str.length)).slice(0, n);
const bundle = {
  game, actions: [], chats: [],
  world: {
    simulationRules: repeated("These islands are neutral.\n", 25000) + "\nThe press in Latvia is independent.\n" + repeated("Extra rules.\n", 1700),
    startingTimelineText: repeated("A long history of the islands. ", 5097),
  },
  events: Array.from({ length: 10 }, (_, i) => ({
    id: "story-" + i, date: game.gameDate, title: "Headline " + i,
    description: repeated("News from the harbour. ", 2020),
  })),
};

for (const taskKey of ["rostraFeed", "placeFeed"]) {
  test(taskKey + " renders a small briefing even on a large scenario and retains player, date, place and voice", async () => {
    const requiredKeys = ["date", "playerPolity", "simulationRules", "worldBeforeRoundOne", "recentEventsLong"];
    const variables = await buildPromptContext(bundle, { taskKey, requiredKeys, ...feedHistoryOptions });
    const data = compactFeedVariables({
      ...variables, canonicalWarContext: repeated("War report. ", 4000),
      rostraFeedRules: rostraRefreshRules({ players: [game.country], date: game.gameDate }),
      rostraFeedLanguage: "Latvian", placeFeedLanguage: "Latvian",
      ...(taskKey === "placeFeed" ? {
        placeFeedPlace: "Riga", placeFeedPlaceDetails: repeated("Riga port. ", 4000),
        placeFeedRostra: repeated("New post. ", 2600),
      } : {}),
    });
    const prompt = renderTemplateCached(prompts.tasks[taskKey], {
      ...data, ...resolveHelperValues(prompts.helpers, data),
    }).text;
    assert.ok(prompt.length < 11000, "Prompt was " + prompt.length + " characters");
    assert.match(prompt, /The press in Latvia is independent/);
    assert.match(prompt, /2014-03-06/);
    assert.match(prompt, /Latvian/);
    assert.match(prompt, /War report/);
    assert.match(prompt, /Headline 9/);
    assert.ok(prompt.match(/Headline \d/g).length >= 5);
    if (taskKey === "placeFeed") assert.match(prompt, /Riga port/);
    else assert.match(prompt, /Never write a post as the leader of Latvia/);
    assert.equal(variables.simulationRules, bundle.world.simulationRules);
    console.log(taskKey, prompt.length, "rendered characters");
  });
}

const refused = message => toolStreamRefusalError("OpenAI Compatible", { message }, false);
const parserError = refused("the model returned a tool call that could not be parsed; retry the request or try a different model");

for (const task of ["rostraFeed", "placeFeed"]) {
  test(task + " recovers a provider tool-parser rejection with JSON Schema before looser formats", () => {
    const initial = startingStructuredMode("auto");
    assert.equal(initial, "tool");
    assert.ok(feedFormatRejected(task, initial, parserError));
    assert.ok(feedFormatRejected(task, initial, refused("model does not support tools")));
    const schema = nextStructuredMode(initial);
    assert.equal(schema, "json_schema");
    assert.ok(!feedFormatRejected(task, schema, parserError));
    assert.ok(feedFormatRejected(task, schema, refused("json_schema is not supported")));
    const object = nextStructuredMode(schema);
    assert.equal(object, "json_object");
    assert.ok(feedFormatRejected(task, object, refused("Unsupported response_format")));
    assert.equal(nextStructuredMode(object), "text_json");
    assert.ok(!feedFormatRejected(task, "text_json", parserError));
    assert.equal(nextStructuredMode("text_json"), null);
  });
}

test("Vox format recovery leaves unrelated tasks, cancellations, outages and validation alone", () => {
  assert.ok(!feedFormatRejected("jumpForward", "tool", parserError));
  assert.ok(!feedFormatRejected("rostraFeed", "tool", refused("Unauthorized")));
  assert.ok(!feedFormatRejected("rostraFeed", "tool", new Error("model does not support tools")));
  assert.ok(!feedFormatRejected("rostraFeed", "tool", { ...parserError, name: "AbortError" }));
  assert.ok(!feedFormatRejected("rostraFeed", "tool", { providerRefusal: { ...parserError.providerRefusal, busy: true } }));
  assert.ok(!validateGameplayPayload("rostraFeed", { posts: [{ author: "Test" }] }).valid);
});

test("refresh appends only fresh posts to the latest feed and retains links and player messages", () => {
  const initial = [{ id: "p1", kind: "player", author: "Anna B.", by: "Latvia", country: "Latvia", text: "Hello", date: game.gameDate }];
  const posts = readSkipPosts([
    { author: "Ivo K.", text: "hello" }, { author: "Ivo K.", text: "New story" },
    { author: "Eva G.", text: "Agreed", quote: "#2" },
  ], { feed: initial, to: game.gameDate, round: 2 });
  const result = withSkipPosts(initial, posts);
  assert.equal(result.length, 3);
  assert.equal(result[0].kind, "player");
  assert.equal(result[2].quote, result[1].id);
  assert.equal(initial.length, 1);
});
