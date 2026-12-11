Sunset UI rules (this repo uses the Sunset component kit)
- Every frontend card (layers page, form, table or rtk-endpoint) sets `sunsetComponents`: the Sunset
  components it uses, copied exactly from the COMPONENT INDEX. Use only names that are in the index.
- UI-09, the overlay choice. Write it in the card `title`:
  - a one-step create or edit form, or a blocking decision, goes in a Dialog (title says "in Dialog");
  - row detail, filters and settings go in a side Sheet, never a create or edit form;
  - a multi-step form gets its own page (title says "on its own page"), never a Dialog or a Sheet.
