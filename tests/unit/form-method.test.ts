import { globSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

// Task C198: a form whose action is a function gets its method from React (POST), so a method="post" beside it made a hydration mismatch in
// dev (server "POST", client "post"). A form posting to a URL keeps its method. URL actions are recognized by their shape below; a new URL
// helper goes here.
const URL_ACTION = /^(`|"|'|base$|signOut\.action$|partnerPath\(|invitePath\()/;

// Each <form ...> opening tag (braces counted, so a ">" inside {…} does not end it), with its file and line.
function formTags(file: string): { at: string; tag: string }[] {
  const source = readFileSync(file, "utf8");
  const tags: { at: string; tag: string }[] = [];
  for (let start = source.indexOf("<form"); start >= 0; start = source.indexOf("<form", start + 1)) {
    let depth = 0;
    let end = start;
    for (; end < source.length; end++) {
      const c = source[end];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    tags.push({ at: `${file}:${source.slice(0, start).split("\n").length}`, tag: source.slice(start, end + 1) });
  }
  return tags;
}

// The expression inside action={…}, braces counted.
function actionOf(tag: string): string | null {
  const at = tag.search(/\saction=\{/);
  if (at < 0) return null;
  let depth = 0;
  const from = tag.indexOf("{", at);
  for (let i = from; i < tag.length; i++) {
    if (tag[i] === "{") depth++;
    else if (tag[i] === "}" && --depth === 0) return tag.slice(from + 1, i).trim();
  }
  return null;
}

test("no form with a function action sets its own method", () => {
  const files = globSync("src/**/*.tsx");
  expect(files.length).toBeGreaterThan(100);
  const offenders = files
    .flatMap(formTags)
    .filter(({ tag }) => /\smethod=/.test(tag))
    .filter(({ tag }) => {
      const action = actionOf(tag);
      return action !== null && !URL_ACTION.test(action);
    })
    .map(({ at }) => at.replaceAll("\\", "/"));
  expect(offenders).toEqual([]);
});
