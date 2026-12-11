# Filter the items list

The items page must let a user filter the list by name. The page shows a text box above the list. Typing in the box narrows the list to items whose name contains the text, ignoring case. The server route GET /api/items accepts an optional q query parameter and returns only the matching items. When nothing matches, the page shows the message "No items match". Clearing the box shows every item again.
