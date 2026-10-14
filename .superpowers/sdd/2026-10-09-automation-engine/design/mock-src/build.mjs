import { writeFileSync } from "node:fs";
import { loadIcons } from "./base.mjs";
await loadIcons(["house","users","square-kanban","workflow","file-pen-line","receipt","settings","search","plus","message-square-text","mail","clock","git-branch","list-checks","zap","play","chevron-right","chevron-down","x","ellipsis-vertical","tag","check","circle-alert","star","phone-missed","calendar","bell","arrow-left","user-plus","circle-check","flag","layout-template","webhook","pencil","trash","chevrons-up-down","arrow-right","split","gauge","circle-dot","menu"]);
const out = process.argv[2];
const files = { "mock-workflows-list.html": "./list.mjs", "mock-workflow-start.html": "./start.mjs", "mock-workflow-builder.html": "./builder.mjs", "mock-step-picker.html": "./picker.mjs", "mock-navigation-home.html": "./home.mjs" };
for (const [name, mod] of Object.entries(files)) { writeFileSync(`${out}/${name}`, (await import(mod)).default); console.log("wrote", name); }
