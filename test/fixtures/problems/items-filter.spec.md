# SPEC: items filter

## Change type, module and part
- Change type: feature
- Module: items
- Part: items filter

## User stories
- As a user I filter the items list by name.

## Acceptance criteria
- AC-1: The items page must let a user filter the list by name.
- AC-2: The page shows a text box above the list.
- AC-3: Typing in the box narrows the list to items whose name contains the text, ignoring case.
- AC-4: The server route GET /api/items accepts an optional q query parameter and returns only the matching items.
- AC-5: When nothing matches, the page shows the message "No items match".
- AC-6: Clearing the box shows every item again.

## API contract
needsLogin: false
loginRoutes: none

| Method | Path | Request | Response | Status |
|---|---|---|---|---|
| GET | /api/items | query q?: string | { items: Item[] } | 200 |

## UI states
| View | Loading | Empty | Error | Success |
|---|---|---|---|---|
| ItemsPage | Loading… | No items match | Could not load items. | list of items |

## Assumptions
- Change type: feature (decided by the spec station).

## Open questions
_none_
