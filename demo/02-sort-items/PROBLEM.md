# Sort the items list

The server route GET /api/items accepts an optional sort query parameter. Without sort, the items come back in alphabetical order by name. When sort is "desc", the items come back in reverse alphabetical order by name. The items page shows a button labelled "Sort Z-A" that reloads the list in reverse alphabetical order. After that click, the button is labelled "Sort A-Z" and clicking it again restores alphabetical order.
