# Add an item

Users must be able to add an item to the list. The server route POST /api/items accepts a JSON body with a name and returns the new item with status 201. A name that is empty or only spaces is rejected with status 400. The items page shows a text box and an "Add" button above the list. Clicking "Add" with a name adds the item to the list and clears the box. When the server rejects the name, the page shows the message "Name is required".
