# Dialog

SUNSET-DIALOG-DOC

```tsx
<Dialog open={open} onOpenChange={setOpen}>
  <DialogTitle>Delete project?</DialogTitle>
  <DialogActions>
    <Button onClick={confirm}>Delete</Button>
  </DialogActions>
</Dialog>
```

Always give a `DialogTitle`. On phones the Dialog stays centred.
