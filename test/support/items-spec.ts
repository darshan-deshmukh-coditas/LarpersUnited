/** The items-filter spec the agent tests share. Lives here, not in a .test.ts, so importing it does not re-run that file's tests. */
import type { SpecDoc } from "../../src/agents/spec-doc.js";

export const ITEMS_SPEC: SpecDoc = {
  changeType: "feature",
  module: "items",
  part: "items filter",
  userStories: ["As a user I filter the items list by name."],
  criteria: [
    { id: "AC-1", text: "The items page must let a user filter the list by name." },
    { id: "AC-2", text: "The page shows a text box above the list." },
    {
      id: "AC-3",
      text: "Typing in the box narrows the list to items whose name contains the text, ignoring case.",
    },
    {
      id: "AC-4",
      text: "The server route GET /api/items accepts an optional q query parameter and returns only the matching items.",
    },
    { id: "AC-5", text: 'When nothing matches, the page shows the message "No items match".' },
    { id: "AC-6", text: "Clearing the box shows every item again." },
  ],
  api: {
    needsLogin: false,
    loginRoutes: [],
    routes: [
      {
        method: "GET",
        path: "/api/items",
        request: "query q?: string",
        response: "{ items: Item[] }",
        status: "200 | 400",
      },
    ],
  },
  uiStates: [
    {
      view: "ItemsPage",
      loading: "Loading…",
      empty: "No items match",
      error: "Could not load items.",
      success: "list of items",
    },
  ],
  assumptions: ["Change type: feature (decided by the spec station)."],
  openQuestions: [],
};
